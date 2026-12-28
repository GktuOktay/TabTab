import { createHash } from 'node:crypto'
import { keyFor, type Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { bumpRowAsync, nextCounterAsync } from '../core/rowops.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
import type { AsyncTx } from '../core/tx.js'
import { sanitizeMarkdown } from '../content/sanitize.js'
import { auditDiff } from '../work/common.js'
import { classifyPage, parseMasa, reviewComments, type BsBook, type BsDump, type BsPage } from './bookstack.js'
import { decisionVerdict, deriveDecisionTitle, externalSignature, isGenericDecisionTitle, pageSourceDate, reviewedSpecNo, specNoOfName } from './classify.js'
import { addRedirect, attachReviewToSpec } from './link.js'

// `repair-import --source bookstack <dump.json> [--dry-run]` (ADR-0009): canlı veritabanındaki ilk aktarım hatalarını YERİNDE onarır;
// yeniden aktarım yapmaz. Yalnız `system:import-bookstack` tarafından oluşturulmuş ve o günden beri değişmemiş (satır sürümü 1,
// updated_at = created_at) kayıtlara dokunur; insan/ajan düzenlemesi görülen kayıt atlanır ve raporlanır. İdempotent: ikinci
// çalıştırmada "zaten onarılmış" sayılır, hiçbir şey yazılmaz. İmza ÜRETMEZ.

const IMPORT_ACTOR = 'system:import-bookstack'
const REPAIR_PRINCIPAL: Principal = { kind: 'system', job: 'import-repair' }
export const REPAIR_ACTOR = 'system:import-repair'
const SOURCE = 'bookstack'
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

export interface RepairCategory {
  /** Değişen (kuru çalıştırmada: değişecek) kayıt. */
  changed: number
  /** Zaten onarılmış ya da düzeltilecek bir şey yok. */
  already: number
  /** Aktarımdan sonra düzenlendiği için dokunulmayan. */
  skipped: number
}

export interface RepairReport {
  externalSigned: RepairCategory
  reviewsMoved: RepairCategory & { linked: number; unlinked: number }
  decisionsAccepted: RepairCategory & { keptProposed: number }
  decisionTitles: RepairCategory
  /** Dump'ta olup TabTab'ta karşılığı bulunmayan sayfalar. */
  missing: number
  changes: string[]
  warnings: string[]
}

const cat = (): RepairCategory => ({ changed: 0, already: 0, skipped: 0 })
export const newRepairReport = (): RepairReport => ({ externalSigned: cat(), reviewsMoved: { ...cat(), linked: 0, unlinked: 0 }, decisionsAccepted: { ...cat(), keptProposed: 0 }, decisionTitles: cat(), missing: 0, changes: [], warnings: [] })

interface SpecRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: string
  version: number
  created_at: string
  updated_at: string
  created_by: string
  current_version: number
  archived_at: string | null
  external_status: string | null
}
interface DecisionRow {
  id: string
  key: string
  title: string
  status: string
  version: number
  created_at: string
  updated_at: string
  created_by: string
  context: string
  decided_source: string | null
  original_title: string | null
}

const pristine = (r: { created_by: string; version: number; created_at: string; updated_at: string }): boolean => r.created_by === IMPORT_ACTOR && r.version === 1 && r.updated_at === r.created_at

export class RepairService {
  constructor(private readonly d: CoreDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get repo(): Async<CoreDeps['repo']> {
    return asAsync(this.d.repo)
  }

  private async mapOf(source: string, id: string | number): Promise<{ record_type: string; record_id: string } | undefined> {
    return await this.db.get('SELECT record_type, record_id FROM import_map WHERE source = ? AND source_id = ?', [`${SOURCE}:${source}`, String(id)]) as { record_type: string; record_id: string } | undefined
  }

  async repairBookStack(dump: BsDump, opts: { ceoName?: string } = {}): Promise<RepairReport> {
    const r = newRepairReport()
    for (const shelf of dump.shelves) {
      const proj = await this.mapOf('shelf', shelf.id)
      if (!proj) {
        r.warnings.push(`raf aktarılmamış, atlandı: ${shelf.name}`)
        continue
      }
      const code = (await this.db.get('SELECT code FROM project WHERE id = ?', [proj.record_id]) as { code: string } | undefined)?.code ?? shelf.name
      // Numara → spec kimliği (inceleme bağı): yalnız spec olarak kalan sayfalardan; anahtar çakışmasına dayanıklı.
      const specByNo = new Map<number, string>()
      for (const book of shelf.books)
        for (const page of book.pages) {
          if (classifyPage(book, page) !== 'spec') continue
          const no = specNoOfName(page.name)
          const m = await this.mapOf('page', page.id)
          if (no !== null && m?.record_type === 'spec') specByNo.set(no, m.record_id)
        }
      await this.d.uow.writeAsync({ principal: REPAIR_PRINCIPAL, requestId: null }, async (tx) => {
        for (const book of shelf.books) for (const page of book.pages) await this.repairPage(tx, code, proj.record_id, book, page, specByNo, opts, r)
      })
    }
    return r
  }

  private async repairPage(tx: AsyncTx, code: string, projectId: string, book: BsBook, page: BsPage, specByNo: Map<number, string>, opts: { ceoName?: string }, r: RepairReport): Promise<void> {
    const kind = classifyPage(book, page)
    if (kind !== 'spec' && kind !== 'report' && kind !== 'decision') return
    const m = await this.mapOf('page', page.id)
    if (!m) {
      if (kind === 'spec' || kind === 'decision') r.missing++
      return
    }
    if (kind === 'decision') return m.record_type === 'decision' ? await this.repairDecision(tx, code, m.record_id, page, r) : undefined
    if (kind === 'spec') return m.record_type === 'spec' ? await this.repairSpecFlag(tx, code, m.record_id, page, opts, r) : undefined
    // kind === 'report': inceleme sayfası; ilk aktarımda spec olarak gelmiş olabilir.
    if (m.record_type === 'spec') return await this.moveReview(tx, code, projectId, m.record_id, page, specByNo, r)
    if (m.record_type === 'report') r.reviewsMoved.already++
  }

  private async audit(tx: AsyncTx, action: string, recordType: string, recordId: string, summary: string, before: Record<string, unknown> | null, after: Record<string, unknown>): Promise<void> {
    await tx.audit({ via: 'cli', action, recordType, recordId, ...auditDiff(before, after), summary, payload: { via: 'import-repair', source: SOURCE } })
  }

  /* ----- 1. dışarıda imzalı spec: yalnız bilgi amaçlı işaret, imza yok ----- */

  private async repairSpecFlag(tx: AsyncTx, code: string, specId: string, page: BsPage, opts: { ceoName?: string }, r: RepairReport): Promise<void> {
    const row = await this.db.get('SELECT * FROM spec WHERE id = ?', [specId]) as SpecRow | undefined
    if (!row) return r.warnings.push(`${code}/${page.name}: spec kaydı yok`), undefined
    const ext = externalSignature(page, parseMasa(page.markdown ?? page.html ?? ''), opts.ceoName ? { ceoName: opts.ceoName } : {})
    if (!ext) return
    if (row.external_status) {
      r.externalSigned.already++
      return
    }
    if (!pristine(row)) {
      r.externalSigned.skipped++
      r.warnings.push(`${code}/${row.key}: aktarımdan sonra değişmiş, imza işareti yazılmadı`)
      return
    }
    const at = ext.at ?? row.created_at
    await bumpRowAsync(this.db, 'spec', row.id, { external_status: ext.status, external_source: SOURCE, external_at: at }, this.d.clock.nowIso(), row.version)
    await this.audit(tx, 'importRepairExternalSigned', 'spec', row.id, `${row.key}: BookStack'te ${ext.status === 'signed' ? 'imzalandı' : 'imzalanabilir'} işareti (imza değildir)`, { status: row.status, external_status: null }, { status: row.status, external_status: ext.status, external_at: at, evidence: ext.evidence })
    r.externalSigned.changed++
    r.changes.push(`spec ${row.key} "${row.title}": BookStack'te ${ext.status === 'signed' ? 'imzalandı' : 'imzalanabilir'} (${ext.evidence}, ${at.slice(0, 10)}); durum ${row.status} kalır`)
  }

  /* ----- 2. inceleme sayfası spec olarak gelmiş: rapora taşı ----- */

  private async moveReview(tx: AsyncTx, code: string, projectId: string, specId: string, page: BsPage, specByNo: Map<number, string>, r: RepairReport): Promise<void> {
    const db = this.db
    const row = await this.db.get('SELECT * FROM spec WHERE id = ?', [specId]) as SpecRow | undefined
    if (!row) return
    const c = r.reviewsMoved
    const redirected = await this.db.get("SELECT 1 FROM record_redirect WHERE from_type = 'spec' AND from_id = ?", [specId])
    if (redirected) {
      c.already++
      return
    }
    const why = await this.reviewBlocker(row)
    if (why) {
      c.skipped++
      r.warnings.push(`${code}/${row.key} "${page.name}": rapora taşınmadı (${why})`)
      return
    }
    const ver = await this.db.get('SELECT body FROM spec_version WHERE spec_id = ? AND n = 1', [specId]) as { body: string } | undefined
    const now = this.d.clock.nowIso()
    const rid = this.d.ids.next('rp')
    const n = await nextCounterAsync(db, projectId, 'report')
    const key = keyFor.report(code, n)
    const body = sanitizeMarkdown(`${ver?.body ?? ''}${reviewComments(page)}`).text.slice(0, 100_000)
    const title = page.name.slice(0, 200) || row.title
    await this.db.run(`INSERT INTO report (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, author_id, body, attachments, read_at)
       VALUES (?, ?, ?, ?, ?, 'read', 'internal', ?, ?, 1, NULL, ?, ?, ?, '[]', ?)`, [rid, key, projectId, row.phase_id, title, row.created_at, row.created_at, REPAIR_ACTOR, REPAIR_ACTOR, body, now])
    await this.db.run('INSERT INTO import_map (source, source_id, record_type, record_id, content_hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT (source, source_id) DO UPDATE SET record_type = excluded.record_type, record_id = excluded.record_id, content_hash = excluded.content_hash', [`${SOURCE}:page`, String(page.id), 'report', rid, sha256(`${page.name}\n${body}`)])
    // eski spec: arşivlenir (sürümleri değişmez), eski anahtar/kimlik yeni rapora yönlenir
    await bumpRowAsync(db, 'spec', specId, { archived_at: now }, now, row.version)
    await addRedirect(db, { from_type: 'spec', from_id: specId, from_key: row.key, to_type: 'report', to_id: rid, to_key: key }, REPAIR_ACTOR, now)
    await this.repo.insertComment({ id: this.d.ids.next('cm'), record_type: 'spec', record_id: specId, author: REPAIR_ACTOR, text: `İnceleme sayfası olduğu için rapora taşındı: ${key}. Bu kayıt arşivlendi.`, at: now, visibility: 'internal' })
    // konu spec'e bağ
    const no = reviewedSpecNo(page.name, body)
    const targetId = no !== null ? (specByNo.get(no) ?? ((await this.db.get('SELECT id FROM spec WHERE key = ? AND project_id = ? AND id <> ?', [keyFor.spec(no), projectId, specId]) as { id: string } | undefined)?.id ?? null)) : null
    let linked = ''
    if (targetId) {
      const t = await this.db.get('SELECT key FROM spec WHERE id = ?', [targetId]) as { key: string }
      await attachReviewToSpec(db, { reportId: rid, specId: targetId, specKey: t.key, linkId: this.d.ids.next('lk'), by: REPAIR_ACTOR, at: now })
      c.linked++
      linked = `, konu ${t.key}`
    } else {
      c.unlinked++
      r.warnings.push(`${code}/${key} "${page.name}": incelenen spec belirlenemedi; rapor bağsız`)
    }
    await this.audit(tx, 'importRepairMoveReview', 'report', rid, `${key}: ${row.key} spec olarak aktarılmış inceleme rapora taşındı`, null, { from: row.key, to: key, title, linkedSpec: targetId })
    await this.audit(tx, 'importRepairArchiveSpec', 'spec', specId, `${row.key}: rapora taşındı (${key}), arşivlendi`, { archived: false }, { archived: true, movedTo: key })
    c.changed++
    r.changes.push(`spec ${row.key} "${page.name}" → rapor ${key}${linked}; eski ${row.key} adresi yönlenir`)
  }

  /** Taşıma için "aktarımdan beri değişmedi" kanıtı: sürüm 1, imza/kapı/bulgu/onay/bağlı iş/insan yorumu yok. Sorun varsa gerekçe. */
  private async reviewBlocker(row: SpecRow): Promise<string | null> {
    if (!pristine(row)) return 'aktarımdan sonra değişmiş'
    if (row.current_version !== 1 || row.status !== 'draft') return 'sürüm/durum değişmiş'
    const one = async (sql: string, n = 1): Promise<number> => (await this.db.get(sql, [...Array<string>(n).fill(row.id)]) as { c: number }).c
    if (await one('SELECT COUNT(*) c FROM spec_version WHERE spec_id = ? AND author <> \'system:import-bookstack\'') > 0) return 'başka yazarlı sürüm var'
    if (await one('SELECT COUNT(*) c FROM signature WHERE spec_id = ?') > 0) return 'imza var'
    if (await one('SELECT COUNT(*) c FROM gate_result WHERE spec_id = ?') > 0) return 'kapı sonucu var'
    if (await one('SELECT COUNT(*) c FROM spec_finding WHERE spec_id = ?') > 0) return 'bulgu var'
    if (await one('SELECT COUNT(*) c FROM approval WHERE spec_id = ?') > 0) return 'onay kaydı var'
    if (await one("SELECT COUNT(*) c FROM record_link WHERE (from_type = 'spec' AND from_id = ?) OR (to_type = 'spec' AND to_id = ?)", 2) > 0) return 'bağlantı var'
    if (await one('SELECT COUNT(*) c FROM issue WHERE spec_ref = ?') > 0) return 'bağlı iş var'
    if (await one("SELECT COUNT(*) c FROM comment WHERE record_type = 'spec' AND record_id = ? AND lower(author) NOT LIKE lower('bookstack:%') AND author <> 'system:import-bookstack'") > 0) return 'insan/ajan yorumu var'
    if (await this.db.get('SELECT 1 FROM decision WHERE id = (SELECT decision_id FROM spec WHERE id = ?)', [row.id]) !== undefined) return 'karara bağlı'
    return null
  }

  /* ----- 3. karar: accepted + özgün başlık ----- */

  private async repairDecision(tx: AsyncTx, code: string, decisionId: string, page: BsPage, r: RepairReport): Promise<void> {
    const db = this.db
    const row = await this.db.get('SELECT * FROM decision WHERE id = ?', [decisionId]) as DecisionRow | undefined
    if (!row) return
    const meta = parseMasa(page.markdown ?? page.html ?? '')
    const verdict = decisionVerdict(page, meta, row.context)
    const wantAccept = verdict === 'accepted' && row.status === 'proposed' && !row.decided_source
    const titleNeeded = row.original_title === null && isGenericDecisionTitle(row.title)
    const derived = titleNeeded ? deriveDecisionTitle(row.title, row.context) : null
    if (!titleNeeded) r.decisionTitles.already++
    else if (!derived) r.warnings.push(`${code}/${row.key}: genel başlık ("${row.title}") gövdeden türetilemedi`)
    const fields: Record<string, string> = {}
    if (verdict === 'proposed') r.decisionsAccepted.keptProposed++
    if (verdict === 'other' && row.status === 'proposed') r.warnings.push(`${code}/${row.key} "${row.title}": BookStack'te reddedilmiş/geçersiz görünüyor; "önerildi" bırakıldı, elle inceleyin`)
    if (!wantAccept && !derived) {
      if (verdict === 'accepted') r.decisionsAccepted.already++
      return
    }
    if (!pristine(row)) {
      if (wantAccept) r.decisionsAccepted.skipped++
      if (derived) r.decisionTitles.skipped++
      r.warnings.push(`${code}/${row.key} "${row.title}": aktarımdan sonra değişmiş, onarılmadı`)
      return
    }
    const now = this.d.clock.nowIso()
    if (wantAccept) {
      fields.status = 'accepted'
      fields.decided_source = SOURCE
      fields.decided_at = pageSourceDate(page) ?? row.created_at
    }
    if (derived) {
      fields.title = derived
      fields.original_title = row.title
    }
    await bumpRowAsync(db, 'decision', row.id, fields, now, row.version)
    await this.audit(tx, 'importRepairDecision', 'decision', row.id, `${row.key}: ${[wantAccept ? 'accepted (BookStack kaynaklı)' : '', derived ? 'başlık türetildi' : ''].filter(Boolean).join(', ')}`, { status: row.status, title: row.title }, { status: fields.status ?? row.status, title: derived ?? row.title, decided_at: fields.decided_at ?? null, original_title: fields.original_title ?? null })
    if (wantAccept) r.decisionsAccepted.changed++
    if (derived) r.decisionTitles.changed++
    r.changes.push(`karar ${row.key}: ${wantAccept ? `proposed → accepted (${fields.decided_at!.slice(0, 10)})` : ''}${wantAccept && derived ? '; ' : ''}${derived ? `başlık "${row.title}" → "${derived}"` : ''}`)
  }
}
