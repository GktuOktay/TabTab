import { createHash } from 'node:crypto'
import { defaultGates, hashBody, keyFor, type Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { Scope } from '../core/scope.js'
import { sanitizeMarkdown } from '../content/sanitize.js'
import type { DocsService, SyncOutcome } from '../docs/service.js'
import type { FileService } from '../files/service.js'
import type { DocumentRow } from '../docs/repo.js'
import type { QuestionRow } from '../questions/repo.js'
import type { ProjectService } from '../work/projects.js'
import type { ProjectRow } from '../work/rows.js'
import { auditDiff } from '../work/common.js'
import { attachReviewToSpec } from './link.js'
import { decisionVerdict, deriveDecisionTitle, externalSignature, isReviewPage, pageSourceDate, reviewedSpecNo, specNoOfName } from './classify.js'
import { nextCounterAsync, raiseCounterAsync } from '../core/rowops.js'
import { asAsync, asyncOf, assertOutsideTx, type Async, type AsyncDb } from '../db/async.js'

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
export interface BsTag {
  name: string
  value?: string
}
export interface BsRevision {
  id?: string | number
  markdown?: string
  html?: string
  created_at?: string
  created_by?: string
  summary?: string
}
export interface BsImage {
  id: string | number
  name: string
  /** Sayfa gövdesinde geçen adres (mutlak ya da `/uploads/...`). */
  url: string
  /** Dosya içeriği (dump alınırken indirilir); yoksa görsel aktarılamaz (uyarı). */
  data_base64?: string
}
export interface BsAttachment {
  id: string | number
  name: string
  /** Dış bağlantı eki (dosya değil). */
  link?: string
  data_base64?: string
}
export interface BsPage {
  id: string | number
  name: string
  markdown?: string
  html?: string
  comments?: BsComment[]
  tags?: BsTag[]
  /** Eskiden yeniye; yalnız belge ilk oluşurken belge sürümü olarak yazılır. */
  revisions?: BsRevision[]
  images?: BsImage[]
  attachments?: BsAttachment[]
  /** BookStack sayfa zamanları (ISO); aktarılan kaydın "kaynak tarihi" için (yoksa revizyon/yorum tarihi kullanılır). */
  created_at?: string
  updated_at?: string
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
  /** `importAsync` içinde hazırlanır: sayfa kimliği → dosya deposuna alınmış görsel/ek eşlemesi. */
  assets?: Map<string, PageAssets>
}

export interface PageAssets {
  /** [kaynak adres, TabTab adresi] (gövdede değiştirilir). */
  rewrites: Array<[string, string]>
  /** Sayfa sonuna eklenen "Ekler" bölümü (boş olabilir). */
  attachmentsMd: string
}

export interface ImportReport {
  shelves: Array<{ shelf: string; project: string; projectCreated: boolean }>
  documents: Record<SyncOutcome, number>
  questions: { created: number; answered: number; unchanged: number }
  expectations: { created: number; done: number; unchanged: number }
  comments: { added: number }
  skipped: { index: number; other: number }
  specs: { created: number; unchanged: number; conflict: number }
  /** BookStack'te imzalı/imzalanabilir görünen, `external_*` işaretiyle alınan spec sayısı (imza oluşmaz). */
  externalSigned: number
  decisions: { created: number; unchanged: number }
  files: { created: number; reused: number; failed: number }
  revisions: { added: number }
  tags: { recorded: number }
  archived: number
  /** İsterler kitabı → requirement kaydı, Raporlar kitabı → report kaydı (WP-3). */
  requirements: { created: number; unchanged: number }
  reports: { created: number; unchanged: number }
  /** Kuru çalıştırma farkı: kayıt başına bir satır. */
  changes: string[]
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

/** Kayıt türü: kitap adı (ya da `<!-- masa: durum;faz;tur -->` içindeki tür) belirler. */
export type PageKind = 'spec' | 'decision' | 'requirement' | 'report' | 'document'

const TUR: Record<string, PageKind> = { SPEC: 'spec', KARAR: 'decision', ADR: 'decision', ISTER: 'requirement', REQUIREMENT: 'requirement', RAPOR: 'report', REPORT: 'report', BELGE: 'document', MIMARI: 'document', PLAN: 'document' }

export function kindOfPage(book: string, meta: Meta): PageKind {
  if (meta.tur) {
    const t = TUR[norm(meta.tur)]
    if (t) return t
  }
  const n = norm(book)
  if (n.includes('SPEC')) return 'spec'
  if (n === 'ADR' || n.includes('KARAR')) return 'decision'
  if (n.includes('ISTER')) return 'requirement'
  if (n.includes('RAPOR')) return 'report'
  return 'document'
}

/* ---------- <!-- masa: durum;faz;tur --> ---------- */

export interface Meta {
  durum?: string
  faz?: string
  tur?: string
}
const MASA = /<!--\s*masa:\s*([\s\S]*?)-->/i
const META_KEYS: Record<string, keyof Meta> = { DURUM: 'durum', STATUS: 'durum', FAZ: 'faz', PHASE: 'faz', TUR: 'tur', TYPE: 'tur' }

/** `masa: taslak;F2;spec` (sıra: durum;faz;tür) ya da `masa: durum=taslak; faz=F2; tur=spec`. */
export function parseMasa(raw: string): Meta {
  const m = MASA.exec(raw)
  if (!m) return {}
  const out: Meta = {}
  const order: Array<keyof Meta> = ['durum', 'faz', 'tur']
  m[1]!.split(';').forEach((part, i) => {
    const t = part.trim()
    if (t === '') return
    const eq = /^([^=:]+)[=:]\s*(.*)$/.exec(t)
    const named = eq ? META_KEYS[norm(eq[1]!)] : undefined
    if (named && eq) out[named] = eq[2]!.trim()
    else if (!eq && order[i]) out[order[i]!] = t
  })
  return out
}

const rawOf = (p: BsPage): string => (p.markdown !== undefined && p.markdown.trim() !== '' ? p.markdown : (p.html ?? ''))
const convert = (p: { markdown?: string; html?: string }): string => (p.markdown !== undefined && p.markdown.trim() !== '' ? p.markdown.replace(MASA, '') : p.html !== undefined ? htmlToMarkdown(p.html) : '')
const applyRewrites = (text: string, rw: Array<[string, string]> | undefined): string => (rw ?? []).reduce((t, [a, b]) => (a === '' ? t : t.split(a).join(b)), text)

const pageBody = (p: BsPage, assets?: PageAssets): string => applyRewrites(convert(p), assets?.rewrites)

const tagsLine = (p: BsPage): string => {
  const t = (p.tags ?? []).filter((x) => x.name.trim() !== '').map((x) => (x.value ? `#${x.name.trim()}=${x.value.trim()}` : `#${x.name.trim()}`))
  return t.length ? `\n\nEtiketler: ${t.join(' ')}` : ''
}
/** Belge/spec/karar gövdesi: sayfa + Ekler bölümü + etiket satırı (TabTab'ta belge etiket alanı yok). */
const fullBody = (p: BsPage, assets?: PageAssets): string => `${pageBody(p, assets)}${assets?.attachmentsMd ?? ''}${tagsLine(p)}`.trim()
const commentText = (c: BsComment): string => (c.text ?? (c.html !== undefined ? htmlToText(c.html) : '')).trim()
/** İnceleme raporuna eklenen "BookStack yorumları" bölümü (boşsa ''). */
export const reviewComments = (p: BsPage): string => {
  const cs = (p.comments ?? []).map((c) => ({ c, t: commentText(c) })).filter((x) => x.t !== '')
  return cs.length ? `\n\n## BookStack yorumları\n\n${cs.map(({ c, t }) => `- **${c.author}**${c.created_at ? ` (${c.created_at.slice(0, 10)})` : ''}: ${t.replace(/\n+/g, ' ')}`).join('\n')}` : ''
}

/** Sayfanın hangi kayda dönüştüğü (aktarım ve `import-verify` aynı kuralı kullanır). */
export function classifyPage(book: BsBook, page: BsPage): 'index' | 'question' | 'expectation' | 'spec' | 'decision' | 'requirement' | 'report' | 'document' {
  if (INDEX_NAMES.has(norm(page.name))) return 'index'
  if (Q_TITLE.test(page.name)) return 'question'
  if (B_TITLE.test(page.name)) return 'expectation'
  const k = kindOfPage(book.name, parseMasa(rawOf(page)))
  // Spec kitabındaki inceleme/eleştiri/görüş sayfaları spec değil rapordur (ADR-0009).
  if (k === 'spec' && isReviewPage(page.name)) return 'report'
  return k === 'spec' || k === 'decision' || k === 'requirement' || k === 'report' ? k : 'document'
}

/** Yazma sayacı: yalnız veri değiştiren sonuçlar (denetim satırı yalnız bir şey yazıldıysa). */
const writes = (r: ImportReport): number => r.documents.created + r.documents.updated + r.documents.conflict + r.questions.created + r.questions.answered + r.expectations.created + r.expectations.done + r.comments.added + r.specs.created + r.decisions.created + r.requirements.created + r.reports.created + r.files.created

type Resolved = { project: ProjectRow; created: boolean; known: Map<string, string> }

export class ImportService {
  constructor(
    private readonly d: CoreDeps,
    private readonly projects: ProjectService,
    private readonly docs: DocsService,
    private readonly files?: FileService,
  ) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get repo(): Async<CoreDeps['repo']> {
    return asAsync(this.d.repo)
  }

  private get specs(): Async<CoreDeps['specs']> {
    return asAsync(this.d.specs)
  }

  private get questions(): Async<CoreDeps['questions']> {
    return asAsync(this.d.questions)
  }

  private async mapGet(source: string, id: string | number): Promise<{ record_type: string; record_id: string; content_hash: string } | null> {
    return (await this.db.get('SELECT record_type, record_id, content_hash FROM import_map WHERE source = ? AND source_id = ?', [`${SOURCE}:${source}`, String(id)]) as { record_type: string; record_id: string; content_hash: string } | undefined) ?? null
  }

  private async mapSet(source: string, id: string | number, type: string, recordId: string, hash = ''): Promise<void> {
    await this.db.run('INSERT INTO import_map (source, source_id, record_type, record_id, content_hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT (source, source_id) DO UPDATE SET record_type = excluded.record_type, record_id = excluded.record_id, content_hash = excluded.content_hash', [`${SOURCE}:${source}`, String(id), type, recordId, hash])
  }

  /** Var olan projeye aktarım yazmadır: arşivliyse raf atlanır, hiçbir kayıt yazılmaz (spec-0018 REQ-6). */
  private existing(project: ProjectRow, shelfName: string, warnings: string[]): { project: ProjectRow; created: boolean } | null {
    if (project.archived_at !== null) {
      warnings.push(`Raf atlandı (project_archived): ${shelfName}`)
      return null
    }
    return { project, created: false }
  }

  /** Proje çözümü: açık harita → önceki aktarım → kod/başlık eşleşmesi → yeni proje (kendi işleminde). */
  /**
   * Proje çözümü, raf eşlemesi ve rafın dosya eşlemeleri tek yazma işlemindedir: okunanlar yazma anında geçerlidir.
   * `known`: `tür:kaynak kimliği` → dosya özeti.
   */
  private async resolveProject(shelf: BsShelf, opts: ImportOptions, warnings: string[]): Promise<Resolved | null> {
    return (
      await this.d.uow.writeAsync({ principal: IMPORT_PRINCIPAL, requestId: null }, async () => {
        const hit = await this.findProject(shelf, opts, warnings)
        if (!hit) return null
        await this.mapSet('shelf', shelf.id, 'project', hit.project.id)
        const known = new Map<string, string>()
        for (const page of shelf.books.flatMap((book) => book.pages)) {
          for (const [kind, list] of [['image', page.images], ['attachment', page.attachments]] as const) {
            for (const a of list ?? []) {
              const prev = await this.mapGet(kind, a.id)
              if (prev) known.set(`${kind}:${a.id}`, prev.record_id)
            }
          }
        }
        return { ...hit, known }
      })
    ).value
  }

  private async findProject(shelf: BsShelf, opts: ImportOptions, warnings: string[]): Promise<{ project: ProjectRow; created: boolean } | null> {
    const repo = this.repo
    const sys = { kind: 'system', job: 'import-bookstack' } as const
    const byId = (id: string): Promise<ProjectRow | null> => repo.projectByRef(Scope.of(sys), id)
    const mapped = opts.projectMap ? Object.entries(opts.projectMap).find(([k]) => norm(k) === norm(shelf.name))?.[1] : undefined
    if (mapped) {
      const p = await repo.projectByRef(Scope.of(sys), mapped)
      if (p) return this.existing(p, shelf.name, warnings)
    }
    const prev = await this.mapGet('shelf', shelf.id)
    if (prev) {
      const p = await byId(prev.record_id)
      if (p) return this.existing(p, shelf.name, warnings)
    }
    const key = norm(shelf.name)
    const all = await this.db.all('SELECT * FROM project') as ProjectRow[]
    const hit = all.find((p) => norm(p.code) === key || norm(p.title) === key)
    if (hit) return this.existing(hit, shelf.name, warnings)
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
    const w = await asAsync(this.projects).create({ principal: IMPORT_PRINCIPAL, requestId: null }, { code, title: shelf.name.slice(0, 200), startDate: now, targetDate: end, ...(shelf.description ? { description: shelf.description.slice(0, 20_000) } : {}) })
    const created = (await repo.projectByRef(Scope.of(sys), w.value.id))!
    return { project: created, created: true }
  }

  private newReport(): ImportReport {
    return {
      shelves: [],
      documents: { created: 0, updated: 0, unchanged: 0, conflict: 0 },
      questions: { created: 0, answered: 0, unchanged: 0 },
      expectations: { created: 0, done: 0, unchanged: 0 },
      comments: { added: 0 },
      skipped: { index: 0, other: 0 },
      specs: { created: 0, unchanged: 0, conflict: 0 },
      decisions: { created: 0, unchanged: 0 },
      files: { created: 0, reused: 0, failed: 0 },
      revisions: { added: 0 },
      tags: { recorded: 0 },
      archived: 0,
      externalSigned: 0,
      requirements: { created: 0, unchanged: 0 },
      reports: { created: 0, unchanged: 0 },
      changes: [],
      warnings: [],
    }
  }

  /**
   * Görsel/ek dosyalarını dosya deposuna alır (async), sonra senkron aktarımı çalıştırır. Projeler önce çözülür (yeni proje
   * burada açılır); dosyalar proje kapsamında saklanır. Dosya olmayan dump'ta `import` ile aynıdır.
   */
  async importAsync(dump: BsDump, opts: ImportOptions = {}): Promise<ImportReport> {
    const report = this.newReport()
    const pre = new Map<string | number, Resolved>()
    const assets = new Map<string, PageAssets>()
    for (const shelf of dump.shelves) {
      const resolved = await this.resolveProject(shelf, opts, report.warnings)
      if (!resolved) continue
      pre.set(shelf.id, resolved)
      for (const book of shelf.books) for (const page of book.pages) await this.ingestAssets(resolved, shelf, page, assets, report)
    }
    return await this.run(dump, { ...opts, assets }, report, pre)
  }

  async import(dump: BsDump, opts: ImportOptions = {}): Promise<ImportReport> {
    return await this.run(dump, opts, this.newReport(), new Map())
  }

  private async ingestAssets({ project, known }: Resolved, shelf: BsShelf, page: BsPage, out: Map<string, PageAssets>, r: ImportReport): Promise<void> {
    if (!this.files || ((page.images ?? []).length === 0 && (page.attachments ?? []).length === 0)) return
    const rewrites: Array<[string, string]> = []
    const att: string[] = []
    const take = async (kind: 'image' | 'attachment', id: string | number, name: string, b64: string | undefined): Promise<string | null> => {
      const prev = known.get(`${kind}:${id}`)
      if (prev) {
        r.files.reused++
        return `/api/v1/files/${prev}`
      }
      if (!b64) {
        r.files.failed++
        r.warnings.push(`${shelf.name}/${page.name}: ${kind} "${name}" içeriksiz (dump'ta data_base64 yok), aktarılamadı`)
        return null
      }
      try {
        const f = await this.files!.ingest({ data: Buffer.from(b64, 'base64'), name, project: project.id, createdBy: ACTOR })
        await this.mapSet(kind, id, 'file', f.sha)
        known.set(`${kind}:${id}`, f.sha)
        r.files.created++
        r.changes.push(`yeni dosya: ${project.code}/${f.name} (${f.size} bayt)`)
        return `/api/v1/files/${f.sha}`
      } catch (e) {
        r.files.failed++
        r.warnings.push(`${shelf.name}/${page.name}: ${kind} "${name}" reddedildi (${e instanceof Error ? e.message : 'hata'})`)
        return null
      }
    }
    for (const im of page.images ?? []) {
      const url = await take('image', im.id, im.name, im.data_base64)
      if (url) {
        rewrites.push([im.url, url])
        // mutlak adres verildiyse göreli biçimi de değiştir
        const rel = /^https?:\/\/[^/]+(\/.*)$/.exec(im.url)?.[1]
        if (rel) rewrites.push([rel, url])
      }
    }
    for (const a of page.attachments ?? []) {
      if (a.link) {
        att.push(`- [${a.name}](${a.link})`)
        continue
      }
      const url = await take('attachment', a.id, a.name, a.data_base64)
      if (url) att.push(`- [${a.name}](${url})`)
    }
    out.set(String(page.id), { rewrites, attachmentsMd: att.length ? `\n\n## Ekler\n\n${att.join('\n')}` : '' })
  }

  private async run(dump: BsDump, opts: ImportOptions, report: ImportReport, pre: Map<string | number, Resolved>): Promise<ImportReport> {
    for (const shelf of dump.shelves) {
      const resolved = pre.get(shelf.id) ?? await this.resolveProject(shelf, opts, report.warnings)
      if (!resolved) continue
      const { project, created } = resolved
      report.shelves.push({ shelf: shelf.name, project: project.code, projectCreated: created })
      if (created) report.changes.push(`yeni proje: ${project.code} (${shelf.name})`)
      await this.d.uow.writeAsync({ principal: IMPORT_PRINCIPAL, requestId: null }, async (tx) => {
        const before = writes(report)
        this.specByNo.clear()
        this.pendingReviews.length = 0
        for (const book of shelf.books) for (const page of book.pages) await this.importPage(project, book, page, opts, report)
        await this.linkReviews(project, report)
        if (writes(report) !== before || created) {
          await tx.audit({
            via: 'cli',
            action: 'importBookStack',
            recordType: 'project',
            recordId: project.id,
            ...auditDiff(null, { via: 'import', shelf: shelf.name, documents: report.documents, questions: report.questions, expectations: report.expectations, requirements: report.requirements, reports: report.reports, specs: report.specs, decisions: report.decisions, files: report.files, comments: report.comments.added }),
            summary: `${project.code}: BookStack aktarımı`,
            payload: { via: 'import', source: 'bookstack' },
          })
        }
      })
    }
    return report
  }

  /** Rapor olarak aktarılan inceleme sayfaları (raf sonunda spec'lerine bağlanır) ve spec numarası → spec kimliği. */
  private readonly pendingReviews: Array<{ reportId: string; name: string; body: string }> = []
  private readonly specByNo = new Map<number, string>()

  /** İnceleme → konu spec: önce sayfa başlığındaki numaranın spec sayfası (anahtar çakışmasına dayanıklı), yoksa aynı projede anahtar. */
  private async linkReviews(project: ProjectRow, r: ImportReport): Promise<void> {
    for (const rv of this.pendingReviews) {
      const no = reviewedSpecNo(rv.name, rv.body)
      let spec: { id: string; key: string } | undefined
      if (no !== null) {
        const id = this.specByNo.get(no)
        spec = id ? (await this.db.get('SELECT id, key FROM spec WHERE id = ?', [id]) as { id: string; key: string } | undefined) : (await this.db.get('SELECT id, key FROM spec WHERE key = ? AND project_id = ?', [keyFor.spec(no), project.id]) as { id: string; key: string } | undefined)
      }
      if (!spec) {
        r.warnings.push(`${project.code}/${rv.name}: incelenen spec belirlenemedi; rapor bağsız kaldı`)
        continue
      }
      await attachReviewToSpec(this.db, { reportId: rv.reportId, specId: spec.id, specKey: spec.key, linkId: this.d.ids.next('lk'), by: ACTOR, at: this.d.clock.nowIso() })
    }
    this.pendingReviews.length = 0
  }

  private async phaseOf(project: ProjectRow, faz: string | undefined, r: ImportReport): Promise<string | null> {
    if (!faz) return null
    const f = faz.trim().toUpperCase()
    const row = await this.db.get('SELECT id FROM phase WHERE project_id = ? AND (key = ? OR key = ?)', [project.id, f, `${project.code}-${f}`]) as { id: string } | undefined
    if (!row) r.warnings.push(`${project.code}: faz bulunamadı (${faz}), fazsız aktarıldı`)
    return row?.id ?? null
  }

  private async importPage(project: ProjectRow, book: BsBook, page: BsPage, opts: ImportOptions, r: ImportReport): Promise<void> {
    const pageNorm = norm(page.name)
    if (INDEX_NAMES.has(pageNorm)) {
      r.skipped.index++
      return
    }
    const meta = parseMasa(rawOf(page))
    const assets = opts.assets?.get(String(page.id))
    const q = Q_TITLE.exec(page.name)
    const b = B_TITLE.exec(page.name)
    if (q) return await this.importQuestion(project, book, page, Number(q[1]), q[2]!.trim(), opts, meta, r)
    if (b) return await this.importExpectation(project, page, Number(b[1]), b[2]!.trim(), meta, r)
    const kind = kindOfPage(book.name, meta)
    if (kind === 'spec' && isReviewPage(page.name)) return await this.importPlanRecord('report', project, page, meta, assets, r, true)
    if (kind === 'spec') return await this.importSpec(project, page, meta, assets, opts, r)
    if (kind === 'decision') return await this.importDecision(project, page, meta, assets, r)
    if (kind === 'requirement') return await this.importPlanRecord('requirement', project, page, meta, assets, r)
    if (kind === 'report') return await this.importPlanRecord('report', project, page, meta, assets, r)
    await this.importDocument(project, book, page, meta, assets, r)
  }

  /* ----- ister / rapor (WP-3) ----- */

  /** İsterler → `requirement` (yapıldı/teslim durumu `delivered`, yoksa `new`), Raporlar → `report` (okunmuş). Tekrar aktarım kaydı değiştirmez. */
  private async importPlanRecord(kind: 'requirement' | 'report', project: ProjectRow, page: BsPage, meta: Meta, assets: PageAssets | undefined, r: ImportReport, review = false): Promise<void> {
    const counts = kind === 'requirement' ? r.requirements : r.reports
    if (await this.mapGet('page', page.id)) {
      counts.unchanged++
      return
    }
    const now = this.d.clock.nowIso()
    const n = await this.nextKeyNumber(project.id, kind, null, () => Promise.resolve(false))
    const key = keyFor[kind](project.code, n)
    const id = this.d.ids.next(kind === 'requirement' ? 'rq' : 'rp')
    const title = page.name.slice(0, 200) || 'Başlıksız'
    let body = sanitizeMarkdown(fullBody(page, assets)).text.slice(0, 100_000)
    // İnceleme raporlarında BookStack yorumları gövdenin sonuna işlenir (rapor kaydında yorum alanı yok).
    if (review) body = sanitizeMarkdown(`${body}${reviewComments(page)}`).text.slice(0, 100_000)
    const phase = await this.phaseOf(project, meta.faz, r)
    if (kind === 'requirement') {
      const delivered = /yap[ıi]ld[ıi]|teslim|tamam/i.test(norm(meta.durum ?? '').toLowerCase())
      await this.db.run(`INSERT INTO requirement (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, goal_id, objective_index, delivery_id, acceptance, requested_by)
           VALUES (?, ?, ?, ?, ?, ?, 'internal', ?, ?, 1, NULL, ?, NULL, NULL, NULL, ?, ?)`, [id, key, project.id, phase, title, delivered ? 'delivered' : 'new', now, now, ACTOR, JSON.stringify(body.trim() === '' ? [] : [body.slice(0, 2000)]), ACTOR])
    } else {
      await this.db.run(`INSERT INTO report (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, author_id, body, attachments, read_at)
           VALUES (?, ?, ?, ?, ?, 'read', 'internal', ?, ?, 1, NULL, ?, ?, ?, '[]', ?)`, [id, key, project.id, phase, title, now, now, ACTOR, ACTOR, body, now])
    }
    await this.mapSet('page', page.id, kind, id, sha256(`${page.name}\n${body}`))
    counts.created++
    r.changes.push(`yeni ${kind === 'requirement' ? 'ister' : 'rapor'}: ${key} ${title}${review ? ' (inceleme)' : ''}`)
    if (review) this.pendingReviews.push({ reportId: id, name: page.name, body })
  }

  /* ----- belge ----- */

  private async importDocument(project: ProjectRow, book: BsBook, page: BsPage, meta: Meta, assets: PageAssets | undefined, r: ImportReport): Promise<void> {
    const body = fullBody(page, assets)
    const history = [...(page.revisions ?? [])]
      .map((v) => ({ body: applyRewrites(convert(v), assets?.rewrites), author: `bookstack:${v.created_by ?? 'bilinmiyor'}`.slice(0, 120), at: v.created_at, summary: (v.summary ?? '').slice(0, 500) }))
      .filter((v) => v.body.trim() !== '')
      .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
    // `syncInTx`'in ikizi yok: iç senkron `write` açık işlemin çerçevesini paylaşır.
    const { value: res } = this.d.uow.write({ principal: IMPORT_PRINCIPAL, requestId: null }, (stx) => this.docs.syncInTx(stx, project, { sourcePath: `bookstack:page:${page.id}`, sourceSha: sha256(`${page.name}\n${body}`), title: page.name.slice(0, 200) || 'Başlıksız', body, kind: kindOfBook(book.name), book: book.name.slice(0, 120), history }, 'import'))
    r.documents[res.outcome]++
    if (res.outcome === 'created') {
      r.changes.push(`yeni belge: ${project.code}/${page.name}`)
      r.revisions.added += res.row.current_version - 1
      if ((page.tags ?? []).length) r.tags.recorded++
      if (norm(meta.durum ?? '') === 'ESKIDI') {
        await this.db.run('UPDATE document SET archived_at = ? WHERE id = ?', [this.d.clock.nowIso(), res.documentId])
        r.archived++
      }
    } else if (res.outcome !== 'unchanged') r.changes.push(`${res.outcome === 'conflict' ? 'çakışma (öneri açıldı)' : 'güncellendi'}: ${project.code}/${page.name}`)
    await this.addDocComments(res.documentId, page, r)
  }

  private async addDocComments(documentId: string, page: BsPage, r: ImportReport): Promise<void> {
    for (const c of page.comments ?? []) {
      const text = commentText(c)
      // NUL ile başlayan metnin SQL uzunluğu 0'dır: CHECK reddeder, `ON CONFLICT` yutmaz (spec 0030 R-4).
      if (text === '' || text.startsWith('\0')) continue
      const ins = await this.db.run('INSERT INTO document_comment (id, document_id, author, text, at, visibility, import_ref) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [this.d.ids.next('dm'), documentId, `bookstack:${c.author}`.slice(0, 120), text.slice(0, 5000), c.created_at ?? this.d.clock.nowIso(), 'internal', String(c.id)])
      r.comments.added += ins.changes
    }
  }

  /* ----- spec / karar ----- */

  private async nextKeyNumber(projectId: string, kind: string, wanted: number | null, exists: (n: number) => Promise<boolean>): Promise<number> {
    const db = this.db
    const n = wanted === null || (await exists(wanted)) ? await nextCounterAsync(this.db, projectId, kind) : wanted
    await raiseCounterAsync(db, projectId, kind, n + 1)
    return n
  }

  /** Genel yorum (spec/karar/soru): `import_map` ile tekrar eklenmez. `İMZALIYORUM` yazan yorum da düz yorumdur (imza sayılmaz). */
  private async addRecordComments(type: 'spec' | 'decision' | 'question', recordId: string, page: BsPage, r: ImportReport): Promise<void> {
    for (const c of page.comments ?? []) {
      const text = commentText(c)
      if (text === '' || await this.mapGet('comment', c.id)) continue
      const id = this.d.ids.next('cm')
      await this.repo.insertComment({ id, record_type: type, record_id: recordId, author: `bookstack:${c.author}`.slice(0, 120), text: text.slice(0, 5000), at: c.created_at ?? this.d.clock.nowIso(), visibility: 'internal' })
      await this.mapSet('comment', c.id, 'comment', id)
      r.comments.added++
    }
  }

  private async importSpec(project: ProjectRow, page: BsPage, meta: Meta, assets: PageAssets | undefined, opts: ImportOptions, r: ImportReport): Promise<void> {
    const { ids, clock } = this.d
    const specs = this.specs
    const m = /^\s*spec\s*-?\s*(\d+)\s*(?:[·\-–—:.]|\s)\s*(.+)$/i.exec(page.name)
    const title = (m?.[2] ?? page.name).trim().slice(0, 200) || 'Başlıksız'
    const body = sanitizeMarkdown(fullBody(page, assets)).text.slice(0, 100_000)
    const srcHash = sha256(`${page.name}\n${body}`)
    const prev = await this.mapGet('page', page.id)
    const no = specNoOfName(page.name)
    if (prev) {
      if (no !== null) this.specByNo.set(no, prev.record_id)
      await this.addRecordComments('spec', prev.record_id, page, r)
      if (prev.content_hash === srcHash) r.specs.unchanged++
      else {
        // Sürümler değişmez ve imzaya bağlıdır: kaynak değişikliği spec'e uygulanmaz.
        r.specs.conflict++
        r.warnings.push(`${project.code}/${page.name}: spec BookStack'te değişmiş; TabTab spec'i (sürümleri/imzaları) değiştirilmedi`)
      }
      return
    }
    const n = await this.nextKeyNumber('*', 'spec', m ? Number(m[1]) : null, async (num) => await this.db.get('SELECT 1 FROM spec WHERE key = ?', [keyFor.spec(num)]) !== undefined)
    const now = clock.nowIso()
    const id = ids.next('sp')
    const lane = 2
    await specs.insertSpec({ id, key: keyFor.spec(n), project_id: project.id, phase_id: await this.phaseOf(project, meta.faz, r), title, status: 'draft', visibility: 'internal', created_at: now, updated_at: now, version: 1, archived_at: null, created_by: ACTOR, lane, current_version: 1, version_label: '0.1', decision_id: null, author: ACTOR })
    await specs.insertVersion({ spec_id: id, n: 1, label: '0.1', body, body_hash: hashBody(body), summary: 'BookStack aktarımı', author: ACTOR, author_token_id: null, created_at: now })
    for (const g of defaultGates(lane)) await specs.upsertGate(id, g.name, g.status !== 'na', 'lane')
    await this.mapSet('page', page.id, 'spec', id, srcHash)
    if (no !== null) this.specByNo.set(no, id)
    r.specs.created++
    r.changes.push(`yeni spec: ${keyFor.spec(n)} ${title}`)
    if ((page.tags ?? []).length) r.tags.recorded++
    const ext = externalSignature(page, meta, opts.ceoName ? { ceoName: opts.ceoName } : {})
    if (ext) {
      // Geçmiş imza taşınmaz (durum `draft`, imza satırı yok); yalnız bilgi amaçlı işaret yazılır (ADR-0009), imza TabTab'ta yeniden atılır.
      await this.db.run('UPDATE spec SET external_status = ?, external_source = ?, external_at = ? WHERE id = ?', [ext.status, SOURCE, ext.at, id])
      r.externalSigned++
      await this.repo.insertComment({ id: ids.next('cm'), record_type: 'spec', record_id: id, author: ACTOR, text: "BookStack'te imzalı görünüyordu; imza taşınmadı, TabTab'ta yeniden imzalanmalı.", at: now, visibility: 'internal' })
    }
    await this.addRecordComments('spec', id, page, r)
  }

  private async importDecision(project: ProjectRow, page: BsPage, meta: Meta, assets: PageAssets | undefined, r: ImportReport): Promise<void> {
    const { ids, clock } = this.d
    const questions = this.questions
    const m = /^\s*(?:ADR|D|KARAR)\s*-?\s*(\d+)\s*(?:[·\-–—:.]|\s)\s*(.+)$/i.exec(page.name)
    const title = (m?.[2] ?? page.name).trim().slice(0, 200) || 'Başlıksız'
    const context = sanitizeMarkdown(fullBody(page, assets)).text.slice(0, 20_000)
    const prev = await this.mapGet('page', page.id)
    if (prev) {
      await this.addRecordComments('decision', prev.record_id, page, r)
      r.decisions.unchanged++
      return
    }
    const key = (num: number): string => keyFor.decision(project.code, num)
    const n = await this.nextKeyNumber(project.id, 'decision', m ? Number(m[1]) : null, async (num) => await this.db.get('SELECT 1 FROM decision WHERE project_id = ? AND key = ?', [project.id, key(num)]) !== undefined)
    const now = clock.nowIso()
    // BookStack'te kayıtlı karar verilmiş karardır (accepted, kaynak zamanıyla); kaynak açıkça "öneri/taslak" diyorsa proposed kalır.
    const verdict = decisionVerdict(page, meta, context)
    const accepted = verdict === 'accepted'
    if (verdict === 'other') r.warnings.push(`${project.code}/${page.name}: karar BookStack'te reddedilmiş/geçersiz görünüyor; "önerildi" bırakıldı, gözden geçirin`)
    const derived = deriveDecisionTitle(title, context)
    const id = ids.next('dc')
    await questions.insertDecision({ id, key: key(n), project_id: project.id, phase_id: await this.phaseOf(project, meta.faz, r), title: derived ?? title, status: accepted ? 'accepted' : 'proposed', visibility: 'internal', created_at: now, updated_at: now, version: 1, archived_at: null, created_by: ACTOR, context, chosen_option_id: null, superseded_by: null, question_id: null })
    if (accepted || derived) await this.db.run('UPDATE decision SET decided_source = ?, decided_at = ?, original_title = ? WHERE id = ?', [accepted ? SOURCE : null, accepted ? (pageSourceDate(page) ?? now) : null, derived ? title : null, id])
    await this.mapSet('page', page.id, 'decision', id)
    r.decisions.created++
    r.changes.push(`yeni karar: ${key(n)} ${derived ?? title}`)
    if ((page.tags ?? []).length) r.tags.recorded++
    await this.addRecordComments('decision', id, page, r)
  }

  /* ----- soru ----- */

  private answerText(page: BsPage, opts: ImportOptions): string {
    const cs = (page.comments ?? []).filter((c) => commentText(c) !== '')
    const ceo = opts.ceoName ? cs.filter((c) => norm(c.author) === norm(opts.ceoName!)) : []
    const pick = (ceo.length ? ceo : cs).at(-1)
    return pick ? commentText(pick).slice(0, 5000) : 'BookStack: cevaplandı'
  }

  private async importQuestion(project: ProjectRow, book: BsBook, page: BsPage, n: number, title: string, opts: ImportOptions, meta: Meta, r: ImportReport): Promise<void> {
    const { clock, ids } = this.d
    const questions = this.questions
    const answered = ANSWERED_BOOKS.has(norm(book.name))
    const prev = await this.mapGet('page', page.id)
    const now = clock.nowIso()
    if (prev) {
      const q = await questions.rawQuestion(prev.record_id)
      if (!q) return
      await this.addRecordComments('question', q.id, page, r)
      // Durum asla geri alınmaz; yalnız BookStack'te sonradan cevaplanmış açık soru cevaplanır.
      if (answered && q.status === 'open' && !await questions.answerOf(q.id)) {
        await this.writeAnswer(q, this.answerText(page, opts), now)
        r.questions.answered++
      } else r.questions.unchanged++
      return
    }
    const key = (num: number): string => `${project.code}-S${num}`
    const used = async (num: number): Promise<boolean> => await this.db.get('SELECT 1 FROM question WHERE project_id = ? AND key = ?', [project.id, key(num)]) !== undefined
    const num = await this.nextKeyNumber(project.id, 'question', n, used)
    const body = sanitizeMarkdown(pageBody(page, opts.assets?.get(String(page.id)))).text.slice(0, 20_000)
    const row: QuestionRow = {
      id: ids.next('qs'),
      key: key(num),
      project_id: project.id,
      phase_id: await this.phaseOf(project, meta.faz, r),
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
    await questions.insertQuestion(row)
    await this.mapSet('page', page.id, 'question', row.id)
    r.questions.created++
    r.changes.push(`yeni soru: ${row.key} ${row.title}`)
    await this.addRecordComments('question', row.id, page, r)
    if (answered) {
      await this.writeAnswer(row, this.answerText(page, opts), now)
      r.questions.answered++
    }
  }

  private async writeAnswer(q: QuestionRow, text: string, at: string): Promise<void> {
    const seq = await nextCounterAsync(this.db, '*', 'answer')
    await this.questions.insertAnswer({ questionId: q.id, seq, optionId: null, custom: text, comment: null, at })
    await this.questions.update('question', q.id, { status: 'answered' }, at)
  }

  /* ----- beklenen ----- */

  private async importExpectation(project: ProjectRow, page: BsPage, n: number, title: string, meta: Meta, r: ImportReport): Promise<void> {
    const prev = await this.mapGet('page', page.id)
    const lastComment = (page.comments ?? []).map(commentText).filter((t) => t !== '').at(-1) ?? ''
    const done = /yapt[ıi]m|tamamland[ıi]|yapild[ıi]|yapıldı/i.test(lastComment) || /yap[ıi]ld[ıi]|tamam/i.test(norm(meta.durum ?? '').toLowerCase())
    const now = this.d.clock.nowIso()
    if (prev) {
      const e = await this.db.get('SELECT status FROM expectation WHERE id = ?', [prev.record_id]) as { status: string } | undefined
      if (e?.status === 'open' && done) {
        await this.db.run("UPDATE expectation SET status = 'done', done_at = ?, note = ?, version = version + 1, updated_at = ? WHERE id = ?", [now, lastComment.slice(0, 2000), now, prev.record_id])
        r.expectations.done++
      } else r.expectations.unchanged++
      return
    }
    const key = (num: number): string => `${project.code}-B${num}`
    const used = async (num: number): Promise<boolean> => await this.db.get('SELECT 1 FROM expectation WHERE project_id = ? AND key = ?', [project.id, key(num)]) !== undefined
    const num = await this.nextKeyNumber(project.id, 'expectation', n, used)
    const id = this.d.ids.next('ex')
    await this.db.run(`INSERT INTO expectation (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, description, how, source, issue_id, note, done_at)
         VALUES (?, ?, ?, ?, ?, ?, 'internal', ?, ?, 1, NULL, ?, ?, NULL, ?, NULL, ?, ?)`, [id, key(num), project.id, await this.phaseOf(project, meta.faz, r), title.slice(0, 200), done ? 'done' : 'open', now, now, ACTOR, sanitizeMarkdown(pageBody(page)).text.slice(0, 20_000), `bookstack:page:${page.id}`, done ? lastComment.slice(0, 2000) : null, done ? now : null])
    await this.mapSet('page', page.id, 'expectation', id)
    r.expectations.created++
    r.changes.push(`yeni beklenen: ${key(num)} ${title}`)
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
  const raw = o.fetchFn ?? fetch
  /* Ağ okumaları açık işlemin dışındadır. */
  /** BookStack dakikalık istek sınırı (429): Retry-After kadar (yoksa 10 sn) bekleyip yeniden dener. */
  const f: typeof fetch = async (input, init) => {
    assertOutsideTx('bookstack-fetch')
    for (let attempt = 0; ; attempt++) {
      const res = await raw(input, init)
      if (res.status !== 429 || attempt >= 8) return res
      const wait = Number(res.headers.get('retry-after')) || 10
      await new Promise((r) => setTimeout(r, wait * 1000))
    }
  }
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
  const bytes = async (url: string): Promise<Buffer> => {
    const res = await f(url, { headers: { authorization: `Token ${o.tokenId}:${o.tokenSecret}` } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
  }
  /** Gövdede geçen, BookStack'in kendi `/uploads/` adresindeki görseller indirilir. */
  const fetchImages = async (text: string, pageId: number): Promise<BsImage[]> => {
    const urls = new Set<string>()
    for (const m of text.matchAll(/(?:src\s*=\s*"|\]\()([^"\s)]+)/g)) if (/\/uploads\/images\//.test(m[1]!)) urls.add(m[1]!)
    const out: BsImage[] = []
    for (const u of urls) {
      try {
        const abs = /^https?:/.test(u) ? u : `${base}${u.startsWith('/') ? '' : '/'}${u}`
        out.push({ id: createHash('sha256').update(abs).digest('hex').slice(0, 16), name: decodeURIComponent(abs.split('/').pop() ?? 'gorsel'), url: u, data_base64: (await bytes(abs)).toString('base64') })
      } catch (e) {
        o.onWarn?.(`Sayfa ${pageId} görseli alınamadı (${u}): ${(e as Error).message}`)
      }
    }
    return out
  }
  const fetchAttachments = async (pageId: number): Promise<BsAttachment[]> => {
    const out: BsAttachment[] = []
    try {
      for (const a of await list<{ id: number; name: string }>(`attachments?filter[uploaded_to]=${pageId}`)) {
        const d = await get<{ id: number; name: string; external?: boolean; content?: string }>(`attachments/${a.id}`)
        if (d.external) out.push({ id: d.id, name: d.name, ...(d.content ? { link: d.content } : {}) })
        else out.push({ id: d.id, name: d.name, ...(d.content ? { data_base64: d.content } : {}) })
      }
    } catch (e) {
      // 404: eski BookStack sürümü ek uç noktasını sunmuyor; sessizce eksiz devam edilir.
      if (!/HTTP 404/.test((e as Error).message)) o.onWarn?.(`Sayfa ${pageId} ekleri alınamadı: ${(e as Error).message}`)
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
        const pg = await get<{ id: number; name: string; html?: string; markdown?: string; created_at?: string; updated_at?: string; tags?: Array<{ name: string; value?: string }> }>(`pages/${id}`)
        let comments: BsComment[] = []
        try {
          const cs = await list<{ id: number; html?: string; text?: string; created_at?: string; created_by?: { name?: string } | number }>(`comments?filter[commentable_id]=${id}&filter[commentable_type]=page`)
          comments = cs.map((c) => ({ id: c.id, author: typeof c.created_by === 'object' ? (c.created_by?.name ?? 'bilinmiyor') : 'bilinmiyor', ...(c.html !== undefined ? { html: c.html } : {}), ...(c.text !== undefined ? { text: c.text } : {}), ...(c.created_at ? { created_at: c.created_at } : {}) }))
        } catch (e) {
          o.onWarn?.(`Sayfa ${id} yorumları alınamadı: ${(e as Error).message}`)
        }
        const tags = (pg.tags ?? []).map((t) => ({ name: t.name, ...(t.value ? { value: t.value } : {}) }))
        const images = await fetchImages(pg.markdown || pg.html || '', pg.id)
        const attachments = await fetchAttachments(pg.id)
        pages.push({ id: pg.id, name: pg.name, ...(pg.markdown ? { markdown: pg.markdown } : {}), ...(pg.html ? { html: pg.html } : {}), ...(pg.created_at ? { created_at: pg.created_at } : {}), ...(pg.updated_at ? { updated_at: pg.updated_at } : {}), comments, ...(tags.length ? { tags } : {}), ...(images.length ? { images } : {}), ...(attachments.length ? { attachments } : {}) })
      }
      books.push({ id: b.id, name: b.name, pages })
    }
    shelves.push({ id: s.id, name: s.name, ...(s.description ? { description: s.description } : {}), books })
  }
  return { shelves }
}
