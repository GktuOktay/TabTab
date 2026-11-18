import { createHash } from 'node:crypto'
import type { Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { Scope } from '../core/scope.js'
import type { Tx } from '../core/tx.js'
import { sanitizeMarkdown } from '../content/sanitize.js'
import type { DocsService, SyncOutcome } from '../docs/service.js'
import type { DocumentRow } from '../docs/repo.js'
import type { QuestionRow } from '../questions/repo.js'
import type { ProjectService } from '../work/projects.js'
import type { ProjectRow } from '../work/rows.js'
import { auditDiff } from '../work/common.js'

// BookStack aktarımı (spec-0003 S-8, kabul 5). Girdi bir dump (raf → kitap → sayfa → yorum); `fetchBookStackDump` canlı
// BookStack API'sinden aynı biçimi üretir. İdempotent: her kaynak nesne tek kayıt (`import_map` / `document.source_path`);
// ikinci çalıştırma aynı içerikte sıfır yazma, değişen belgede CEO düzeltmesini ezmeden çakışma önerisi.

export interface BsComment {
  id: string | number
  author: string
  text?: string
  html?: string
  created_at?: string
}
export interface BsPage {
  id: string | number
  name: string
  markdown?: string
  html?: string
  comments?: BsComment[]
}
export interface BsBook {
  id: string | number
  name: string
  pages: BsPage[]
}
export interface BsShelf {
  id: string | number
  name: string
  description?: string
  books: BsBook[]
}
export interface BsDump {
  shelves: BsShelf[]
}

export interface ImportOptions {
  /** Raf adı → proje kodu. */
  projectMap?: Record<string, string>
  /** CEO'nun BookStack görünen adı: cevap bu kişinin son yorumundan alınır (yoksa son yorum). */
  ceoName?: string
}

export interface ImportReport {
  shelves: Array<{ shelf: string; project: string; projectCreated: boolean }>
  documents: Record<SyncOutcome, number>
  questions: { created: number; answered: number; unchanged: number }
  expectations: { created: number; done: number; unchanged: number }
  comments: { added: number }
  skipped: { index: number; other: number }
  warnings: string[]
}

const SOURCE = 'bookstack'
const IMPORT_PRINCIPAL: Principal = { kind: 'system', job: 'import-bookstack' }
const ACTOR = 'system:import-bookstack'

/** Harf/rakam dışını atar, Türkçe harfleri ASCII'ye indirir, büyük harfe çevirir (eşleştirme anahtarı). */
export const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

/* ---------- HTML -> markdown ---------- */

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENT[n.toLowerCase()] ?? m)
}

export function htmlToText(html: string): string {
  return decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n').replace(/<[^>]*>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Küçük, kayıplı dönüştürücü: başlık, liste, kalın/italik, kod, bağlantı, görsel, alıntı, tablo. Sonuç ayrıca süzülür. */
export function htmlToMarkdown(html: string): string {
  let t = html.replace(/\r\n?/g, '\n').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  t = t.replace(/<pre[^>]*>\s*(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/gi, (_m, c: string) => `\n\`\`\`\n${decode(c.replace(/<[^>]*>/g, ''))}\n\`\`\`\n`)
  t = t.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n: string, c: string) => `\n\n${'#'.repeat(Number(n))} ${c.replace(/<[^>]*>/g, '').trim()}\n\n`)
  t = t.replace(/<a\b[^>]*?href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, c: string) => `[${c.replace(/<[^>]*>/g, '').trim()}](${href})`)
  t = t.replace(/<img\b[^>]*?src\s*=\s*"([^"]*)"[^>]*?(?:alt\s*=\s*"([^"]*)")?[^>]*>/gi, (_m, src: string, alt: string | undefined) => `![${alt ?? ''}](${src})`)
  t = t.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '_$2_').replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
  t = t.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, c: string) => `\n\n${htmlToText(c).split('\n').map((l) => `> ${l}`).join('\n')}\n\n`)
  t = t.replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi, (_m, c: string) => `| ${c.replace(/<[^>]*>/g, '').trim()} `).replace(/<\/tr>/gi, '|\n').replace(/<\/?(table|thead|tbody|tr)[^>]*>/gi, '')
  t = t.replace(/<li[^>]*>/gi, '\n- ').replace(/<\/(ul|ol)>/gi, '\n').replace(/<br\s*\/?>/gi, '  \n').replace(/<\/p>/gi, '\n\n')
  return decode(t.replace(/<[^>]*>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/* ---------- sayfa sınıflandırma ---------- */

const INDEX_NAMES = new Set(['SORULAR', 'CEVAPLANANLAR', 'BEKLENENLER', 'YAPILANLAR'])
const ANSWERED_BOOKS = new Set(['CEVAPLANANLAR'])
const Q_TITLE = /^\s*S\s*-\s*(\d+)\s*(?:[·\-–—:.]|\s)\s*(.+)$/i
const B_TITLE = /^\s*B\s*-\s*(\d+)\s*(?:[·\-–—:.]|\s)\s*(.+)$/i

function kindOfBook(book: string): DocumentRow['kind'] {
  const n = norm(book)
  if (n.includes('MIMARI')) return 'mimari'
  if (n === 'ADR' || n.includes('KARAR')) return 'adr'
  if (n.includes('PLAN')) return 'plan'
  if (n.includes('RAPOR')) return 'rapor'
  return 'belge'
}

const pageBody = (p: BsPage): string => (p.markdown !== undefined && p.markdown.trim() !== '' ? p.markdown : p.html !== undefined ? htmlToMarkdown(p.html) : '')
const commentText = (c: BsComment): string => (c.text ?? (c.html !== undefined ? htmlToText(c.html) : '')).trim()

/** Yazma sayacı: yalnız veri değiştiren sonuçlar (denetim satırı yalnız bir şey yazıldıysa). */
const writes = (r: ImportReport): number => r.documents.created + r.documents.updated + r.documents.conflict + r.questions.created + r.questions.answered + r.expectations.created + r.expectations.done + r.comments.added

export class ImportService {
  constructor(
    private readonly d: CoreDeps,
    private readonly projects: ProjectService,
    private readonly docs: DocsService,
  ) {}

  private mapGet(source: string, id: string | number): { record_type: string; record_id: string; content_hash: string } | null {
    return (this.d.db.prepare('SELECT record_type, record_id, content_hash FROM import_map WHERE source = ? AND source_id = ?').get(`${SOURCE}:${source}`, String(id)) as { record_type: string; record_id: string; content_hash: string } | undefined) ?? null
  }

  private mapSet(source: string, id: string | number, type: string, recordId: string, hash = ''): void {
    this.d.db.prepare('INSERT OR REPLACE INTO import_map (source, source_id, record_type, record_id, content_hash) VALUES (?, ?, ?, ?, ?)').run(`${SOURCE}:${source}`, String(id), type, recordId, hash)
  }

  /** Proje çözümü: açık harita → önceki aktarım → kod/başlık eşleşmesi → yeni proje (kendi işleminde). */
  private resolveProject(shelf: BsShelf, opts: ImportOptions, warnings: string[]): { project: ProjectRow; created: boolean } | null {
    const repo = this.d.repo
    const sys = { kind: 'system', job: 'import-bookstack' } as const
    const byId = (id: string): ProjectRow | null => repo.projectByRef(Scope.of(sys), id)
    const mapped = opts.projectMap ? Object.entries(opts.projectMap).find(([k]) => norm(k) === norm(shelf.name))?.[1] : undefined
    if (mapped) {
      const p = repo.projectByRef(Scope.of(sys), mapped)
      if (p) return { project: p, created: false }
    }
    const prev = this.mapGet('shelf', shelf.id)
    if (prev) {
      const p = byId(prev.record_id)
      if (p) return { project: p, created: false }
    }
    const key = norm(shelf.name)
    const all = this.d.db.prepare('SELECT * FROM project').all() as ProjectRow[]
    const hit = all.find((p) => norm(p.code) === key || norm(p.title) === key)
    if (hit) return { project: hit, created: false }
    const taken = new Set(all.map((p) => p.code))
    let code = mapped?.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) ?? key.replace(/[0-9]/g, '').slice(0, 5)
    if (code.length < 2) code = 'IMP'
    if (taken.has(code)) {
      const base = code.slice(0, 4)
      const free = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => base + c).find((c) => !taken.has(c))
      if (!free) {
        warnings.push(`Raf atlandı (proje kodu çakışması): ${shelf.name}`)
        return null
      }
      code = free
    }
    const now = this.d.clock.nowIso().slice(0, 10)
    const end = `${Number(now.slice(0, 4)) + 1}${now.slice(4)}`
    const w = this.projects.create({ principal: IMPORT_PRINCIPAL, requestId: null }, { code, title: shelf.name.slice(0, 200), startDate: now, targetDate: end, ...(shelf.description ? { description: shelf.description.slice(0, 20_000) } : {}) })
    const created = repo.projectByRef(Scope.of(sys), w.value.id)!
    this.mapSet('shelf', shelf.id, 'project', created.id)
    return { project: created, created: true }
  }

  import(dump: BsDump, opts: ImportOptions = {}): ImportReport {
    const report: ImportReport = {
      shelves: [],
      documents: { created: 0, updated: 0, unchanged: 0, conflict: 0 },
      questions: { created: 0, answered: 0, unchanged: 0 },
      expectations: { created: 0, done: 0, unchanged: 0 },
      comments: { added: 0 },
      skipped: { index: 0, other: 0 },
      warnings: [],
    }
    for (const shelf of dump.shelves) {
      const resolved = this.resolveProject(shelf, opts, report.warnings)
      if (!resolved) continue
      const { project, created } = resolved
      report.shelves.push({ shelf: shelf.name, project: project.code, projectCreated: created })
      this.d.uow.write({ principal: IMPORT_PRINCIPAL, requestId: null }, (tx) => {
        this.mapSet('shelf', shelf.id, 'project', project.id)
        const before = writes(report)
        for (const book of shelf.books) for (const page of book.pages) this.importPage(tx, project, book, page, opts, report)
        if (writes(report) !== before || created) {
          tx.audit({ via: 'cli', action: 'importBookStack', recordType: 'project', recordId: project.id, ...auditDiff(null, { shelf: shelf.name, documents: report.documents, questions: report.questions, expectations: report.expectations, comments: report.comments.added }), summary: `${project.code}: BookStack aktarımı` })
        }
      })
    }
    return report
  }

  private importPage(tx: Tx, project: ProjectRow, book: BsBook, page: BsPage, opts: ImportOptions, r: ImportReport): void {
    const pageNorm = norm(page.name)
    if (INDEX_NAMES.has(pageNorm)) {
      r.skipped.index++
      return
    }
    const q = Q_TITLE.exec(page.name)
    const b = B_TITLE.exec(page.name)
    if (q) return this.importQuestion(project, book, page, Number(q[1]), q[2]!.trim(), opts, r)
    if (b) return this.importExpectation(project, page, Number(b[1]), b[2]!.trim(), r)
    this.importDocument(tx, project, book, page, r)
  }

  /* ----- belge ----- */

  private importDocument(tx: Tx, project: ProjectRow, book: BsBook, page: BsPage, r: ImportReport): void {
    const body = pageBody(page)
    const res = this.docs.syncInTx(tx, project, { sourcePath: `bookstack:page:${page.id}`, sourceSha: sha256(`${page.name}\n${body}`), title: page.name.slice(0, 200) || 'Başlıksız', body, kind: kindOfBook(book.name), book: book.name.slice(0, 120) }, 'import')
    r.documents[res.outcome]++
    for (const c of page.comments ?? []) {
      const text = commentText(c)
      if (text === '') continue
      const ins = this.d.db
        .prepare('INSERT OR IGNORE INTO document_comment (id, document_id, author, text, at, visibility, import_ref) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(this.d.ids.next('dm'), res.documentId, `bookstack:${c.author}`.slice(0, 120), text.slice(0, 5000), c.created_at ?? this.d.clock.nowIso(), 'internal', String(c.id))
      r.comments.added += ins.changes
    }
  }

  /* ----- soru ----- */

  private nextKeyNumber(projectId: string, kind: string, wanted: number, exists: (n: number) => boolean): number {
    const db = this.d.db
    db.prepare('INSERT OR IGNORE INTO project_counter (project_id, kind, next) VALUES (?, ?, 1)').run(projectId, kind)
    const n = exists(wanted) ? this.d.repo.nextCounter(projectId, kind) : wanted
    db.prepare('UPDATE project_counter SET next = MAX(next, ?) WHERE project_id = ? AND kind = ?').run(n + 1, projectId, kind)
    return n
  }

  private addQuestionComments(q: QuestionRow, page: BsPage, r: ImportReport): void {
    for (const c of page.comments ?? []) {
      const text = commentText(c)
      if (text === '' || this.mapGet('comment', c.id)) continue
      const id = this.d.ids.next('cm')
      this.d.repo.insertComment({ id, record_type: 'question', record_id: q.id, author: `bookstack:${c.author}`.slice(0, 120), text: text.slice(0, 5000), at: c.created_at ?? this.d.clock.nowIso(), visibility: 'internal' })
      this.mapSet('comment', c.id, 'comment', id)
      r.comments.added++
    }
  }

  private answerText(page: BsPage, opts: ImportOptions): string {
    const cs = (page.comments ?? []).filter((c) => commentText(c) !== '')
    const ceo = opts.ceoName ? cs.filter((c) => norm(c.author) === norm(opts.ceoName!)) : []
    const pick = (ceo.length ? ceo : cs).at(-1)
    return pick ? commentText(pick).slice(0, 5000) : 'BookStack: cevaplandı'
  }

  private importQuestion(project: ProjectRow, book: BsBook, page: BsPage, n: number, title: string, opts: ImportOptions, r: ImportReport): void {
    const { questions, clock, ids } = this.d
    const answered = ANSWERED_BOOKS.has(norm(book.name))
    const prev = this.mapGet('page', page.id)
    const now = clock.nowIso()
    if (prev) {
      const q = questions.rawQuestion(prev.record_id)
      if (!q) return
      this.addQuestionComments(q, page, r)
      // Durum asla geri alınmaz; yalnız BookStack'te sonradan cevaplanmış açık soru cevaplanır.
      if (answered && q.status === 'open' && !questions.answerOf(q.id)) {
        this.writeAnswer(q, this.answerText(page, opts), now)
        r.questions.answered++
      } else r.questions.unchanged++
      return
    }
    const key = (num: number): string => `${project.code}-S${num}`
    const used = (num: number): boolean => this.d.db.prepare('SELECT 1 FROM question WHERE project_id = ? AND key = ?').get(project.id, key(num)) !== undefined
    const num = this.nextKeyNumber(project.id, 'question', n, used)
    const body = sanitizeMarkdown(pageBody(page)).text.slice(0, 20_000)
    const row: QuestionRow = {
      id: ids.next('qs'),
      key: key(num),
      project_id: project.id,
      phase_id: null,
      title: title.slice(0, 200),
      status: 'open',
      visibility: 'internal',
      created_at: now,
      updated_at: now,
      version: 1,
      archived_at: null,
      created_by: ACTOR,
      body,
      asked_by: ACTOR,
      recommendation: null,
      source: `bookstack:page:${page.id}`,
      message_id: null,
      clarification: 0,
      withdrawn_reason: null,
    }
    questions.insertQuestion(row)
    this.mapSet('page', page.id, 'question', row.id)
    r.questions.created++
    this.addQuestionComments(row, page, r)
    if (answered) {
      this.writeAnswer(row, this.answerText(page, opts), now)
      r.questions.answered++
    }
  }

  private writeAnswer(q: QuestionRow, text: string, at: string): void {
    const seq = this.d.repo.nextCounter('*', 'answer')
    this.d.questions.insertAnswer({ questionId: q.id, seq, optionId: null, custom: text, comment: null, at })
    this.d.questions.update('question', q.id, { status: 'answered' }, at)
  }

  /* ----- beklenen ----- */

  private importExpectation(project: ProjectRow, page: BsPage, n: number, title: string, r: ImportReport): void {
    const prev = this.mapGet('page', page.id)
    const lastComment = (page.comments ?? []).map(commentText).filter((t) => t !== '').at(-1) ?? ''
    const done = /yapt[ıi]m|tamamland[ıi]|yapild[ıi]|yapıldı/i.test(lastComment)
    const now = this.d.clock.nowIso()
    if (prev) {
      const e = this.d.db.prepare('SELECT status FROM expectation WHERE id = ?').get(prev.record_id) as { status: string } | undefined
      if (e?.status === 'open' && done) {
        this.d.db.prepare("UPDATE expectation SET status = 'done', done_at = ?, note = ?, version = version + 1, updated_at = ? WHERE id = ?").run(now, lastComment.slice(0, 2000), now, prev.record_id)
        r.expectations.done++
      } else r.expectations.unchanged++
      return
    }
    const key = (num: number): string => `${project.code}-B${num}`
    const used = (num: number): boolean => this.d.db.prepare('SELECT 1 FROM expectation WHERE project_id = ? AND key = ?').get(project.id, key(num)) !== undefined
    const num = this.nextKeyNumber(project.id, 'expectation', n, used)
    const id = this.d.ids.next('ex')
    this.d.db
      .prepare(
        `INSERT INTO expectation (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, description, how, source, issue_id, note, done_at)
         VALUES (?, ?, ?, NULL, ?, ?, 'internal', ?, ?, 1, NULL, ?, ?, NULL, ?, NULL, ?, ?)`,
      )
      .run(id, key(num), project.id, title.slice(0, 200), done ? 'done' : 'open', now, now, ACTOR, sanitizeMarkdown(pageBody(page)).text.slice(0, 20_000), `bookstack:page:${page.id}`, done ? lastComment.slice(0, 2000) : null, done ? now : null)
    this.mapSet('page', page.id, 'expectation', id)
    r.expectations.created++
    if (done) r.expectations.done++
  }
}

/* ---------- canlı BookStack API'sinden dump ---------- */

export interface FetchOptions {
  baseUrl: string
  tokenId: string
  tokenSecret: string
  fetchFn?: typeof fetch
  /** Sayfa başına yorum çekilemezse (eski sürüm) uyarı ile devam eder. */
  onWarn?: (m: string) => void
}

export async function fetchBookStackDump(o: FetchOptions): Promise<BsDump> {
  const f = o.fetchFn ?? fetch
  const base = o.baseUrl.replace(/\/+$/, '')
  const get = async <T>(path: string): Promise<T> => {
    const res = await f(`${base}/api/${path}`, { headers: { authorization: `Token ${o.tokenId}:${o.tokenSecret}`, accept: 'application/json' } })
    if (!res.ok) throw new Error(`BookStack ${path}: HTTP ${res.status}`)
    return (await res.json()) as T
  }
  const list = async <T>(path: string): Promise<T[]> => {
    const out: T[] = []
    for (let offset = 0; ; offset += 100) {
      const r = await get<{ data: T[]; total?: number }>(`${path}${path.includes('?') ? '&' : '?'}count=100&offset=${offset}`)
      out.push(...r.data)
      if (r.data.length < 100) break
    }
    return out
  }
  const shelves: BsShelf[] = []
  for (const s of await list<{ id: number; name: string; description?: string }>('shelves')) {
    const detail = await get<{ books?: Array<{ id: number; name: string }> }>(`shelves/${s.id}`)
    const books: BsBook[] = []
    for (const b of detail.books ?? []) {
      const bd = await get<{ contents?: Array<{ id: number; type: string; pages?: Array<{ id: number }> }> }>(`books/${b.id}`)
      const pageIds = (bd.contents ?? []).flatMap((c) => (c.type === 'page' ? [c.id] : (c.pages ?? []).map((p) => p.id)))
      const pages: BsPage[] = []
      for (const id of pageIds) {
        const pg = await get<{ id: number; name: string; html?: string; markdown?: string }>(`pages/${id}`)
        let comments: BsComment[] = []
        try {
          const cs = await list<{ id: number; html?: string; text?: string; created_at?: string; created_by?: { name?: string } | number }>(`comments?filter[commentable_id]=${id}&filter[commentable_type]=page`)
          comments = cs.map((c) => ({ id: c.id, author: typeof c.created_by === 'object' ? (c.created_by?.name ?? 'bilinmiyor') : 'bilinmiyor', ...(c.html !== undefined ? { html: c.html } : {}), ...(c.text !== undefined ? { text: c.text } : {}), ...(c.created_at ? { created_at: c.created_at } : {}) }))
        } catch (e) {
          o.onWarn?.(`Sayfa ${id} yorumları alınamadı: ${(e as Error).message}`)
        }
        pages.push({ id: pg.id, name: pg.name, ...(pg.markdown ? { markdown: pg.markdown } : {}), ...(pg.html ? { html: pg.html } : {}), comments })
      }
      books.push({ id: b.id, name: b.name, pages })
    }
    shelves.push({ id: s.id, name: s.name, ...(s.description ? { description: s.description } : {}), books })
  }
  return { shelves }
}
