import { isValidCron, nextRun, type Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { notFound, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { Scope, assertProjectRowWritable } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import type { MiscService } from '../misc/service.js'
import type { IssueService } from '../work/issues.js'
import { auditDiff, guardProjectWrite } from '../work/common.js'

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

  private row(id: string): ScheduleRow | null {
    return (this.d.db.prepare('SELECT * FROM agent_schedule WHERE id = ?').get(id) as ScheduleRow | undefined) ?? null
  }

  /** CEO tümünü, ajan yalnız kendi programlarını (token projeleriyle sınırlı) görür; müşteri görünümü hiçbirini. */
  list(p: Principal, scope: Scope = Scope.of(p)): Array<ReturnType<typeof mapSchedule>> {
    if (p.kind === 'ceo' && p.customerView) throw notFound()
    if (p.kind === 'system') throw notFound()
    const rows = this.d.db.prepare('SELECT * FROM agent_schedule ORDER BY created_at, id').all() as ScheduleRow[]
    // Liste arşivli projenin programlarını gizler (REQ-3); CEO için de (yalnız kimlikle tek kayıt açılır).
    return rows.filter((r) => this.projectVisible(scope, r.project_id) && (p.kind === 'ceo' || r.agent_id === (p as Extract<Principal, { kind: 'agent' }>).agentId)).map(mapSchedule)
  }

  /** Kimlikle tek program: arşivli projeninki yalnız CEO'ya açılır (REQ-4). */
  get(p: Principal, id: string): { row: ScheduleRow; body: ReturnType<typeof mapSchedule> } {
    const r = this.row(id)
    if (!r || !this.list(p, Scope.of(p).withArchived()).some((x) => x.id === id)) throw notFound()
    return { row: r, body: mapSchedule(r) }
  }

  private projectVisible(scope: Scope, projectId: string): boolean {
    const p = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(projectId) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    return p !== undefined && scope.canSeeProject(p)
  }

  /** Kimlikle yazma: kapsam dışı ajan 404; arşivli projede 409 `project_archived` (`uow.write` içinde). */
  private writable(ctx: WriteCtx, id: string): ScheduleRow {
    const cur = this.row(id)
    if (!cur || !this.projectVisible(Scope.of(ctx.principal).forWriteGuard(), cur.project_id)) throw notFound()
    guardProjectWrite(this.d.repo, cur)
    return cur
  }

  create(ctx: WriteCtx, input: ScheduleInput): Written<{ row: ScheduleRow; body: ReturnType<typeof mapSchedule> }> {
    const { db, ids, clock, repo } = this.d
    return this.d.uow.write(ctx, (tx) => {
      // Proje önce çözülür: arşivli proje 409 (CEO ve kapsamdaki ajan), kapsam dışı/yok doğrulama hatası olarak kalır.
      const project = repo.projectByRef(Scope.of(ctx.principal).forWriteGuard(), input.projectId)
      if (project) assertProjectRowWritable(project)
      const errs = []
      if (!isValidCron(input.cron)) errs.push({ path: 'cron', code: 'invalid_cron' })
      const agent = db.prepare('SELECT id FROM agent WHERE id = ?').get(input.agentId)
      if (!agent) errs.push({ path: 'agentId', code: 'not_found' })
      if (!project) errs.push({ path: 'projectId', code: 'not_found' })
      if (errs.length) throw validation(...errs)
      const now = clock.nowIso()
      const next = nextRun(input.cron, new Date(now))
      const id = ids.next('sc')
      db.prepare('INSERT INTO agent_schedule (id, agent_id, project_id, title, body, cron, kind, enabled, next_run_at, last_run_at, last_result, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, NULL, ?, ?, 1)').run(id, input.agentId, project!.id, input.title, input.body ?? '', input.cron.trim().replace(/\s+/g, ' '), input.kind, next?.toISOString() ?? null, now, now)
      const row = this.row(id)!
      tx.audit({ action: 'createSchedule', recordType: 'schedule', recordId: id, ...auditDiff(null, { agentId: row.agent_id, projectId: row.project_id, cron: row.cron, kind: row.kind }), summary: `Zamanlanmış iş: ${row.agent_id} · ${row.cron}` })
      return { row, body: mapSchedule(row) }
    })
  }

  update(ctx: WriteCtx, id: string, patch: { title?: string | undefined; body?: string | undefined; cron?: string | undefined; enabled?: boolean | undefined }, match: IfMatch): Written<{ row: ScheduleRow; body: ReturnType<typeof mapSchedule> }> {
    const { db, clock } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const cur = this.writable(ctx, id)
      assertMatch(match, cur)
      if (patch.cron !== undefined && !isValidCron(patch.cron)) throw validation({ path: 'cron', code: 'invalid_cron' })
      const now = clock.nowIso()
      const cron = patch.cron !== undefined ? patch.cron.trim().replace(/\s+/g, ' ') : cur.cron
      const enabled = patch.enabled ?? cur.enabled === 1
      // Program ya da etkinlik değişince bir sonraki çalışma yeniden hesaplanır.
      const reschedule = patch.cron !== undefined || (patch.enabled === true && cur.enabled === 0)
      const next = reschedule ? (enabled ? (nextRun(cron, new Date(now))?.toISOString() ?? null) : null) : enabled ? cur.next_run_at : null
      db.prepare('UPDATE agent_schedule SET title = ?, body = ?, cron = ?, enabled = ?, next_run_at = ?, updated_at = ?, version = version + 1 WHERE id = ?').run(patch.title ?? cur.title, patch.body ?? cur.body, cron, enabled ? 1 : 0, next, now, id)
      const row = this.row(id)!
      tx.audit({ action: 'updateSchedule', recordType: 'schedule', recordId: id, ...auditDiff({ cron: cur.cron, enabled: cur.enabled === 1, title: cur.title }, { cron: row.cron, enabled: row.enabled === 1, title: row.title }), summary: `Zamanlanmış iş güncellendi: ${row.agent_id}` })
      return { row, body: mapSchedule(row) }
    })
  }

  remove(ctx: WriteCtx, id: string, match: IfMatch): Written<null> {
    return this.d.uow.write(ctx, (tx) => {
      const cur = this.writable(ctx, id)
      assertMatch(match, cur)
      this.d.db.prepare('DELETE FROM agent_schedule WHERE id = ?').run(id)
      tx.audit({ action: 'deleteSchedule', recordType: 'schedule', recordId: id, ...auditDiff({ agentId: cur.agent_id, cron: cur.cron }, null), summary: `Zamanlanmış iş silindi: ${cur.agent_id}` })
      return null
    })
  }

  /**
   * Zamanı gelen programları çalıştırır (30 sn'de bir). Kaçırılan çalışmalar tek çalıştırmayla kapanır: `next_run_at`
   * şimdiden sonraki ilk zamana ilerler. Dönüş: çalışan sayısı.
   */
  tick(): { fired: number; skipped: number } {
    const { db, clock } = this.d
    const nowIso = clock.nowIso()
    const due = db.prepare('SELECT * FROM agent_schedule WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at, id').all(nowIso) as ScheduleRow[]
    let fired = 0
    let skipped = 0
    for (const s of due) {
      const ok = this.runOne(s, nowIso)
      if (ok) fired++
      else skipped++
    }
    return { fired, skipped }
  }

  private runOne(s: ScheduleRow, nowIso: string): boolean {
    const { db } = this.d
    const ctx: WriteCtx = { principal: SYSTEM, requestId: null }
    const agent = db.prepare('SELECT id, paused_at FROM agent WHERE id = ?').get(s.agent_id) as { id: string; paused_at: string | null } | undefined
    const project = db.prepare('SELECT id, code, status, archived_at FROM project WHERE id = ?').get(s.project_id) as { id: string; code: string; status: string; archived_at: string | null } | undefined
    // Arşivli proje: kayıt üretilmez, hata günlüğü yok (REQ-11); `last_result = skipped:project_archived`.
    const skip = !agent ? 'agent_missing' : agent.paused_at ? 'agent_paused' : !project ? 'project_missing' : project.archived_at !== null ? 'project_archived' : null
    const next = nextRun(s.cron, new Date(nowIso))?.toISOString() ?? null
    // 1) Talep: ilerlet + denetim (tek işlem). Yinelenen çalışmayı önler.
    this.d.uow.write(ctx, (tx) => {
      db.prepare('UPDATE agent_schedule SET next_run_at = ?, last_run_at = ?, last_result = ?, updated_at = ?, version = version + 1 WHERE id = ?').run(next, nowIso, skip ? `skipped:${skip}` : 'running', nowIso, s.id)
      tx.audit({ action: 'runSchedule', recordType: 'schedule', recordId: s.id, ...auditDiff(null, { agentId: s.agent_id, kind: s.kind, skipped: skip }), summary: skip ? `Zamanlanmış iş atlandı (${skip}): ${s.agent_id}` : `Zamanlanmış iş çalıştı: ${s.agent_id} · ${s.kind}` })
    })
    if (skip) return false
    // 2) Kayıt üretimi (kendi denetim satırıyla). Hata sonucu `last_result`a yazılır, döngü sürer.
    let result: string
    try {
      if (s.kind === 'expectation') {
        const w = this.refs.misc.createExpectation(ctx, { projectId: s.project_id, title: s.title, description: s.body || `Zamanlanmış iş (${s.agent_id}): ${s.cron}`, how: `Program: ${s.cron} · ajan: ${s.agent_id}` })
        result = `expectation:${w.value.body.key}`
      } else {
        const w = this.refs.issues.create(ctx, { projectId: s.project_id, title: s.title, body: s.body, assignee: s.agent_id, status: 'todo' })
        result = `issue:${w.value.row.key}`
      }
    } catch (e) {
      this.d.logger.error({ err: e, schedule: s.id }, 'scheduled job failed')
      result = `failed:${e instanceof Error ? e.name : 'error'}`
    }
    db.prepare('UPDATE agent_schedule SET last_result = ? WHERE id = ?').run(result, s.id)
    return !result.startsWith('failed')
  }
}
