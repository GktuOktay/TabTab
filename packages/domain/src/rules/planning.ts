/**
 * Planlama kayıtları kuralları (WP-3): faz, iş paketi, amaç, ister, risk, teslim, rapor.
 * Saf: veritabanı yazımı serviste. Reddi `Result` döner (§20.6).
 */
import { deny, ok, violation, type FieldIssue, type Result } from '../result.js'
import type { CiStatus } from '../types.js'

const DATE = /^\d{4}-\d{2}-\d{2}$/

/* ---------- faz ---------- */

export type PhaseStatus = 'planned' | 'active' | 'done'

/** Tarih aralığı (`end >= start`) ve ilerleme (0-100, tam sayı). */
export function checkPhaseShape(f: { start: string; end: string; progress?: number }): Result {
  const fields: FieldIssue[] = []
  if (!DATE.test(f.start)) fields.push({ path: 'start', code: 'bad_date' })
  if (!DATE.test(f.end)) fields.push({ path: 'end', code: 'bad_date' })
  else if (DATE.test(f.start) && f.end < f.start) fields.push({ path: 'end', code: 'range' })
  if (f.progress !== undefined && (!Number.isInteger(f.progress) || f.progress < 0 || f.progress > 100)) fields.push({ path: 'progress', code: 'range' })
  return fields.length ? deny('validation_failed', 'Faz bilgileri geçersiz.', { fields }) : ok()
}

/**
 * Faz durum geçişi: planned -> active -> done; done'dan geri dönülmez (yeni faz açılır). Aynı durum no-op'tur.
 * `done` olan faz %100'dür (`progress: 100` döner).
 */
export function checkPhaseTransition(from: PhaseStatus, to: PhaseStatus): Result<{ progress?: 100 }> {
  if (from === to) return ok()
  if (from === 'done') return violation('wrong_stage', 'Tamamlanan faz yeniden açılamaz.')
  if (from === 'planned' && to === 'done') return violation('wrong_stage', 'Faz önce başlamalı (planned -> done olmaz).')
  return to === 'done' ? ok({ progress: 100 as const }) : ok()
}

/* ---------- iş paketi ---------- */

export type WorkPackageStatus = 'planned' | 'active' | 'done'

export function checkWorkPackageTransition(from: WorkPackageStatus, to: WorkPackageStatus): Result {
  if (from === to) return ok()
  if (from === 'done') return violation('wrong_stage', 'Tamamlanan iş paketi yeniden açılamaz.')
  if (from === 'planned' && to === 'done') return violation('wrong_stage', 'İş paketi önce başlamalı (planned -> done olmaz).')
  return ok()
}

/* ---------- amaç ve ister ---------- */

export type RequirementStatus = 'new' | 'planned' | 'in_progress' | 'delivered' | 'rejected'

const REQ_NEXT: Record<RequirementStatus, readonly RequirementStatus[]> = {
  new: ['planned', 'rejected'],
  planned: ['in_progress', 'rejected', 'new'],
  in_progress: ['delivered', 'planned'],
  delivered: [],
  rejected: ['new'],
}

/** Ister durum makinesi; `delivered` bir teslime bağlı olmalıdır. */
export function checkRequirementTransition(from: RequirementStatus, to: RequirementStatus, ctx: { deliveryId: string | null }): Result {
  if (from === to) return ok()
  if (!REQ_NEXT[from].includes(to)) return violation('wrong_stage', `İster ${from} durumundan ${to} durumuna geçemez.`)
  if (to === 'delivered' && !ctx.deliveryId) return deny('validation_failed', 'Teslim edildi durumu için teslim bağlanmalı.', { fields: [{ path: 'deliveryId', code: 'required' }] })
  return ok()
}

/** Hedefe bağlı olmayan (F-122) ve reddedilmemiş isterler: neden zincirinin kökü eksik. */
export function orphanRequirements<T extends { goalId: string | null; status: RequirementStatus }>(reqs: readonly T[]): T[] {
  return reqs.filter((r) => r.goalId === null && r.status !== 'rejected')
}

/** `objectiveIndex` amaçtaki hedef sayısının içinde olmalı (0 tabanlı). */
export function checkObjectiveIndex(index: number | null, objectiveCount: number): Result {
  if (index === null) return ok()
  if (!Number.isInteger(index) || index < 0 || index >= objectiveCount) return deny('validation_failed', 'Hedef sırası amaçtaki hedef sayısını aşıyor.', { fields: [{ path: 'objectiveId', code: 'range' }] })
  return ok()
}

/* ---------- risk ---------- */

export type RiskStatus = 'open' | 'mitigating' | 'accepted' | 'closed'
export type RiskLevel = 'high' | 'medium' | 'low'

export const riskScore = (probability: number, impact: number): number => probability * impact
/** 15+ yüksek, 8-14 orta, altı düşük (web `riskLevel` ile aynı eşikler). */
export const riskLevelOf = (probability: number, impact: number): RiskLevel => {
  const v = riskScore(probability, impact)
  return v >= 15 ? 'high' : v >= 8 ? 'medium' : 'low'
}

export function checkRiskScale(p: { probability?: number; impact?: number }): Result {
  const fields: FieldIssue[] = []
  for (const k of ['probability', 'impact'] as const) {
    const v = p[k]
    if (v !== undefined && (!Number.isInteger(v) || v < 1 || v > 5)) fields.push({ path: k, code: 'range' })
  }
  return fields.length ? deny('validation_failed', 'Olasılık ve etki 1-5 arası tam sayı olmalı.', { fields }) : ok()
}

/** Kapalı risk önce yeniden açılır (closed -> open); doğrudan başka duruma geçilmez. */
export function checkRiskTransition(from: RiskStatus, to: RiskStatus): Result {
  if (from === to) return ok()
  if (from === 'closed' && to !== 'open') return violation('wrong_stage', 'Kapalı risk önce yeniden açılmalı.')
  return ok()
}

/* ---------- teslim ---------- */

export type DeliveryStatus = 'planned' | 'in_review' | 'delivered' | 'failed'

const DEL_NEXT: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  planned: ['in_review', 'failed'],
  in_review: ['delivered', 'failed', 'planned'],
  delivered: [],
  failed: ['planned', 'in_review'],
}

/** Teslim edildi: incelemeden gelir, CI başarısız ya da çalışıyor olamaz ve en az bir iş bağlı olmalıdır. */
export function checkDeliveryTransition(from: DeliveryStatus, to: DeliveryStatus, ctx: { ci: CiStatus; linkedIssues: number }): Result {
  if (from === to) return ok()
  if (!DEL_NEXT[from].includes(to)) return violation('wrong_stage', `Teslim ${from} durumundan ${to} durumuna geçemez.`)
  if (to === 'delivered') {
    if (ctx.ci === 'failed' || ctx.ci === 'running') return violation('wrong_stage', 'CI sonucu geçmeden teslim edilemez.')
    if (ctx.linkedIssues < 1) return deny('validation_failed', 'Teslime en az bir iş bağlanmalı.', { fields: [{ path: 'issueIds', code: 'required' }] })
  }
  return ok()
}
