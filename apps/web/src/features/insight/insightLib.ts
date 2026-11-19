import type { Decision, Spec } from '@tabtab/domain'
import type { ScorecardT, TimelineItemT } from './insightApi'

// Saf yardımcılar: mock modunda zaman çizelgesi/karne, veri katmanındaki kayıtlardan türetilir; biçimleme iki modda ortaktır.

const REASON_MAX = 500
const clip = (s: string): string => (s.length > REASON_MAX ? `${s.slice(0, REASON_MAX - 1)}…` : s)

/** Kabul edilmiş ve yerine yenisi konmuş kararlar, güncellenme anına göre yeniden eskiye. */
export function timelineFromDecisions(decisions: readonly Decision[], specs: ReadonlyArray<Pick<Spec, 'id' | 'key' | 'decisionId'>>): TimelineItemT[] {
  const byId = new Map(decisions.map((d) => [d.id, d]))
  return decisions
    .filter((d) => d.status === 'accepted' || d.status === 'superseded')
    .map((d): TimelineItemT => {
      const next = d.supersededBy ? byId.get(d.supersededBy) : undefined
      const prev = decisions.find((x) => x.supersededBy === d.id)
      const chosen = d.options.find((o) => o.id === d.chosenOptionId)
      return {
        id: d.id,
        key: d.key,
        title: d.title,
        projectId: d.projectId,
        status: d.status === 'superseded' ? 'superseded' : 'accepted',
        decidedAt: d.updatedAt,
        reason: clip(d.rationale || d.context),
        chosenLabel: chosen?.label ?? null,
        question: d.sourceQuestionId ? { id: d.sourceQuestionId, key: d.sourceQuestionKey ?? d.sourceQuestionId } : null,
        supersededBy: next ? { id: next.id, key: next.key } : null,
        supersededAt: next ? next.createdAt : null,
        supersededReason: next ? clip(next.context) : null,
        supersedes: prev ? { id: prev.id, key: prev.key } : null,
        specs: specs.filter((s) => s.decisionId === d.id).map((s) => ({ id: s.id, key: s.key })),
      }
    })
    .sort((a, b) => (a.decidedAt < b.decidedAt ? 1 : a.decidedAt > b.decidedAt ? -1 : 0))
}

/** `YYYY-MM-DD` aralığı (uçlar dahil, UTC). Boş uç = sınırsız. */
export function inRange(iso: string, from: string, to: string): boolean {
  const t = new Date(iso).getTime()
  if (from && t < new Date(`${from}T00:00:00.000Z`).getTime()) return false
  if (to && t > new Date(`${to}T23:59:59.999Z`).getTime()) return false
  return true
}

/** Mock modu karnesi: yalnız store'da bulunan veri (tamamlanan iş); ölçüm gerektiren alanlar boş kalır. */
export function scorecardFromMock(agent: { id: string; name: string }, doneByAgent: number): ScorecardT {
  return {
    agentId: agent.id,
    displayName: agent.name,
    paused: false,
    completedIssues: doneByAgent,
    avgCycleHours: null,
    claims: { total: 0, released: 0, expired: 0, forced: 0 },
    questions: { asked: 0, answered: 0, avgAnswerHours: null },
    gates: { passed: 0, failed: 0, passRate: null },
    rejections: 0,
    tokens: null,
  }
}

export const fmtHours = (h: number | null): string => (h === null ? '-' : h < 1 ? `${Math.round(h * 60)} dk` : `${h.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sa`)
export const fmtPct = (r: number | null): string => (r === null ? '-' : `%${Math.round(r * 100)}`)
export const fmtTokens = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} Mn` : n >= 1000 ? `${(n / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} B` : String(n))
