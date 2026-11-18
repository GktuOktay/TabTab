import type { Agent, AgentRole } from '../../mocks/types'

/** İş ekranlarının etiketleri ve mock hesapları. Duraklatma, iş alımı ve zamanlanmış işler store'dadır (useStore). */

export const ROLE_LABEL: Record<AgentRole, string> = {
  'business-analyst': 'İş analisti',
  'software-architect': 'Mimar',
  'qa-engineer': 'QA',
  appsec: 'Appsec',
  'react-engineer': 'React mühendisi',
  'devops-sre': 'DevOps/SRE',
  'delivery-manager': 'Teslimat yöneticisi',
  'spec-critic': 'Spec eleştirmeni',
}

const RATE_PER_MIN = 0.11
/** Mock harcama (USD): çalışma süresi ile orantılı, rol çarpanlı. */
export function agentSpend(a: Agent): number {
  const mult = a.role === 'software-architect' || a.role === 'appsec' ? 1.6 : 1
  return Math.round(a.minutes * RATE_PER_MIN * mult * 100) / 100
}

export const fmtMinutes = (m: number) => (m <= 0 ? '—' : m < 60 ? `${m} dk` : `${Math.floor(m / 60)} sa ${m % 60} dk`)

export const LANE_RULES = [
  { lane: 'Lane 0', gates: 'Yok', who: 'Ana oturum; spec yok' },
  { lane: 'Lane 1', gates: 'Hızlı spec, CEO imzası, tek inceleme', who: 'Bir mühendis + QA' },
  { lane: 'Lane 2', gates: 'spec-critic (+ appsec, mimari kurul gerekirse)', who: 'Mühendis, QA, denetçi' },
  { lane: 'Lane 3', gates: 'spec-critic, appsec, mimari kurul', who: 'Tüm hat, kalite ofisi' },
]
