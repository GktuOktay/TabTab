import { useMemo } from 'react'
import { useStore } from '../../mocks/store'
import { visibleRecords } from '../../mocks/selectors'
import { useScope } from '../../mocks/scope'
import type { AppNotification, Approval, Delivery, Expectation, Issue, Project, Question, Risk } from '../../mocks/types'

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

/** Müşteri görünümü ve global kapsam uygulanmış pano verisi (store değişince yeniden hesaplanır). */
export function useDashData(): DashData {
  const { ids } = useScope()
  const s = {
    customerView: useStore((x) => x.customerView),
    projects: useStore((x) => x.projects),
    questions: useStore((x) => x.questions),
    approvals: useStore((x) => x.approvals),
    expectations: useStore((x) => x.expectations),
    issues: useStore((x) => x.issues),
    deliveries: useStore((x) => x.deliveries),
    reports: useStore((x) => x.reports),
    risks: useStore((x) => x.risks),
    notifications: useStore((x) => x.notifications),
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
}

/** Proje kartı sayaçları (müşteri görünümüne uyar): aktif faz ilerlemesi, açık iş/soru, imza bekleyen spec, risk. */
export function useProjectStats(projects: Project[]): Record<string, ProjectStats> {
  const cv = useStore((x) => x.customerView)
  const phases = useStore((x) => x.phases)
  const issues = useStore((x) => x.issues)
  const questions = useStore((x) => x.questions)
  const approvals = useStore((x) => x.approvals)
  const specs = useStore((x) => x.specs)
  const risks = useStore((x) => x.risks)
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
        signatures: mine(specs).filter((x) => x.status === 'awaiting_signature').length,
        approvals: mine(approvals).filter((a) => a.status === 'pending').length,
        riskCount: rk.length,
        maxRisk,
        riskLabel: maxRisk >= 15 ? 'Yüksek' : maxRisk >= 8 ? 'Orta' : rk.length ? 'Düşük' : 'Yok',
      }
    }
    return out
  }, [projects, cv, phases, issues, questions, approvals, specs, risks])
}
