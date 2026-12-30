import { useMemo } from 'react'
import { useProjectsSummary, useAllProjects, useApprovals, usePlanRecords, useCustomerView, useDashSummary, useExpectations, useIssues, useNotifications, useQuestions, useSpecs } from '../../data'
import { DATA_SOURCE, type DashProjectStat, type DashSummary } from '../../repo'
import { visibleRecords } from '../../mocks/selectors'
import { awaitsTabtab } from '../specs/signHelpers'
import { useScope } from '../../mocks/scope'
import type { AppNotification, Approval, Delivery, Expectation, Issue, Project, Question, Risk } from '@tabtab/domain'

export const KIND_LABEL: Record<Expectation['kind'], string> = { takildi: 'Ajan takıldı', engel: 'Görev engelli', ci: 'CI düştü', rapor: 'Rapor oku', is: 'İş' }

export interface DashData {
  customerView: boolean
  projects: Project[]
  openQuestions: Question[]
  pendingApprovals: Approval[]
  /** Açık Beklenenler (B-n), yeniden eskiye. */
  waiting: Expectation[]
  risks: Risk[]
  notifications: AppNotification[]
  deliveries: Delivery[]
  /** Kapsamdaki arşivsiz işler. */
  issues: Issue[]
  /** Kapsamdaki proje id'leri. */
  ids: string[]
}

/** Pano verisi: mock'ta `DashData` (hepsi istemcide), http'de sunucu özeti (`totals` SQL sayıları, `projectStats` proje başına, `issues` boş). */
export interface PanoData extends DashData {
  totals?: DashSummary['counts']
  projectStats?: Map<string, DashProjectStat>
}

/** Müşteri görünümü ve global kapsam uygulanmış pano verisi (store değişince yeniden hesaplanır). */
export function useDashData(): DashData {
  const { ids } = useScope()
  const s = {
    customerView: useCustomerView(),
    projects: useAllProjects().data,
    questions: useQuestions().data,
    approvals: useApprovals().data,
    expectations: useExpectations().data,
    issues: useIssues().data,
    deliveries: usePlanRecords('deliveries'),
    reports: usePlanRecords('reports'),
    risks: usePlanRecords('risks'),
    notifications: useNotifications().data,
  }
  return useMemo(() => {
    const cv = s.customerView
    const inScope = new Set(ids)
    const vis = <T extends { visibility: 'customer' | 'internal'; projectId: string }>(r: T[]) => visibleRecords(r, cv).filter((x) => inScope.has(x.projectId))
    const issues = vis(s.issues).filter((i) => !i.archived)
    const rid = new Set<string>([...vis(s.questions), ...vis(s.approvals), ...issues, ...vis(s.deliveries), ...vis(s.reports), ...vis(s.expectations)].map((r) => r.id))
    return {
      customerView: cv,
      projects: visibleRecords(s.projects, cv).filter((p) => inScope.has(p.id)),
      openQuestions: vis(s.questions).filter((q) => q.status === 'open'),
      pendingApprovals: vis(s.approvals).filter((a) => a.status === 'pending'),
      waiting: vis(s.expectations).filter((e) => e.status === 'open').sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      risks: vis(s.risks),
      notifications: s.notifications.filter((n) => inScope.has(n.projectId) && (!cv || (n.recordId !== null && rid.has(n.recordId)))),
      deliveries: vis(s.deliveries),
      issues,
      ids,
    }
  }, [ids, s.customerView, s.projects, s.questions, s.approvals, s.expectations, s.issues, s.deliveries, s.reports, s.risks, s.notifications])
}

export { PROJECT_STATUS } from '../../mocks/projects'
export const PROJECT_TONE: Record<Project['status'], 'prog' | 'warn' | 'done' | 'def'> = { active: 'prog', paused: 'warn', completed: 'done', archived: 'def' }

/** Proje başına durum özeti. */
export function projectSummary(p: Project, d: DashData, phases: Array<{ id: string; projectId: string; progress: number; status: string; title: string; end: string }>) {
  const phase = phases.find((f) => f.id === p.activePhaseId)
  const risks = d.risks.filter((r) => r.projectId === p.id && r.status !== 'closed')
  const maxRisk = risks.reduce((m, r) => Math.max(m, r.probability * r.impact), 0)
  return {
    phase,
    progress: phase?.progress ?? 0,
    questions: d.openQuestions.filter((q) => q.projectId === p.id).length,
    approvals: d.pendingApprovals.filter((a) => a.projectId === p.id).length,
    riskCount: risks.length,
    maxRisk,
    riskLabel: maxRisk >= 15 ? 'Yüksek' : maxRisk >= 8 ? 'Orta' : risks.length ? 'Düşük' : 'Yok',
  }
}

export type RiskLevel = 'Yüksek' | 'Orta' | 'Düşük'
export const riskLevel = (r: Pick<Risk, 'probability' | 'impact'>): RiskLevel => {
  const v = r.probability * r.impact
  return v >= 15 ? 'Yüksek' : v >= 8 ? 'Orta' : 'Düşük'
}

export const today = () => new Date().toISOString().slice(0, 10)
const isOpen = (i: Issue) => i.status !== 'done' && i.status !== 'canceled'
export const isOverdue = (i: Issue, now = today()) => isOpen(i) && !!i.dueDate && i.dueDate < now
export const isMine = (i: Issue) => isOpen(i) && i.assignees.includes('ceo')

/** İş istatistikleri: durum grubuna göre sayılar + kısa liste sayaçları. */
export function issueStats(issues: Issue[], groupOf: (i: Issue) => string, now = today()) {
  const groups: Record<string, number> = { backlog: 0, unstarted: 0, started: 0, completed: 0, canceled: 0 }
  for (const i of issues) groups[groupOf(i)] = (groups[groupOf(i)] ?? 0) + 1
  return {
    groups,
    total: issues.length,
    mine: issues.filter(isMine).length,
    blocked: issues.filter((i) => i.status === 'blocked').length,
    overdue: issues.filter((i) => isOverdue(i, now)).length,
  }
}

export const GROUP_LABEL: Record<string, string> = { backlog: 'Backlog', unstarted: 'Başlanmadı', started: 'Başladı', completed: 'Tamamlandı', canceled: 'İptal' }

export interface ProjectStats {
  phase: { id: string; title: string; progress: number; end: string; status: string } | undefined
  progress: number
  openIssues: number
  questions: number
  signatures: number
  approvals: number
  riskCount: number
  maxRisk: number
  riskLabel: 'Yüksek' | 'Orta' | 'Düşük' | 'Yok'
  /** Sunucu özeti bu proje için yok (ör. arşivli: özet etkin projeleri sayar): sayılar 0 değil "bilinmiyor"dur. */
  missing?: true
}

/** Proje kartı sayaçları (müşteri görünümüne uyar): aktif faz ilerlemesi, açık iş/soru, imza bekleyen spec, risk. */
function useMockProjectStats(projects: Project[]): Record<string, ProjectStats> {
  const cv = useCustomerView()
  const phases = usePlanRecords('phases')
  const issues = useIssues().data
  const questions = useQuestions().data
  const approvals = useApprovals().data
  const specs = useSpecs().data
  const risks = usePlanRecords('risks')
  return useMemo(() => {
    const out: Record<string, ProjectStats> = {}
    for (const p of projects) {
      const mine = <T extends { projectId: string; visibility: 'customer' | 'internal' }>(r: T[]) => visibleRecords(r, cv).filter((x) => x.projectId === p.id)
      const phase = phases.find((f) => f.id === p.activePhaseId)
      const rk = mine(risks).filter((r) => r.status !== 'closed')
      const maxRisk = rk.reduce((m, r) => Math.max(m, r.probability * r.impact), 0)
      out[p.id] = {
        phase,
        progress: phase?.progress ?? 0,
        openIssues: mine(issues).filter((i) => !i.archived && i.status !== 'done' && i.status !== 'canceled').length,
        questions: mine(questions).filter((q) => q.status === 'open').length,
        signatures: mine(specs).filter(awaitsTabtab).length,
        approvals: mine(approvals).filter((a) => a.status === 'pending').length,
        riskCount: rk.length,
        maxRisk,
        riskLabel: maxRisk >= 15 ? 'Yüksek' : maxRisk >= 8 ? 'Orta' : rk.length ? 'Düşük' : 'Yok',
      }
    }
    return out
  }, [projects, cv, phases, issues, questions, approvals, specs, risks])
}

const riskLabel = (maxRisk: number, count: number): ProjectStats['riskLabel'] => (maxRisk >= 15 ? 'Yüksek' : maxRisk >= 8 ? 'Orta' : count ? 'Düşük' : 'Yok')

/** http: sayaçlar tek istekle sunucudan (`GET /projects/summary`, SQL toplamı); iş/soru/spec/onay/risk listeleri çekilmez. */
function useHttpProjectStats(projects: Project[]): Record<string, ProjectStats> {
  const sum = useProjectsSummary([]).data
  return useMemo(() => {
    const by = new Map(sum.map((s) => [s.projectId, s]))
    const out: Record<string, ProjectStats> = {}
    for (const p of projects) {
      const s = by.get(p.id)
      out[p.id] = {
        phase: s?.phase ?? undefined,
        progress: s?.phase?.progress ?? 0,
        openIssues: s?.openIssues ?? 0,
        questions: s?.questions ?? 0,
        signatures: s?.signatures ?? 0,
        approvals: s?.approvals ?? 0,
        riskCount: s?.riskCount ?? 0,
        maxRisk: s?.maxRisk ?? 0,
        riskLabel: riskLabel(s?.maxRisk ?? 0, s?.riskCount ?? 0),
        ...(s ? {} : { missing: true as const }),
      }
    }
    return out
  }, [projects, sum])
}
export const useProjectStats: (projects: Project[]) => Record<string, ProjectStats> = DATA_SOURCE === 'http' ? useHttpProjectStats : useMockProjectStats

/* ---------- Pano (WaitingPage): http'de tek istek ---------- */

function usePanoHttp(): PanoData {
  const { scope, ids } = useScope()
  const cv = useCustomerView()
  const projects = useAllProjects().data
  const sum = useDashSummary(scope)
  return useMemo(() => {
    const inScope = new Set(ids)
    const d = sum.data
    return {
      customerView: cv,
      projects: visibleRecords(projects, cv).filter((p) => inScope.has(p.id)),
      openQuestions: d.questions,
      pendingApprovals: d.approvals,
      waiting: d.expectations,
      risks: [],
      notifications: d.notifications,
      deliveries: d.delivered,
      issues: [],
      ids,
      totals: d.counts,
      projectStats: new Map(d.projects.map((x) => [x.projectId, x])),
    }
  }, [sum.data, projects, ids, cv])
}

function usePanoMock(): PanoData {
  return useDashData()
}

export const usePanoData: () => PanoData = DATA_SOURCE === 'http' ? usePanoHttp : usePanoMock

/** Pano yükleme durumu: http'de özet + proje listesi, mock'ta altı liste. */
export interface PanoStatus {
  failed: string | undefined
  loading: boolean
}
function usePanoStatusHttp(): PanoStatus {
  const { scope } = useScope()
  const sum = useDashSummary(scope)
  const prj = useAllProjects()
  const failed = [sum, prj].find((r) => r.status === 'error')
  return { failed: failed ? (failed.error ?? '') : undefined, loading: sum.status === 'loading' || prj.status === 'loading' }
}
function usePanoStatusMock(): PanoStatus {
  const reads = [useAllProjects(), useQuestions(), useApprovals(), useExpectations(), useIssues(), useNotifications()]
  const failed = reads.find((r) => r.status === 'error')
  return { failed: failed ? (failed.error ?? '') : undefined, loading: reads.some((r) => r.status === 'loading') }
}
export const usePanoStatus: () => PanoStatus = DATA_SOURCE === 'http' ? usePanoStatusHttp : usePanoStatusMock
