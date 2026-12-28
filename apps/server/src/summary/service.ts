import type { Principal } from '@tabtab/domain'
import type { z } from 'zod'
import type { DecisionNeighborsQuery, QuestionNeighborsQuery } from '@tabtab/api-contract'
import { REF_KINDS } from '@tabtab/api-contract'
import type { CoreDeps } from '../core/deps.js'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import { notFound } from '../core/errors.js'
import { orderLen } from '../core/listfilter.js'
import { assertCursorShape, type NeighborIds } from '../core/paging.js'
import { Scope } from '../core/scope.js'
import { namedScopeAsync } from '../work/named-scope.js'
import { DSORT, QSORT } from '../questions/repo.js'
import { insertOrder } from '../db/dialect.js'

// WP-18 kalanları: özet uçları. Sayılar SQL COUNT/GROUP BY; görünürlük ve proje kapsamı her sorguda `Scope` ile uygulanır.

type W = { sql: string; params: string[] }
const cols = (a: string) => ({ project: `${a}.project_id`, visibility: `${a}.visibility` })
const GROUP_CASE = (a: string) =>
  `CASE ${a}.status WHEN 'backlog' THEN 'backlog' WHEN 'blocked' THEN 'unstarted' WHEN 'todo' THEN 'unstarted' WHEN 'doing' THEN 'started' WHEN 'review' THEN 'started' WHEN 'done' THEN 'completed' ELSE 'canceled' END`
const emptyGroups = () => ({ backlog: 0, unstarted: 0, started: 0, completed: 0, canceled: 0 })
type Groups = ReturnType<typeof emptyGroups>

export class SummaryService {
  constructor(private readonly d: CoreDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private async scopeOf(p: Principal, refs?: string[]): Promise<Scope> {
    return (await namedScopeAsync(asAsync(this.d.repo), p, refs)).scope
  }

  /** Kayıt kimliğiyle açılan kaydın kapsamı: proje arşivliyse (ve çağıran CEO ise) o projeye daraltılmış `show`; değilse varsayılan. */
  private async recordScope(p: Principal, projectId: string): Promise<Scope> {
    const base = Scope.of(p)
    const archived = await this.db.get('SELECT archived_at FROM project WHERE id = ?', [projectId]) as { archived_at: string | null } | undefined
    return archived?.archived_at != null ? base.withArchived().narrow([projectId]) : base
  }

  private async all<T>(sql: string, w: W, ...extra: Array<string | number>): Promise<T[]> {
    return await this.db.all(sql.replace('{w}', w.sql), [...extra, ...w.params]) as T[]
  }

  /* ---------- Projeler ---------- */

  projects(p: Principal, refs?: string[]) {
    return this.db.readTx(() => this.readProjects(p, refs))
  }

  private async readProjects(p: Principal, refs?: string[]) {
    const scope = await this.scopeOf(p, refs)
    const wp = scope.where({ project: 'p.id', visibility: 'p.visibility', code: 'p.code' }, { isProject: true })
    const wph = scope.where(cols('ph'))
    const items = new Map<string, { projectId: string; phase: unknown; openIssues: number; questions: number; signatures: number; approvals: number; riskCount: number; maxRisk: number }>()
    const rows = await this.db.all(
        `SELECT p.id, ph.id AS phid, ph.title, ph.status, ph.progress, ph."end" AS pend FROM project p
         LEFT JOIN phase ph ON ph.id = p.active_phase_id AND ph.archived_at IS NULL AND ${wph.sql}
         WHERE ${wp.sql}`
      , [...wph.params, ...wp.params]) as Array<{ id: string; phid: string | null; title: string; status: string; progress: number; pend: string }>
    for (const r of rows) {
      items.set(r.id, { projectId: r.id, phase: r.phid ? { id: r.phid, title: r.title, status: r.status, progress: r.progress, end: r.pend } : null, openIssues: 0, questions: 0, signatures: 0, approvals: 0, riskCount: 0, maxRisk: 0 })
    }
    const put = async (sql: string, a: string, fn: (it: NonNullable<ReturnType<typeof items.get>>, r: Record<string, number>) => void) => {
      for (const r of await this.all<{ pid: string } & Record<string, number>>(sql, scope.where(cols(a)))) {
        const it = items.get(r.pid)
        if (it) fn(it, r)
      }
    }
    await put("SELECT i.project_id AS pid, COUNT(*) AS c FROM issue i WHERE i.archived_at IS NULL AND i.status NOT IN ('done','canceled') AND {w} GROUP BY i.project_id", 'i', (it, r) => (it.openIssues = r.c!))
    await put("SELECT q.project_id AS pid, COUNT(*) AS c FROM question q WHERE q.status = 'open' AND q.archived_at IS NULL AND {w} GROUP BY q.project_id", 'q', (it, r) => (it.questions = r.c!))
    await put("SELECT s.project_id AS pid, COUNT(*) AS c FROM spec s WHERE s.status = 'awaiting_signature' AND s.archived_at IS NULL AND {w} GROUP BY s.project_id", 's', (it, r) => (it.signatures = r.c!))
    await put("SELECT a.project_id AS pid, COUNT(*) AS c FROM approval a WHERE a.status = 'pending' AND a.archived_at IS NULL AND {w} GROUP BY a.project_id", 'a', (it, r) => (it.approvals = r.c!))
    await put("SELECT k.project_id AS pid, COUNT(*) AS c, MAX(k.probability * k.impact) AS m FROM risk k WHERE k.status <> 'closed' AND k.archived_at IS NULL AND {w} GROUP BY k.project_id", 'k', (it, r) => {
      it.riskCount = r.c!
      it.maxRisk = r.m!
    })
    return { items: [...items.values()] }
  }

  /* ---------- Proje özeti ---------- */

  overview(p: Principal, ref: string) {
    return this.db.readTx(() => this.readOverview(p, ref))
  }

  private async readOverview(p: Principal, ref: string) {
    const today = this.d.clock.nowIso().slice(0, 10)
    const { scope, ids } = await namedScopeAsync(asAsync(this.d.repo), p, [ref])
    const id = ids?.[0]
    if (!id) throw notFound()
    const one = async <T>(sql: string, a: string, ...extra: Array<string | number>): Promise<T> => {
      const w = scope.where(cols(a))
      return await this.db.get(sql.replace('{w}', w.sql), [...extra, ...w.params]) as T
    }
    const count = async (table: string, a: string) => (await one<{ c: number }>(`SELECT COUNT(*) AS c FROM ${table} ${a} WHERE ${a}.archived_at IS NULL AND {w}`, a)).c
    const byPhase = async (sql: string, a: string, ...extra: Array<string | number>) => new Map((await this.all<{ ph: string } & Record<string, number>>(sql, scope.where(cols(a)), ...extra)).map((r) => [r.ph, r]))
    const wps = await byPhase('SELECT w.phase_id AS ph, COUNT(*) AS c FROM work_package w WHERE w.archived_at IS NULL AND w.phase_id IS NOT NULL AND {w} GROUP BY w.phase_id', 'w')
    const iss = await byPhase(
      `SELECT i.phase_id AS ph, COUNT(*) AS t, SUM(CASE WHEN i.status = 'done' THEN 1 ELSE 0 END) AS d, SUM(CASE WHEN i.status NOT IN ('done','canceled') AND i.due IS NOT NULL AND i.due < ? THEN 1 ELSE 0 END) AS o FROM issue i WHERE i.archived_at IS NULL AND i.phase_id IS NOT NULL AND {w} GROUP BY i.phase_id`,
      'i',
      today,
    )
    const wph = scope.where(cols('ph'))
    const phases = (await this.db.all(`SELECT ph.* FROM phase ph WHERE ph.archived_at IS NULL AND ${wph.sql} ORDER BY ph."start", ph.id`, [...wph.params]) as Array<Record<string, string | number>>).map((f) => ({
      id: f.id as string,
      key: f.key as string,
      title: f.title as string,
      status: f.status as 'planned' | 'active' | 'done',
      progress: f.progress as number,
      customerSummary: f.customer_summary as string,
      workPackages: wps.get(f.id as string)?.c ?? 0,
      issueTotal: iss.get(f.id as string)?.t ?? 0,
      issueDone: iss.get(f.id as string)?.d ?? 0,
      issueOverdue: iss.get(f.id as string)?.o ?? 0,
    }))
    const groups: Groups = emptyGroups()
    for (const r of await this.all<{ g: keyof Groups; c: number }>(`SELECT ${GROUP_CASE('i')} AS g, COUNT(*) AS c FROM issue i WHERE i.archived_at IS NULL AND {w} GROUP BY g`, scope.where(cols('i')))) groups[r.g] = r.c
    const st = await one<{ mine: number | null; blocked: number | null; overdue: number | null }>(
      `SELECT SUM(CASE WHEN i.status NOT IN ('done','canceled') AND i.assignee = 'ceo' THEN 1 ELSE 0 END) AS mine, SUM(CASE WHEN i.status = 'blocked' THEN 1 ELSE 0 END) AS blocked, SUM(CASE WHEN i.status NOT IN ('done','canceled') AND i.due IS NOT NULL AND i.due < ? THEN 1 ELSE 0 END) AS overdue FROM issue i WHERE i.archived_at IS NULL AND {w}`,
      'i',
      today,
    )
    const cy = await one<{ id: string; title: string; end: string } | undefined>("SELECT c.id, c.title, c.\"end\" AS end FROM cycle c WHERE c.status = 'active' AND c.archived_at IS NULL AND {w} ORDER BY c.start, c.id LIMIT 1", 'c')
    const cycle = cy ? { id: cy.id, name: cy.title, end: cy.end, ...(await this.cycleCounts(scope, cy.id)) } : null
    return {
      projectId: id,
      phases,
      chain: { goals: await count('goal', 'g'), requirements: await count('requirement', 'r'), questions: await count('question', 'q'), decisions: await count('decision', 'd'), specs: await count('spec', 's'), issues: await count('issue', 'i'), deliveries: await count('delivery', 'l') },
      issues: { groups, mine: st.mine ?? 0, blocked: st.blocked ?? 0, overdue: st.overdue ?? 0 },
      cycle,
    }
  }

  private async cycleCounts(scope: Scope, cycleId: string): Promise<{ done: number; total: number }> {
    const w = scope.where(cols('i'))
    const r = await this.db.get(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN i.status = 'done' THEN 1 ELSE 0 END), 0) AS done FROM issue i WHERE i.cycle_id = ? AND i.archived_at IS NULL AND ${w.sql}`, [cycleId, ...w.params]) as { total: number; done: number }
    return { done: r.done, total: r.total }
  }

  /* ---------- Döngüler / Modüller / Plan ---------- */

  private async windowCounts(scope: Scope, kind: 'cycle' | 'module'): Promise<Map<string, { id: string; total: number; live: number; done: number; groups: Groups }>> {
    const w = scope.where(cols('i'))
    const sql =
      kind === 'cycle'
        ? `SELECT i.cycle_id AS wid, ${GROUP_CASE('i')} AS g, CASE WHEN i.status = 'done' THEN 1 ELSE 0 END AS dn, COUNT(*) AS c FROM issue i WHERE i.cycle_id IS NOT NULL AND i.archived_at IS NULL AND ${w.sql} GROUP BY i.cycle_id, g, dn`
        : `SELECT im.module_id AS wid, ${GROUP_CASE('i')} AS g, CASE WHEN i.status = 'done' THEN 1 ELSE 0 END AS dn, COUNT(*) AS c FROM issue_module im JOIN issue i ON i.id = im.issue_id WHERE i.archived_at IS NULL AND ${w.sql} GROUP BY im.module_id, g, dn`
    const out = new Map<string, { id: string; total: number; live: number; done: number; groups: Groups }>()
    for (const r of await this.db.all(sql, [...w.params]) as Array<{ wid: string; g: keyof Groups; dn: number; c: number }>) {
      const e = out.get(r.wid) ?? { id: r.wid, total: 0, live: 0, done: 0, groups: emptyGroups() }
      e.total += r.c
      e.groups[r.g] += r.c
      if (r.g !== 'canceled') e.live += r.c
      if (r.dn) e.done += r.c
      out.set(r.wid, e)
    }
    return out
  }

  windows(p: Principal, kind: 'cycle' | 'module', refs?: string[]) {
    return this.db.readTx(() => this.readWindows(p, kind, refs))
  }

  private async readWindows(p: Principal, kind: 'cycle' | 'module', refs?: string[]) {
    const scope = await this.scopeOf(p, refs)
    return { items: [...(await this.windowCounts(scope, kind)).values()].map(({ id, total, done, groups }) => ({ id, total, done, groups })) }
  }

  plan(p: Principal, refs?: string[]) {
    return this.db.readTx(() => this.readPlan(p, refs))
  }

  private async readPlan(p: Principal, refs?: string[]) {
    const scope = await this.scopeOf(p, refs)
    const mods = await this.windowCounts(scope, 'module')
    const cys = await this.windowCounts(scope, 'cycle')
    const wm = scope.where(cols('m'))
    const wph = scope.where(cols('ph'))
    const modules = await this.db.all(`SELECT m.id, m.project_id AS pid, m.title, m.start, m."end" AS e, m.status, ph.progress AS pp FROM module m LEFT JOIN phase ph ON ph.id = m.phase_id AND ${wph.sql} WHERE m.archived_at IS NULL AND ${wm.sql} ORDER BY m.start, m.id`, [...wph.params, ...wm.params]) as Array<{ id: string; pid: string; title: string; start: string; e: string; status: string; pp: number | null }>
    const wc = scope.where(cols('c'))
    const cycles = await this.db.all(`SELECT c.id, c.project_id AS pid, c.title, c.start, c."end" AS e, c.status FROM cycle c WHERE c.archived_at IS NULL AND ${wc.sql} ORDER BY c.start, c.id`, [...wc.params]) as Array<{ id: string; pid: string; title: string; start: string; e: string; status: string }>
    const n = (m: Map<string, { total: number; live: number; done: number }>, id: string) => m.get(id) ?? { total: 0, live: 0, done: 0 }
    return {
      rows: [
        ...modules.map((m) => ({ id: m.id, kind: 'faz' as const, projectId: m.pid, name: m.title, start: m.start, end: m.e, status: m.status, ...pick(n(mods, m.id)), phaseProgress: m.pp ?? 0 })),
        ...cycles.map((c) => ({ id: c.id, kind: 'cycle' as const, projectId: c.pid, name: c.title, start: c.start, end: c.e, status: c.status, ...pick(n(cys, c.id)), phaseProgress: null })),
      ],
    }
  }

  /* ---------- komşular ---------- */

  private async brief(table: 'question' | 'decision', ids: NeighborIds) {
    const rows = new Map((await asAsync(this.d.questions).briefs(table, [ids.prevId, ids.nextId].filter((x): x is string => x !== null))).map((r) => [r.id, r]))
    const ref = (id: string | null) => (id ? (rows.get(id) ?? null) : null)
    return { index: ids.index, total: ids.total, prev: ref(ids.prevId), next: ref(ids.nextId) }
  }

  questionNeighbors(p: Principal, ref: string, q: z.infer<typeof QuestionNeighborsQuery>) {
    return this.db.readTx(() => this.readQuestionNeighbors(p, ref, q))
  }

  private async readQuestionNeighbors(p: Principal, ref: string, q: z.infer<typeof QuestionNeighborsQuery>) {
    assertCursorShape(undefined)
    // Kayıt kimliğiyle açma (REQ-4): CEO arşivli projenin kaydını açabilir; komşular aynı projede kalır.
    const open = Scope.of(p).withArchived()
    const row = await asAsync(this.d.questions).questionByRef(open, ref)
    if (!row) throw notFound()
    const scope = await this.recordScope(p, row.project_id)
    const sort = q.sort
    void orderLen(sort, QSORT)
    // Sorgu kapsamı kaydın kendi kapsamıdır (`recordScope`); `project` süzgeci yalnız kimliklere çözülür.
    const projects = (await namedScopeAsync(asAsync(this.d.repo), p, q.project)).ids
    return this.brief('question', await asAsync(this.d.questions).questionNeighbors(scope, { projects, status: q['f.status'], phase: q['f.phase'], asker: q['f.asker'], round: q['f.round'], q: q['f.q'], from: q.from, to: q.to, sort }, row.id))
  }

  decisionNeighbors(p: Principal, ref: string, q: z.infer<typeof DecisionNeighborsQuery>) {
    return this.db.readTx(() => this.readDecisionNeighbors(p, ref, q))
  }

  private async readDecisionNeighbors(p: Principal, ref: string, q: z.infer<typeof DecisionNeighborsQuery>) {
    const row = await asAsync(this.d.questions).decisionByRef(Scope.of(p).withArchived(), ref)
    if (!row) throw notFound()
    const scope = await this.recordScope(p, row.project_id)
    void orderLen(q.sort, DSORT)
    // Sorgu kapsamı kaydın kendi kapsamıdır (`recordScope`); `project` süzgeci yalnız kimliklere çözülür.
    const projects = (await namedScopeAsync(asAsync(this.d.repo), p, q.project)).ids
    return this.brief('decision', await asAsync(this.d.questions).decisionNeighbors(scope, { projects, status: q['f.status'], q: q['f.q'], from: q.from, to: q.to, sort: q.sort }, row.id))
  }

  /* ---------- bağ çözümü ---------- */

  refs(p: Principal, ids: string[]) {
    return this.db.readTx(() => this.readRefs(p, ids))
  }

  private async readRefs(p: Principal, ids: string[]) {
    const scope = Scope.of(p).withArchived() // CEO: arşivli projedeki kayda bağ anahtar+başlıkla döner (`archived:true`); ajan/müşteri: hiç dönmez
    const tables: Array<[(typeof REF_KINDS)[number], string]> = [
      ['question', 'question'],
      ['decision', 'decision'],
      ['spec', 'spec'],
      ['doc', 'document'],
      ['issue', 'issue'],
      ['requirement', 'requirement'],
      ['goal', 'goal'],
      ['delivery', 'delivery'],
      ['risk', 'risk'],
      ['report', 'report'],
    ]
    const found = new Map<string, { id: string; key: string; title: string; kind: (typeof REF_KINDS)[number]; projectId: string; visibility: string; archived: boolean }>()
    const ph = ids.map(() => '?').join(',')
    for (const [kind, table] of tables) {
      const w = scope.where(cols('t'))
      const rows = await this.db.all(`SELECT t.id, t.key, t.title, t.project_id AS pid, t.visibility AS vis, CASE WHEN t.project_id IN (SELECT id FROM project WHERE archived_at IS NOT NULL) THEN 1 ELSE 0 END AS arch FROM ${table} t WHERE (t.id IN (${ph}) OR t.key IN (${ph})) AND ${w.sql}`, [...ids, ...ids, ...w.params]) as Array<{ id: string; key: string; title: string; pid: string; vis: string; arch: number }>
      for (const r of rows) for (const input of [r.id, r.key]) if (ids.includes(input) && !found.has(input)) found.set(input, { id: r.id, key: r.key, title: r.title, kind, projectId: r.pid, visibility: r.vis, archived: r.arch === 1 })
    }
    return { items: ids.flatMap((i) => (found.has(i) ? [found.get(i)!] : [])).map(({ archived, ...x }) => (archived ? { ...x, archived: true } : x)) }
  }

  /* ---------- teslim ayrıntısı ---------- */

  deliveryContext(p: Principal, ref: string) {
    return this.db.readTx(() => this.readDeliveryContext(p, ref))
  }

  private async readDeliveryContext(p: Principal, ref: string) {
    const open = Scope.of(p).withArchived()
    const w = open.where(cols('d'))
    const d = await this.db.get(`SELECT d.id, d.project_id AS pid, d.phase_id AS ph FROM delivery d WHERE (d.id = ? OR d.key = ?) AND ${w.sql}`, [ref, ref, ...w.params]) as { id: string; pid: string; ph: string | null } | undefined
    if (!d) throw notFound()
    const scope = await this.recordScope(p, d.pid)
    const wi = scope.where(cols('i'))
    const linked = await this.db.all(`SELECT i.id, i.key, i.title FROM delivery_issue di JOIN issue i ON i.id = di.issue_id WHERE di.delivery_id = ? AND i.archived_at IS NULL AND ${wi.sql} ORDER BY ${insertOrder('di')}`, [d.id, ...wi.params]) as Array<{ id: string; key: string; title: string }>
    const issues =
      linked.length || !d.ph
        ? linked
        : (await this.db.all(`SELECT i.id, i.key, i.title FROM issue i WHERE i.project_id = ? AND i.phase_id = ? AND i.status = 'done' AND i.archived_at IS NULL AND ${wi.sql} ORDER BY i.sequence LIMIT 50`, [d.pid, d.ph, ...wi.params]) as Array<{ id: string; key: string; title: string }>)
    const wr = scope.where(cols('r'))
    const requirements = (await this.db.all(`SELECT r.title FROM requirement r WHERE r.delivery_id = ? AND ${wr.sql} ORDER BY r.created_at`, [d.id, ...wr.params]) as Array<{ title: string }>).map((r) => r.title)
    let evidence: string[] = []
    if (!scope.customer) {
      const wp = scope.where(cols('r'))
      evidence = (await this.db.all(`SELECT r.attachments FROM report r WHERE r.project_id = ? AND r.phase_id IS NOT DISTINCT FROM ? AND ${wp.sql} ORDER BY r.created_at`, [d.pid, d.ph, ...wp.params]) as Array<{ attachments: string }>).flatMap((r) => JSON.parse(r.attachments) as string[])
    }
    return { issues, requirements, evidence }
  }
}

const pick = (c: { total: number; live: number; done: number }) => ({ total: c.total, live: c.live, done: c.done })
