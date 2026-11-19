import { useMemo } from 'react'
import type { AppNotification, Approval, Expectation, Question } from '@tabtab/domain'
import { useCustomerView, useDashSummary, useIssueMeta, usePlanRecords, useProjectOverview, useProjectRecords } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { visibleRecords } from '../../mocks/selectors'
import { useDashData, issueStats, isOverdue } from './mocks'

// Proje özeti verisi. mock: tüm kayıtlar istemcide hesaplanır; http: sunucu özeti (`GET /projects/{id}/overview`, SQL toplamı) +
// Pano özetinin proje kuyruğu (≤50 soru/onay/beklenen, 30 bildirim). Tüm iş/soru/spec listeleri çekilmez (WP-18).

export interface OverviewPhase {
  id: string
  key: string
  title: string
  status: 'planned' | 'active' | 'done'
  progress: number
  customerSummary: string
  workPackages: number
  done: number
  total: number
  late: number
}
export interface OverviewData {
  phases: OverviewPhase[]
  chain: { goals: number; requirements: number; questions: number; decisions: number; specs: number; issues: number; deliveries: number }
  groups: Record<string, number>
  mine: number
  blocked: number
  overdue: number
  cycle: { name: string; end: string; done: number; total: number; pct: number } | null
  openQ: Question[]
  pend: Approval[]
  wait: Expectation[]
  activity: AppNotification[]
}

const EMPTY: OverviewData = {
  phases: [],
  chain: { goals: 0, requirements: 0, questions: 0, decisions: 0, specs: 0, issues: 0, deliveries: 0 },
  groups: {},
  mine: 0,
  blocked: 0,
  overdue: 0,
  cycle: null,
  openQ: [],
  pend: [],
  wait: [],
  activity: [],
}
const pct = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0)

function useHttpOverview(projectId: string): OverviewData {
  const ov = useProjectOverview(projectId).data
  const dash = useDashSummary([projectId]).data
  return useMemo(() => {
    if (!ov) return EMPTY
    return {
      phases: ov.phases.map((f) => ({ id: f.id, key: f.key, title: f.title, status: f.status, progress: f.progress, customerSummary: f.customerSummary, workPackages: f.workPackages, done: f.issueDone, total: f.issueTotal, late: f.issueOverdue })),
      chain: ov.chain,
      groups: { ...ov.issues.groups },
      mine: ov.issues.mine,
      blocked: ov.issues.blocked,
      overdue: ov.issues.overdue,
      cycle: ov.cycle ? { name: ov.cycle.name, end: ov.cycle.end, done: ov.cycle.done, total: ov.cycle.total, pct: pct(ov.cycle.done, ov.cycle.total) } : null,
      openQ: dash.questions.filter((q) => q.projectId === projectId),
      pend: dash.approvals.filter((a) => a.projectId === projectId),
      wait: dash.expectations.filter((w) => w.projectId === projectId),
      activity: dash.notifications.filter((n) => n.projectId === projectId).slice(0, 6),
    }
  }, [ov, dash, projectId])
}

function useMockOverview(projectId: string): OverviewData {
  const d = useDashData()
  const cv = useCustomerView()
  const phases = useProjectRecords('phases', projectId)
  const wps = useProjectRecords('workPackages', projectId)
  const tasks = useProjectRecords('issues', projectId)
  const reqs = useProjectRecords('requirements', projectId)
  const decisions = useProjectRecords('decisions', projectId)
  const specs = useProjectRecords('specs', projectId)
  const deliveries = useProjectRecords('deliveries', projectId)
  const questions = useProjectRecords('questions', projectId)
  const { states, cycles } = useIssueMeta().data
  const allGoals = usePlanRecords('goals')
  return useMemo(() => {
    const goals = visibleRecords(allGoals.filter((g) => g.projectId === projectId), cv)
    const g = new Map(states.map((x) => [x.id, x.group]))
    const stats = issueStats(tasks, (i) => g.get(i.stateId) ?? 'backlog')
    const cycle = cycles.find((c) => c.projectId === projectId && c.status === 'active')
    const ci = cycle ? tasks.filter((t) => t.cycleId === cycle.id) : []
    const cd = ci.filter((t) => t.status === 'done').length
    return {
      phases: phases.map((f) => {
        const ft = tasks.filter((t) => t.phaseId === f.id)
        return { id: f.id, key: f.key, title: f.title, status: f.status, progress: f.progress, customerSummary: f.customerSummary, workPackages: wps.filter((w) => w.phaseId === f.id).length, done: ft.filter((t) => t.status === 'done').length, total: ft.length, late: ft.filter((t) => isOverdue(t)).length }
      }),
      chain: { goals: goals.length, requirements: reqs.length, questions: questions.length, decisions: decisions.length, specs: specs.length, issues: tasks.length, deliveries: deliveries.length },
      groups: stats.groups,
      mine: stats.mine,
      blocked: stats.blocked,
      overdue: stats.overdue,
      cycle: cycle ? { name: cycle.name, end: cycle.end, done: cd, total: ci.length, pct: pct(cd, ci.length) } : null,
      openQ: d.openQuestions.filter((q) => q.projectId === projectId),
      pend: d.pendingApprovals.filter((a) => a.projectId === projectId),
      wait: d.waiting.filter((w) => w.projectId === projectId),
      activity: d.notifications.filter((n) => n.projectId === projectId).slice(0, 6),
    }
  }, [d, cv, phases, wps, tasks, reqs, decisions, specs, deliveries, questions, states, cycles, allGoals, projectId])
}

export const useOverviewData: (projectId: string) => OverviewData = DATA_SOURCE === 'http' ? useHttpOverview : useMockOverview
