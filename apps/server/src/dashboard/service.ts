import type { Principal } from '@tabtab/domain'
import { DASHBOARD_QUEUE_LIMIT } from '@tabtab/api-contract'
import type { CoreDeps } from '../core/deps.js'
import { Scope } from '../core/scope.js'
import type { ApprovalService } from '../approvals/service.js'
import type { MiscService } from '../misc/service.js'
import type { PlanningService } from '../planning/service.js'
import type { QuestionService } from '../questions/service.js'

// Pano özeti (WP: Pano ilk yükleme ≤10 istek). Tüm kayıtları istemciye çekmek yerine: sayılar SQL COUNT/GROUP BY, kuyruk her türden en eski
// QUEUE_LIMIT açık kayıt (id'ler SQL'le seçilir, gövdeler ilgili servisin `get`'i ile, yani görünürlük/kapsam/müşteri görünümü değişmeden uygulanır).

const QCOLS = { project: 'q.project_id', visibility: 'q.visibility' }
const ACOLS = { project: 'a.project_id', visibility: 'a.visibility' }
const ECOLS = { project: 'e.project_id', visibility: 'e.visibility' }
const ICOLS = { project: 'i.project_id', visibility: 'i.visibility' }
const CCOLS = { project: 'c.project_id', visibility: 'c.visibility' }
const PCOLS = { project: 'p.id', visibility: 'p.visibility', code: 'p.code' }

interface ProjectStat {
  projectId: string
  phaseTitle: string | null
  cycle: { name: string; done: number; total: number } | null
  questions: number
  signatures: number
  approvals: number
  overdue: number
  blocked: number
}

export class DashboardService {
  constructor(
    private readonly d: CoreDeps,
    private readonly s: { questions: QuestionService; approvals: ApprovalService; misc: MiscService; planning: PlanningService },
  ) {}

  summary(p: Principal, refs?: string[]) {
    const { db, repo, clock } = this.d
    const base = Scope.of(p)
    const ids = refs ? repo.projectIdsByRefs(base, refs) : undefined
    const scope = ids ? base.narrow(ids) : base
    const today = clock.nowIso().slice(0, 10)

    const count = (sql: string, w: { sql: string; params: string[] }, ...extra: Array<string | number>): number =>
      (db.prepare(sql.replace('{w}', w.sql)).get(...w.params, ...extra) as { c: number }).c
    const wq = scope.where(QCOLS)
    const wa = scope.where(ACOLS)
    const we = scope.where(ECOLS)
    const wi = scope.where(ICOLS)
    const counts = {
      openQuestions: count("SELECT COUNT(*) AS c FROM question q WHERE q.status = 'open' AND q.archived_at IS NULL AND {w}", wq),
      pendingApprovals: count("SELECT COUNT(*) AS c FROM approval a WHERE a.status = 'pending' AND a.archived_at IS NULL AND {w}", wa),
      openExpectations: count("SELECT COUNT(*) AS c FROM expectation e WHERE e.status = 'open' AND e.archived_at IS NULL AND {w}", we),
      unreadNotifications: this.d.notifications.counters(p, ids).notifications,
      overdue: count("SELECT COUNT(*) AS c FROM issue i WHERE i.archived_at IS NULL AND i.status NOT IN ('done','canceled') AND i.due IS NOT NULL AND i.due < ? AND {w}", wi, today),
      blocked: count("SELECT COUNT(*) AS c FROM issue i WHERE i.archived_at IS NULL AND i.status = 'blocked' AND {w}", wi),
    }

    const take = (sql: string, w: { sql: string; params: string[] }): string[] =>
      (db.prepare(sql.replace('{w}', w.sql)).all(...w.params, DASHBOARD_QUEUE_LIMIT) as Array<{ id: string }>).map((r) => r.id)
    const qIds = take("SELECT q.id FROM question q WHERE q.status = 'open' AND q.archived_at IS NULL AND {w} ORDER BY q.created_at ASC, q.id ASC LIMIT ?", wq)
    const aIds = take("SELECT a.id FROM approval a WHERE a.status = 'pending' AND a.archived_at IS NULL AND {w} ORDER BY a.created_at ASC, a.id ASC LIMIT ?", wa)
    const eIds = take("SELECT e.id FROM expectation e WHERE e.status = 'open' AND e.archived_at IS NULL AND {w} ORDER BY e.created_at ASC, e.id ASC LIMIT ?", we)

    const narrowed = ids ? { project: ids } : {}
    return {
      counts,
      questions: qIds.map((id) => this.s.questions.get(p, id).body),
      approvals: aIds.map((id) => this.s.approvals.get(p, id).body),
      expectations: eIds.map((id) => this.s.misc.getExpectation(p, id).body),
      notifications: this.s.misc.listNotifications(p, { limit: 30, ...narrowed } as Parameters<MiscService['listNotifications']>[1]).items,
      delivered: this.s.planning.list('deliveries', p, { ...narrowed, 'f.status': ['delivered'], limit: 5 }).items,
      projects: this.projectStats(scope, today),
    }
  }

  private projectStats(scope: Scope, today: string): ProjectStat[] {
    const { db } = this.d
    const wp = scope.where(PCOLS, { isProject: true })
    const stats = new Map<string, ProjectStat>()
    for (const r of db
      .prepare(`SELECT p.id, ph.title AS phase FROM project p LEFT JOIN phase ph ON ph.id = p.active_phase_id WHERE p.archived_at IS NULL AND ${wp.sql}`)
      .all(...wp.params) as Array<{ id: string; phase: string | null }>) {
      stats.set(r.id, { projectId: r.id, phaseTitle: r.phase, cycle: null, questions: 0, signatures: 0, approvals: 0, overdue: 0, blocked: 0 })
    }
    const wq = scope.where(QCOLS)
    for (const r of db.prepare(`SELECT q.project_id AS pid, COUNT(*) AS c FROM question q WHERE q.status = 'open' AND q.archived_at IS NULL AND ${wq.sql} GROUP BY q.project_id`).all(...wq.params) as Array<{ pid: string; c: number }>) {
      const s = stats.get(r.pid)
      if (s) s.questions = r.c
    }
    const wa = scope.where(ACOLS)
    for (const r of db.prepare(`SELECT a.project_id AS pid, SUM(CASE WHEN a.type = 'imza' THEN 1 ELSE 0 END) AS sig, COUNT(*) AS c FROM approval a WHERE a.status = 'pending' AND a.archived_at IS NULL AND ${wa.sql} GROUP BY a.project_id`).all(...wa.params) as Array<{ pid: string; sig: number; c: number }>) {
      const s = stats.get(r.pid)
      if (s) {
        s.signatures = r.sig
        s.approvals = r.c - r.sig
      }
    }
    const wi = scope.where(ICOLS)
    for (const r of db
      .prepare(
        `SELECT i.project_id AS pid, SUM(CASE WHEN i.status NOT IN ('done','canceled') AND i.due IS NOT NULL AND i.due < ? THEN 1 ELSE 0 END) AS od, SUM(CASE WHEN i.status = 'blocked' THEN 1 ELSE 0 END) AS bl
         FROM issue i WHERE i.archived_at IS NULL AND ${wi.sql} GROUP BY i.project_id`,
      )
      .all(today, ...wi.params) as Array<{ pid: string; od: number; bl: number }>) {
      const s = stats.get(r.pid)
      if (s) {
        s.overdue = r.od
        s.blocked = r.bl
      }
    }
    const wc = scope.where(CCOLS)
    const cyc = db
      .prepare(
        `SELECT c.project_id AS pid, c.title AS name, COUNT(i.id) AS total, COALESCE(SUM(CASE WHEN i.status = 'done' THEN 1 ELSE 0 END), 0) AS done
         FROM cycle c LEFT JOIN issue i ON i.cycle_id = c.id AND i.status <> 'canceled' AND i.archived_at IS NULL
         WHERE c.status = 'active' AND c.archived_at IS NULL AND ${wc.sql} GROUP BY c.id ORDER BY c.start ASC, c.id ASC`,
      )
      .all(...wc.params) as Array<{ pid: string; name: string; total: number; done: number }>
    for (const r of cyc) {
      const s = stats.get(r.pid)
      if (s && !s.cycle) s.cycle = { name: r.name, done: r.done, total: r.total }
    }
    return [...stats.values()]
  }
}
