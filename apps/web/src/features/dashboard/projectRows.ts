import type { Cycle, Issue, Project } from '@tabtab/domain'
import { isOverdue, type DashData } from './mocks'

export interface ProjectRow {
  project: Project
  /** Aktif fazın adı. */
  phase: string | null
  /** Aktif cycle'ın ilerlemesi (iptal edilenler sayılmaz). */
  cycle: { name: string; done: number; total: number; pct: number } | null
  questions: number
  signatures: number
  approvals: number
  /** Sizden bekleyen toplam (soru + imza + onay). */
  needs: number
  overdue: number
  blocked: number
}

/** Pano "Projeler" satırları: sizi bekleyen en çok olan proje üstte; eşitlikte geciken/engelli, sonra ad. */
export function buildProjectRows(d: DashData, cycles: Cycle[], phases: Array<{ id: string; title: string }>, now?: string): ProjectRow[] {
  const rows = d.projects.map((project): ProjectRow => {
    const issues: Issue[] = d.issues.filter((i) => i.projectId === project.id)
    const cycle = cycles.find((c) => c.projectId === project.id && c.status === 'active')
    const cl = cycle ? issues.filter((i) => i.cycleId === cycle.id && i.status !== 'canceled') : []
    const done = cl.filter((i) => i.status === 'done').length
    const approvals = d.pendingApprovals.filter((a) => a.projectId === project.id)
    const questions = d.openQuestions.filter((q) => q.projectId === project.id).length
    const signatures = approvals.filter((a) => a.type === 'imza').length
    return {
      project,
      phase: phases.find((f) => f.id === project.activePhaseId)?.title ?? null,
      cycle: cycle ? { name: cycle.name, done, total: cl.length, pct: cl.length ? Math.round((done / cl.length) * 100) : 0 } : null,
      questions,
      signatures,
      approvals: approvals.length - signatures,
      needs: questions + approvals.length,
      overdue: issues.filter((i) => isOverdue(i, now)).length,
      blocked: issues.filter((i) => i.status === 'blocked').length,
    }
  })
  return rows.sort((a, b) => b.needs - a.needs || b.overdue + b.blocked - (a.overdue + a.blocked) || a.project.title.localeCompare(b.project.title, 'tr'))
}
