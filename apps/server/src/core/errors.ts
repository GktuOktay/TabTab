import { type Deny, type Result, type RuleSub } from '@tabtab/domain'
import { AppError, denyToError } from '../http/problem.js'

// Servis katmanı hata yardımcıları (§20.6). Hata gövdesi değer taşımaz: alan hatalarında yalnız yol ve kod.

export const notFound = (): AppError => new AppError(404, 'not_found', 'Not found', 'The resource does not exist.')

export interface FieldErr {
  path: string
  code: string
}

export const validation = (...fields: FieldErr[]): AppError =>
  new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors: fields.map((f) => ({ path: f.path, message: f.code })) })

export const ruleViolation = (sub: RuleSub, detail: string): AppError => new AppError(409, 'rule_violation', 'Rule violation', detail, { subcode: sub })

export const forbidden = (code: 'agent_not_allowed' | 'scope_missing', detail: string): AppError => new AppError(403, code, 'Forbidden', detail)

/** Domain sonucunu açar: red ise HTTP hatası fırlatır. */
export function unwrap<T extends object>(r: Result<T>): Extract<Result<T>, { ok: true }> {
  if (!r.ok) throw denyToError(r)
  return r
}

/** `AppError` -> domain `Deny` (toplu sonuçlar ve denetim sınıflandırması için). */
export function errorToDeny(e: AppError): Deny {
  const sub = typeof e.extra.subcode === 'string' ? (e.extra.subcode as RuleSub) : undefined
  const fields = Array.isArray(e.extra.errors) ? (e.extra.errors as Array<{ path: string; message: string }>).map((f) => ({ path: f.path, code: f.message })) : undefined
  return { ok: false, status: e.status, code: e.code as Deny['code'], reason: e.detail, ...(sub ? { sub } : {}), ...(fields?.length ? { fields } : {}) }
}
