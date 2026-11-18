/**
 * Ajan iş alımı ve kilit kuralları (F-64, F-102, F-103). Saf: I/O yok.
 * Bir iş aynı anda yalnız bir ajanda kilitlidir; kilit kira (TTL) ile verilir, kalp atışıyla uzar, süresi dolunca düşer.
 */
import type { IssueStatus } from './types.js'

export const CLAIM_TTL_DEFAULT_S = 900
export const CLAIM_TTL_MIN_S = 60
export const CLAIM_TTL_MAX_S = 3600
export const CLAIM_MAX_ACTIVE_DEFAULT = 1
export const CLAIM_MAX_ACTIVE_LIMIT = 10

export type ClaimRelease = 'released' | 'expired' | 'forced'
export type AgentWorkStatus = 'aktif' | 'bekliyor' | 'takildi' | 'duraklatildi'

const PRIORITY_RANK: Readonly<Record<string, number>> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
export const priorityRank = (p: string): number => PRIORITY_RANK[p] ?? 9

/** TTL'yi izin verilen aralığa getirir (`undefined` → varsayılan). */
export function clampTtl(requested: number | undefined, fallback: number = CLAIM_TTL_DEFAULT_S): number {
  const t = requested ?? fallback
  return Math.min(CLAIM_TTL_MAX_S, Math.max(CLAIM_TTL_MIN_S, Math.floor(t)))
}

export const leaseExpiresAt = (nowIso: string, ttlSeconds: number): string => new Date(Date.parse(nowIso) + ttlSeconds * 1000).toISOString()
export const isLeaseExpired = (expiresAtIso: string, nowIso: string): boolean => expiresAtIso <= nowIso

export interface ClaimableIssue {
  status: IssueStatus
  assignee: string | null
  paused: boolean
  archived: boolean
}

export type ClaimRefusal = 'archived' | 'paused' | 'blocked' | 'wrong_status' | 'assigned_other'

/**
 * Alınabilirlik: arşivsiz, duraklatılmamış, engelsiz; durum `todo` (ya da ajanın kendi `doing` işi: kira düşünce geri alma);
 * atanan boş ya da alan ajan. İmzasız spec kuralı (`canStart`) ayrıca çalışır.
 */
export function claimRefusal(i: ClaimableIssue, agentId: string): ClaimRefusal | null {
  if (i.archived) return 'archived'
  if (i.paused) return 'paused'
  if (i.status === 'blocked') return 'blocked'
  if (i.assignee !== null && i.assignee !== agentId) return 'assigned_other'
  if (i.status === 'todo' || (i.status === 'doing' && i.assignee === agentId)) return null
  return 'wrong_status'
}

/** `list_available_work` sırası: öncelik, sonra eski iş önce (oluşturma), sonra anahtar. */
export function orderAvailable<T extends { priority: string; createdAt: string; key: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.createdAt.localeCompare(b.createdAt) || a.key.localeCompare(b.key))
}

export interface AgentWorkFacts {
  paused: boolean
  /** Etkin kilit var mı ve son kalp atışı. */
  claim: { heartbeatAt: string; ttlSeconds: number } | null
  waitingOnCeo: number
  nowIso: string
}

/** Kalp atışı kira süresinin yarısından uzun sessizse ajan "takıldı". */
export const isStuck = (c: { heartbeatAt: string; ttlSeconds: number }, nowIso: string): boolean => Date.parse(nowIso) - Date.parse(c.heartbeatAt) > (c.ttlSeconds * 1000) / 2

/**
 * Ajan masası durumu: duraklatıldı > takıldı (kilitli ama kalp atışı sustu) > aktif (kilitli ve canlı, CEO'yu beklemiyor)
 * > bekliyor (kilit yok ya da CEO cevabı bekliyor).
 */
export function agentWorkStatus(f: AgentWorkFacts): AgentWorkStatus {
  if (f.paused) return 'duraklatildi'
  if (f.claim && isStuck(f.claim, f.nowIso)) return 'takildi'
  if (f.claim && f.waitingOnCeo === 0) return 'aktif'
  return 'bekliyor'
}

export type TokenState = 'yok' | 'gecerli' | 'bitiyor' | 'duraklatildi' | 'iptal' | 'suresi-doldu'

export interface TokenFact {
  expiresAt: string
  revokedAt: string | null
  pausedAt: string | null
}

const TOKEN_SOON_MS = 7 * 86_400_000

/** Ajanın token durumu: en iyi token'a göre (geçerli > duraklatılmış > süresi dolmuş > iptal). */
export function tokenState(tokens: readonly TokenFact[], nowIso: string): { state: TokenState; expiresAt: string | null } {
  if (tokens.length === 0) return { state: 'yok', expiresAt: null }
  const now = Date.parse(nowIso)
  const live = tokens.filter((t) => t.revokedAt === null && Date.parse(t.expiresAt) > now)
  const usable = live.filter((t) => t.pausedAt === null).sort((a, b) => b.expiresAt.localeCompare(a.expiresAt))
  if (usable[0]) return { state: Date.parse(usable[0].expiresAt) - now < TOKEN_SOON_MS ? 'bitiyor' : 'gecerli', expiresAt: usable[0].expiresAt }
  if (live[0]) return { state: 'duraklatildi', expiresAt: live[0].expiresAt }
  const expired = tokens.filter((t) => t.revokedAt === null).sort((a, b) => b.expiresAt.localeCompare(a.expiresAt))[0]
  if (expired) return { state: 'suresi-doldu', expiresAt: expired.expiresAt }
  return { state: 'iptal', expiresAt: null }
}
