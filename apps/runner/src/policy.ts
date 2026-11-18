import type { Batch, Mode, Model, SessionInfo, Settings, Usage } from './types.js'

// Saf karar mantığı (I/O yok): oturum sürdür/taze başla, sessiz saat, günlük sınır, triage yönlendirmesi.

export interface Decision {
  mode: Mode
  reason: 'no_session' | 'ttl_expired' | 'transcript_large' | 'ok'
}

/**
 * Aynı iş + önbellek TTL'i içinde + bağlam eşiğinin altında → `--resume`; aksi halde taze (özet + yeni olaylar).
 * Önbellek TTL'i dolduktan sonra sürdürmek tüm geçmişi tam fiyata yeniden yazdırır; taze + kısa özet daha ucuzdur.
 */
export function decideSession(i: { session: SessionInfo | null; nowMs: number; cacheTtlMinutes: number; maxTranscriptTokens: number }): Decision {
  const s = i.session
  if (!s || !s.sessionId || !s.lastUsedAt) return { mode: 'fresh', reason: 'no_session' }
  if (i.nowMs - Date.parse(s.lastUsedAt) > i.cacheTtlMinutes * 60_000) return { mode: 'fresh', reason: 'ttl_expired' }
  if (s.transcriptTokens > i.maxTranscriptTokens) return { mode: 'fresh', reason: 'transcript_large' }
  return { mode: 'resumed', reason: 'ok' }
}

const hm = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))

/** Sessiz saat (yerel saat, gece yarısını aşan aralık dahil). Başlangıç = bitiş ya da biri yoksa kapalı. */
export function inQuietHours(date: Date, start: string | null, end: string | null): boolean {
  if (start === null || end === null) return false
  const s = hm(start)
  const e = hm(end)
  if (s === e) return false
  const now = date.getHours() * 60 + date.getMinutes()
  return s < e ? now >= s && now < e : now >= s || now < e
}

export const capReached = (todayTokens: number, cap: number): boolean => todayTokens >= cap

export const totalTokens = (u: Usage): number => u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens

export interface Gate {
  allowed: boolean
  reason: 'ok' | 'disabled' | 'quiet_hours' | 'cap_reached' | 'busy'
}

/** Yeni çalışma başlatılabilir mi: kill switch, sessiz saat, günlük sınır, eşzamanlılık. */
export function canStart(i: { settings: Settings; now: Date; todayTokens: number; inFlight: number }): Gate {
  if (!i.settings.enabled) return { allowed: false, reason: 'disabled' }
  if (inQuietHours(i.now, i.settings.quietStart, i.settings.quietEnd)) return { allowed: false, reason: 'quiet_hours' }
  if (capReached(i.todayTokens, i.settings.dailyTokenCap)) return { allowed: false, reason: 'cap_reached' }
  if (i.inFlight >= i.settings.maxConcurrent) return { allowed: false, reason: 'busy' }
  return { allowed: true, reason: 'ok' }
}

/** Opus yalnız mimari/güvenlik etiketli işlerde. */
export const needsOpus = (labels: readonly string[]): boolean => labels.some((l) => /^(architecture|security|mimari|guvenlik|güvenlik)$/i.test(l.trim()))

export interface TriageAnswer {
  action: boolean
  model: Model | null
}

/** Triage çıktısını ayrıştırır; bozuksa güvenli taraf: eyleme geç, model seçme. */
export function parseTriage(text: string): TriageAnswer {
  const m = /\{[^{}]*\}/.exec(text)
  if (m) {
    try {
      const o = JSON.parse(m[0]) as { action?: unknown; model?: unknown }
      const action = o.action === false || o.action === 'no' ? false : true
      const model = typeof o.model === 'string' ? o.model.trim().toLowerCase() : null
      return { action, model: model && /^[a-z0-9._-]{1,40}$/.test(model) ? model : null }
    } catch {
      /* düşer */
    }
  }
  return { action: true, model: null }
}

/**
 * İş modelini seçer. Opus yalnız mimari/güvenlik etiketiyle; triage yalnız ucuz tarafa (haiku/sonnet) yönlendirebilir,
 * "opus" demesi çalışma modeline düşer.
 */
export function routeModel(i: { labels: readonly string[]; triage: TriageAnswer | null; settings: Settings }): Model {
  if (needsOpus(i.labels)) return 'opus'
  const t = i.triage?.model
  if (t && t !== 'opus' && /^(haiku|sonnet)/.test(t)) return t
  return i.settings.workerModel === 'opus' ? 'sonnet' : i.settings.workerModel
}

export const batchNeedsTriage = (b: Batch, settings: Settings): boolean => settings.triageEnabled && !needsOpus(b.labels)

/** Bağlam büyüklüğü tahmini: tek tur başına istem tokenı + çıktı. */
export function estimateTranscript(u: Usage, numTurns: number): number {
  return Math.round((u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens) / Math.max(numTurns, 1) + u.outputTokens)
}
