/**
 * Kural sonucu ve hata kodları (spec-0001 §7.2, §20.6). Her red `{ ok:false, status, code, reason }` döner;
 * API bunu problem+json'a, MCP araç hatasına çevirir, servis `denied` denetim satırı yazar (§20.5).
 */

import type { QuestionRuleCode } from './types.js'

/** §20.6'daki kod → HTTP durumu. `rule_violation` alt koduyla birlikte kullanılır (`sub`). */
export const ERROR_STATUS = {
  bad_request: 400,
  ambiguous_auth: 400,
  bad_cursor: 400,
  unauthenticated: 401,
  forbidden: 403,
  agent_not_allowed: 403,
  scope_missing: 403,
  self_review: 403,
  self_review_token: 403,
  webauthn_required: 403,
  customer_view_readonly: 403,
  csrf: 403,
  origin: 403,
  not_found: 404,
  rule_violation: 409,
  version_conflict: 409,
  idempotency_in_flight: 409,
  idempotent_replay_secret: 409,
  enroll_used: 409,
  precondition_failed: 412,
  unsupported_media_type: 415,
  validation_failed: 422,
  hidden_characters: 422,
  ambiguous_key: 422,
  idempotency_mismatch: 422,
  assertion_invalid: 422,
  precondition_required: 428,
  idempotency_required: 428,
  rate_limited: 429,
  maintenance: 503,
  not_ready: 503,
  write_busy: 503,
} as const

export type ErrorCode = keyof typeof ERROR_STATUS

/** `409 rule_violation` alt kodları (§20.6); soru kuralı kodları `422 validation_failed` ile gelir (spec-0042). */
export type RuleSub =
  | 'spec_unsigned'
  | 'gates_pending'
  | 'open_findings'
  | 'wrong_stage'
  | 'already_signed'
  | 'approval_stale'
  | 'question_closed'
  | 'decision_not_accepted'
  | 'same_body'
  | 'cycle_in_parent'
  | 'last_credential'
  | 'too_many_pending'
  | 'claim_conflict'
  | 'claim_limit'
  | 'claim_unavailable'
  | 'lease_expired'
  | 'project_archived'
  | 'signature_source_git'
  | 'signature_source_pending'
  | 'dependency_open'
  | 'cycle_in_dependency'
  | 'dependency_protected'
  | 'verify_cmd_protected'
  | QuestionRuleCode

/** Alan hatası: değer yok, yalnız yol ve kod (denetim `payload_json` için güvenli). */
export interface FieldIssue {
  path: string
  code: string
}

export interface Deny {
  ok: false
  status: number
  code: ErrorCode
  /** `rule_violation` için ayrıntılı kod. */
  sub?: RuleSub
  /** İnsan okur gerekçe (arayüz ve denetim özeti). */
  reason: string
  fields?: FieldIssue[]
}

export type Ok<T = object> = { ok: true } & T
export type Result<T = object> = Ok<T> | Deny

export function deny(code: ErrorCode, reason: string, extra: { sub?: RuleSub; fields?: FieldIssue[] } = {}): Deny {
  return { ok: false, status: ERROR_STATUS[code], code, reason, ...extra }
}

export const violation = (sub: RuleSub, reason: string): Deny => deny('rule_violation', reason, { sub })
export const ok = <T extends object>(v: T = {} as T): Ok<T> => ({ ok: true, ...v })

/** İstemciye gösterilecek kısa kod: `rule_violation` için alt kod, yoksa kodun kendisi. */
export const publicCode = (d: Deny): string => d.sub ?? d.code
