import { isValidCron, nextRun, type Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import { notFound, validation } from '../core/errors.js'
import { AppError } from '../http/problem.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { Scope, assertProjectRowWritable } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import type { MiscService } from '../misc/service.js'
import type { IssueService } from '../work/issues.js'
import { auditDiff, guardProjectWriteAsync } from '../work/common.js'

// Zamanlanmış ajan işleri (spec-0002 K-47). CEO tanımlar; zamanı gelince `system` principal'ı ajan için beklenen (B-n) ya da
// iş açar. Çalışma önce "talep edilir" (next_run_at ilerler, tek işlemde, denetimli) sonra kayıt üretilir: süreç arada ölürse
// yinelenen kayıt yerine atlanan bir çalışma olur.

export type ScheduleKind = 'expectation' | 'issue'

export interface ScheduleRow {
  id: string
  agent_id: string
  project_id: string
  title: string
  body: string
  cron: string
  kind: ScheduleKind
  enabled: number
  next_run_at: string | null
  last_run_at: string | null
  last_result: string | null
  created_at: string
  updated_at: string
  version: number
}

export const mapSchedule = (r: ScheduleRow) => ({
  id: r.id,
  agentId: r.agent_id,
  projectId: r.project_id,
  title: r.title,
  body: r.body,
  cron: r.cron,
  kind: r.kind,
  enabled: r.enabled === 1,
  nextRunAt: r.next_run_at,
  lastRunAt: r.last_run_at,
  lastResult: r.last_result,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  rowVersion: r.version,
})

export interface ScheduleInput {
  agentId: string
  projectId: string
  title: string
  body?: string | undefined
  cron: string
  kind: ScheduleKind
}

const SYSTEM: Principal = { kind: 'system', job: 'schedule' }

export class ScheduleService {
  constructor(
    private readonly d: CoreDeps,
    private readonly refs: { misc: MiscService; issues: IssueService },
  ) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private running: Promise<{ fired: number; skipped: number }> | null = null

  private async row(id: string): Promise<ScheduleRow | null> {
    return (await this.db.get('SELECT * FROM agent_schedule WHERE id = ?', [id]) as ScheduleRow | undefined) ?? null
  }

  /** CEO tümünü, ajan yalnız kendi programlarını (token projeleriyle sınırlı) görür; müşteri görünümü hiçbirini. */
  async list(p: Principal, scope: Scope = Scope.of(p)): Promise<Array<ReturnType<typeof mapSchedule>>> {
    if (p.kind === 'ceo' && p.customerView) throw notFound()
    if (p.kind === 'system') throw notFound()
    const rows = await this.db.all('SELECT * FROM agent_schedule ORDER BY created_at, id') as ScheduleRow[]
    // Liste arşivli projenin programlarını gizler (REQ-3); CEO için de (yalnız kimlikle tek kayıt açılır).
    const visible: ScheduleRow[] = []
    for (const r of rows) if ((await this.projectVisible(scope, r.project_id)) && (p.kind === 'ceo' || r.agent_id === (p as Extract<Principal, { kind: 'agent' }>).agentId)) visible.push(r)
    return visible.map(mapSchedule)
  }

  /** Kimlikle tek program: arşivli projeninki yalnız CEO'ya açılır (REQ-4). */
  async get(p: Principal, id: string): Promise<{ row: ScheduleRow; body: ReturnType<typeof mapSchedule> }> {
    const r = await this.row(id)
    if (!r || !(await this.list(p, Scope.of(p).withArchived())).some((x) => x.id === id)) throw notFound()
    return { row: r, body: mapSchedule(r) }
  }

  private async projectVisible(scope: Scope, projectId: string): Promise<boolean> {
    const p = await this.db.get('SELECT id, code, visibility, archived_at FROM project WHERE id = ?', [projectId]) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    return p !== undefined && scope.canSeeProject(p)
  }

  /** Kimlikle yazma: kapsam dışı ajan 404; arşivli projede 409 `project_archived` (`uow.write` içinde). */
  private async writable(ctx: WriteCtx, id: string): Promise<ScheduleRow> {
    const cur = await this.row(id)
    if (!cur || !(await this.projectVisible(Scope.of(ctx.principal).forWriteGuard(), cur.project_id))) throw notFound()
    await guardProjectWriteAsync(asAsync(this.d.repo), cur)
    return cur
  }

  async create(ctx: WriteCtx, input: ScheduleInput): Promise<Written<{ row: ScheduleRow; body: ReturnType<typeof mapSchedule> }>> {
    const { db } = this
    const { ids, clock } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      // Proje önce çözülür: arşivli proje 409 (CEO ve kapsamdaki ajan), kapsam dışı/yok doğrulama hatası olarak kalır.
      const project = await asAsync(this.d.repo).projectByRef(Scope.of(ctx.principal).forWriteGuard(), input.projectId)
      if (project) assertProjectRowWritable(project)
      const errs = []
      if (!isValidCron(input.cron)) errs.push({ path: 'cron', code: 'invalid_cron' })
      const agent = await db.get('SELECT id FROM agent WHERE id = ?', [input.agentId])
      if (!agent) errs.push({ path: 'agentId', code: 'not_found' })
      if (!project) errs.push({ path: 'projectId', code: 'not_found' })
      if (errs.length) throw validation(...errs)
      const now = clock.nowIso()
      const next = nextRun(input.cron, new Date(now))
      const id = ids.next('sc')
      await db.run('INSERT INTO agent_schedule (id, agent_id, project_id, title, body, cron, kind, enabled, next_run_at, last_run_at, last_result, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, NULL, ?, ?, 1)', [id, input.agentId, project!.id, input.title, input.body ?? '', input.cron.trim().replace(/\s+/g, ' '), input.kind, next?.toISOString() ?? null, now, now])
      const row = (await this.row(id))!
      await tx.audit({ action: 'createSchedule', recordType: 'schedule', recordId: id, ...auditDiff(null, { agentId: row.agent_id, projectId: row.project_id, cron: row.cron, kind: row.kind }), summary: `Zamanlanmış iş: ${row.agent_id} · ${row.cron}` })
      return { row, body: mapSchedule(row) }
    })
  }

  async update(ctx: WriteCtx, id: string, patch: { title?: string | undefined; body?: string | undefined; cron?: string | undefined; enabled?: boolean | undefined }, match: IfMatch): Promise<Written<{ row: ScheduleRow; body: ReturnType<typeof mapSchedule> }>> {
    const { db } = this
    const { clock } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.writable(ctx, id)
      assertMatch(match, cur)
      if (patch.cron !== undefined && !isValidCron(patch.cron)) throw validation({ path: 'cron', code: 'invalid_cron' })
      const now = clock.nowIso()
      const cron = patch.cron !== undefined ? patch.cron.trim().replace(/\s+/g, ' ') : cur.cron
      const enabled = patch.enabled ?? cur.enabled === 1
      // Program ya da etkinlik değişince bir sonraki çalışma yeniden hesaplanır.
      const reschedule = patch.cron !== undefined || (patch.enabled === true && cur.enabled === 0)
      const next = reschedule ? (enabled ? (nextRun(cron, new Date(now))?.toISOString() ?? null) : null) : enabled ? cur.next_run_at : null
      const written = await db.run('UPDATE agent_schedule SET title = ?, body = ?, cron = ?, enabled = ?, next_run_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?', [patch.title ?? cur.title, patch.body ?? cur.body, cron, enabled ? 1 : 0, next, now, id, cur.version])
      if (written.changes === 0) throw new AppError(409, 'version_conflict', 'Version conflict', 'The record was changed by another write; reload and retry.')
      const row = (await this.row(id))!
      await tx.audit({ action: 'updateSchedule', recordType: 'schedule', recordId: id, ...auditDiff({ cron: cur.cron, enabled: cur.enabled === 1, title: cur.title }, { cron: row.cron, enabled: row.enabled === 1, title: row.title }), summary: `Zamanlanmış iş güncellendi: ${row.agent_id}` })
      return { row, body: mapSchedule(row) }
    })
  }

  remove(ctx: WriteCtx, id: string, match: IfMatch): Promise<Written<null>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.writable(ctx, id)
      assertMatch(match, cur)
      await this.db.run('DELETE FROM agent_schedule WHERE id = ?', [id])
      await tx.audit({ action: 'deleteSchedule', recordType: 'schedule', recordId: id, ...auditDiff({ agentId: cur.agent_id, cron: cur.cron }, null), summary: `Zamanlanmış iş silindi: ${cur.agent_id}` })
      return null
    })
  }

  /**
   * Zamanı gelen programları çalıştırır (30 sn'de bir). Kaçırılan çalışmalar tek çalıştırmayla kapanır: `next_run_at`
   * şimdiden sonraki ilk zamana ilerler. Dönüş: çalışan sayısı.
   */
  async tick(): Promise<{ fired: number; skipped: number }> {
    // Süren tur bitmeden yenisi başlamaz; ikinci çağrı süreni bekler.
    if (this.running) return await this.running
    try {
      return await (this.running = this.runDue())
    } finally {
      this.running = null
    }
  }

  private async runDue(): Promise<{ fired: number; skipped: number }> {
    const { db } = this
    const { clock } = this.d
    const nowIso = clock.nowIso()
    const due = await db.all('SELECT * FROM agent_schedule WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at, id', [nowIso]) as ScheduleRow[]
    let fired = 0
    let skipped = 0
    for (const s of due) {
      const ok = await this.runOne(s.id, nowIso)
      if (ok === null) continue
      if (ok) fired++
      else skipped++
    }
    return { fired, skipped }
  }

  /** `null`: program, listelendiği andan talebe kadar silinmiş, kapatılmış ya da ilerletilmiş; sayılmaz. */
  private async runOne(id: string, nowIso: string): Promise<boolean | null> {
    const { db } = this
    const ctx: WriteCtx = { principal: SYSTEM, requestId: null }
    // 1) Talep: oku + ilerlet + denetim (tek işlem). Yinelenen çalışmayı önler.
    const claim = (
      await this.d.uow.writeAsync(ctx, async (tx) => {
        const s = await this.row(id)
        if (!s || s.enabled !== 1 || s.next_run_at === null || s.next_run_at > nowIso) return null
        const agent = await db.get('SELECT id, paused_at FROM agent WHERE id = ?', [s.agent_id]) as { id: string; paused_at: string | null } | undefined
        const project = await db.get('SELECT id, code, status, archived_at FROM project WHERE id = ?', [s.project_id]) as { id: string; code: string; status: string; archived_at: string | null } | undefined
        // Arşivli proje: kayıt üretilmez, hata günlüğü yok (REQ-11); `last_result = skipped:project_archived`.
        const skip = !agent ? 'agent_missing' : agent.paused_at ? 'agent_paused' : !project ? 'project_missing' : project.archived_at !== null ? 'project_archived' : null
        const next = nextRun(s.cron, new Date(nowIso))?.toISOString() ?? null
        await db.run('UPDATE agent_schedule SET next_run_at = ?, last_run_at = ?, last_result = ?, updated_at = ?, version = version + 1 WHERE id = ?', [next, nowIso, skip ? `skipped:${skip}` : 'running', nowIso, s.id])
        await tx.audit({ action: 'runSchedule', recordType: 'schedule', recordId: s.id, ...auditDiff(null, { agentId: s.agent_id, kind: s.kind, skipped: skip }), summary: skip ? `Zamanlanmış iş atlandı (${skip}): ${s.agent_id}` : `Zamanlanmış iş çalıştı: ${s.agent_id} · ${s.kind}` })
        return { s, skip }
      })
    ).value
    if (!claim) return null
    const { s, skip } = claim
    if (skip) return false
    // 2) Kayıt üretimi (kendi denetim satırıyla). Hata sonucu `last_result`a yazılır, döngü sürer.
    let result: string
    try {
      if (s.kind === 'expectation') {
        const w = await asAsync(this.refs.misc).createExpectation(ctx, { projectId: s.project_id, title: s.title, description: s.body || `Zamanlanmış iş (${s.agent_id}): ${s.cron}`, how: `Program: ${s.cron} · ajan: ${s.agent_id}` })
        result = `expectation:${w.value.body.key}`
      } else {
        const w = await asAsync(this.refs.issues).create(ctx, { projectId: s.project_id, title: s.title, body: s.body, assignee: s.agent_id, status: 'todo' })
        result = `issue:${w.value.row.key}`
      }
    } catch (e) {
      this.d.logger.error({ err: e, schedule: s.id }, 'scheduled job failed')
      result = `failed:${e instanceof Error ? e.name : 'error'}`
    }
    await db.tx(async () => {
      if (await this.row(s.id)) await db.run('UPDATE agent_schedule SET last_result = ? WHERE id = ?', [result, s.id])
    })
    return !result.startsWith('failed')
  }
}
