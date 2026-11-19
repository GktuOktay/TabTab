import { useMemo } from 'react'
import type { Cycle, Issue, Project } from '@tabtab/domain'
import { usePlanRecords, useIssueMeta } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { isOverdue, type DashData, type PanoData } from './mocks'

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

const sortRows = (rows: ProjectRow[]): ProjectRow[] => rows.sort((a, b) => b.needs - a.needs || b.overdue + b.blocked - (a.overdue + a.blocked) || a.project.title.localeCompare(b.project.title, 'tr'))

/** http: satırlar sunucunun proje başına istatistiklerinden (`/dashboard/summary`); iş/cycle/faz listeleri çekilmez. */
export function buildStatRows(d: PanoData): ProjectRow[] {
  return sortRows(
    d.projects.map((project): ProjectRow => {
      const s = d.projectStats?.get(project.id)
      const questions = s?.questions ?? 0
      const signatures = s?.signatures ?? 0
      const approvals = s?.approvals ?? 0
      const c = s?.cycle
      return {
        project,
        phase: s?.phaseTitle ?? null,
        cycle: c ? { name: c.name, done: c.done, total: c.total, pct: c.total ? Math.round((c.done / c.total) * 100) : 0 } : null,
        questions,
        signatures,
        approvals,
        needs: questions + signatures + approvals,
        overdue: s?.overdue ?? 0,
        blocked: s?.blocked ?? 0,
      }
    }),
  )
}

function useStatRows(d: PanoData): ProjectRow[] {
  return useMemo(() => buildStatRows(d), [d])
}
function useLocalRows(d: PanoData): ProjectRow[] {
  const cycles = useIssueMeta().data.cycles
  const phases = usePlanRecords('phases')
  return useMemo(() => buildProjectRows(d, cycles, phases), [d, cycles, phases])
}
export const useProjectRows: (d: PanoData) => ProjectRow[] = DATA_SOURCE === 'http' ? useStatRows : useLocalRows
