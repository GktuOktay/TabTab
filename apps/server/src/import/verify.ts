import { type AsyncDb } from '../db/async.js'
import { WorkRepo } from '../work/repo.js'
import { classifyPage, type BsDump } from './bookstack.js'
import { mapState, type PlDump } from './plane.js'

// Aktarım doğrulaması (spec-0006 §5): dump ile TabTab'ı sayı ve kimlik düzeyinde karşılaştırır. Salt okunur.
// Aktarımdan hemen sonra (paralel kullanımdan önce) çalıştırılır; TabTab'ta sonradan yapılan düzeltmeler fark olarak görünebilir.

export interface VerifyCheck {
  name: string
  expected: number
  actual: number
  ok: boolean
}
export interface VerifyResult {
  ok: boolean
  checks: VerifyCheck[]
  /** Kimlik düzeyinde eksik/uyumsuz kayıtlar (en çok 200). */
  mismatches: string[]
  info: string[]
}

class Acc {
  checks: VerifyCheck[] = []
  mismatches: string[] = []
  info: string[] = []
  check(name: string, expected: number, actual: number): void {
    this.checks.push({ name, expected, actual, ok: expected === actual })
  }
  miss(msg: string): void {
    if (this.mismatches.length < 200) this.mismatches.push(msg)
  }
  done(): VerifyResult {
    return { ok: this.checks.every((c) => c.ok) && this.mismatches.length === 0, checks: this.checks, mismatches: this.mismatches, info: this.info }
  }
}

interface MapRow {
  record_type: string
  record_id: string
  content_hash: string
}
const mapOf = async (db: AsyncDb, source: string, id: string | number): Promise<MapRow | undefined> => await db.get('SELECT record_type, record_id, content_hash FROM import_map WHERE source = ? AND source_id = ?', [source, String(id)]) as MapRow | undefined
const exists = async (db: AsyncDb, table: string, id: string): Promise<boolean> => await db.get(`SELECT 1 FROM ${table} WHERE id = ?`, [id]) !== undefined

export function verifyBookStack(raw: AsyncDb, dump: BsDump): Promise<VerifyResult> {
  const db = raw
  return db.readTx(() => bookStack(db, dump))
}

async function bookStack(db: AsyncDb, dump: BsDump): Promise<VerifyResult> {
  const a = new Acc()
  const want = { question: 0, expectation: 0, spec: 0, decision: 0, requirement: 0, report: 0, document: 0 }
  const have = { question: 0, expectation: 0, spec: 0, decision: 0, requirement: 0, report: 0, document: 0 }
  let openWant = 0
  let openHave = 0
  let wantComments = 0
  let haveComments = 0
  let shelves = 0
  for (const shelf of dump.shelves) {
    if (await mapOf(db, 'bookstack:shelf', shelf.id)) shelves++
    else a.miss(`raf aktarılmamış: ${shelf.name}`)
    for (const book of shelf.books) {
      for (const page of book.pages) {
        const kind = classifyPage(book, page)
        if (kind === 'index') continue
        want[kind]++
        const m = await mapOf(db, 'bookstack:page', page.id)
        // belge `document.source_path` ile izlenir (import_map yok)
        if (kind === 'document') {
          const row = await db.get('SELECT id FROM document WHERE source_path = ?', [`bookstack:page:${page.id}`]) as { id: string } | undefined
          if (row) {
            have.document++
            haveComments += (await db.get('SELECT COUNT(*) AS c FROM document_comment WHERE document_id = ? AND import_ref IS NOT NULL', [row.id]) as { c: number }).c
          } else a.miss(`belge yok: ${book.name}/${page.name}`)
          wantComments += (page.comments ?? []).filter((c) => (c.text ?? c.html ?? '').trim() !== '').length
          continue
        }
        const table = kind
        if (!m || m.record_type !== kind || !await exists(db, table, m.record_id)) {
          a.miss(`${kind} yok: ${book.name}/${page.name}`)
          continue
        }
        have[kind]++
        if (kind === 'requirement' || kind === 'report') continue // yorumlar bu kayıtlara aktarılmaz
        for (const c of page.comments ?? []) {
          if ((c.text ?? c.html ?? '').trim() === '') continue
          wantComments++
          if (await mapOf(db, 'bookstack:comment', c.id)) haveComments++
        }
        if (kind === 'question') {
          const answeredInBs = /cevaplananlar/i.test(book.name.normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i'))
          const q = await db.get('SELECT status FROM question WHERE id = ?', [m.record_id]) as { status: string }
          if (!answeredInBs) openWant++
          if (q.status === 'open') openHave++
          if (answeredInBs && q.status === 'open') a.miss(`soru BookStack'te cevaplı, TabTab'ta açık: ${page.name}`)
        }
        if (kind === 'expectation') {
          const e = await db.get('SELECT status FROM expectation WHERE id = ?', [m.record_id]) as { status: string }
          if (e.status === 'open') openHave++
        }
      }
    }
  }
  a.check('raf', dump.shelves.length, shelves)
  for (const k of ['question', 'expectation', 'spec', 'decision', 'requirement', 'report', 'document'] as const) a.check(k, want[k], have[k])
  a.check('yorum', wantComments, haveComments)
  a.info.push(`BookStack'te açık soru: ${openWant}; TabTab'ta açık soru+beklenen (bu dump): ${openHave} (kullanım sonrası fark olağandır)`)
  return a.done()
}

export function verifyPlane(raw: AsyncDb, dump: PlDump): Promise<VerifyResult> {
  const db = raw
  return db.readTx(() => plane(db, dump))
}

async function plane(db: AsyncDb, dump: PlDump): Promise<VerifyResult> {
  const a = new Acc()
  let wantIssues = 0
  let haveIssues = 0
  let wantComments = 0
  let haveComments = 0
  let wantCycles = 0
  let haveCycles = 0
  let wantModules = 0
  let haveModules = 0
  let wantMembership = 0
  let haveMembership = 0
  let wantRelations = 0
  let haveRelations = 0
  const statusWant: Record<string, number> = {}
  const statusHave: Record<string, number> = {}
  for (const p of dump.projects) {
    const pm = await mapOf(db, 'plane:project', p.id)
    const project = pm ? (await db.get('SELECT id, code FROM project WHERE id = ?', [pm.record_id]) as { id: string; code: string } | undefined) : undefined
    if (!project) {
      a.miss(`proje aktarılmamış: ${p.identifier}`)
      wantIssues += (p.issues ?? []).length
      continue
    }
    const stateGroup = new Map((p.states ?? []).map((s) => [s.id, mapState(s.group, s.name)]))
    const cycleOf = new Map<string, string>()
    for (const c of p.cycles ?? []) {
      wantCycles++
      const m = await mapOf(db, 'plane:cycle', c.id)
      if (m && await exists(db, 'cycle', m.record_id)) haveCycles++
      else a.miss(`cycle yok: ${p.identifier}/${c.name}`)
      for (const i of c.issue_ids ?? []) cycleOf.set(i, c.id)
    }
    const moduleMembers = new Map<string, string[]>()
    for (const m of p.modules ?? []) {
      wantModules++
      const mm = await mapOf(db, 'plane:module', m.id)
      if (mm && await exists(db, 'module', mm.record_id)) haveModules++
      else a.miss(`modül yok: ${p.identifier}/${m.name}`)
      for (const i of m.issue_ids ?? []) moduleMembers.set(i, [...(moduleMembers.get(i) ?? []), m.id])
    }
    const tabId = new Map<string, string>()
    for (const it of p.issues ?? []) {
      wantIssues++
      const m = await mapOf(db, 'plane:issue', it.id)
      const row = m ? (await db.get('SELECT id, key, status, cycle_id FROM issue WHERE id = ?', [m.record_id]) as { id: string; key: string; status: string; cycle_id: string | null } | undefined) : undefined
      if (!row) {
        a.miss(`iş yok: ${project.code}-${it.sequence_id}`)
        continue
      }
      haveIssues++
      tabId.set(it.id, row.id)
      if (row.key !== `${project.code}-${it.sequence_id}`) a.miss(`anahtar farklı: ${row.key} (Plane sıra ${it.sequence_id})`)
      const ws = (it.state ? stateGroup.get(it.state) : undefined) ?? 'backlog'
      statusWant[ws] = (statusWant[ws] ?? 0) + 1
      statusHave[row.status] = (statusHave[row.status] ?? 0) + 1
      for (const c of it.comments ?? []) {
        if ((c.comment_html ?? c.comment_stripped ?? '').trim() === '') continue
        wantComments++
        if (await mapOf(db, 'plane:comment', c.id)) haveComments++
      }
      const cy = cycleOf.get(it.id) ?? it.cycle ?? null
      if (cy) {
        wantMembership++
        const cm = await mapOf(db, 'plane:cycle', cy)
        if (cm && row.cycle_id === cm.record_id) haveMembership++
        else a.miss(`cycle üyeliği farklı: ${row.key}`)
      }
      for (const mid of new Set([...(it.modules ?? []), ...(moduleMembers.get(it.id) ?? [])])) {
        wantMembership++
        const mm = await mapOf(db, 'plane:module', mid)
        if (mm && await db.get('SELECT 1 FROM issue_module WHERE issue_id = ? AND module_id = ?', [row.id, mm.record_id])) haveMembership++
        else a.miss(`modül üyeliği farklı: ${row.key}`)
      }
    }
    for (const it of p.issues ?? []) {
      const from = tabId.get(it.id)
      if (!from) continue
      const rel = it.relations
      const all: Array<[string, Array<string | { id: string }>]> = [
        ['blocks', rel?.blocking ?? []],
        ['blocked_by', rel?.blocked_by ?? []],
        ['relates', rel?.relates_to ?? []],
        ['duplicate', rel?.duplicate ?? []],
      ]
      for (const [type, targets] of all) {
        for (const t of targets) {
          const to = tabId.get(typeof t === 'string' ? t : t.id)
          if (!to) continue
          const written = await db.get('SELECT 1 FROM issue_relation WHERE from_id = ? AND to_id = ? AND type = ?', [from, to, type])
          // spec-0043 REQ-9: döngü kapatacağı için yazılmayan bağımlılık eksik değildir.
          if (!written && (type === 'blocks' || type === 'blocked_by') && (await new WorkRepo(db).dependsOn(...(type === 'blocked_by' ? [to, from] : [from, to]) as [string, string]))) continue
          wantRelations++
          if (written) haveRelations++
          else a.miss(`ilişki yok: ${it.id} ${type} ${typeof t === 'string' ? t : t.id}`)
        }
      }
    }
  }
  a.check('proje', dump.projects.length, (await Promise.all(dump.projects.map((p) => mapOf(db, 'plane:project', p.id)))).filter(Boolean).length)
  a.check('iş', wantIssues, haveIssues)
  a.check('yorum', wantComments, haveComments)
  a.check("cycle", wantCycles, haveCycles)
  a.check('modül', wantModules, haveModules)
  a.check('cycle/modül üyeliği', wantMembership, haveMembership)
  a.check('ilişki', wantRelations, haveRelations)
  for (const s of new Set([...Object.keys(statusWant), ...Object.keys(statusHave)])) a.check(`durum:${s}`, statusWant[s] ?? 0, statusHave[s] ?? 0)
  return a.done()
}
