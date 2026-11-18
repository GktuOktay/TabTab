import { AssertionResponse } from '@tabtab/api-contract'
import { AppError } from '../http/problem.js'
import type { AssertionInput } from '../auth/webauthn.js'

/** Ham `assertion` gövdesini sözleşme biçimine doğrular; biçim dışı `422 assertion_invalid` (alan değerleri hata gövdesine girmez). */
export function parseAssertion(raw: unknown): AssertionInput {
  const r = AssertionResponse.safeParse(raw)
  if (!r.success) throw new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
  return r.data
}

export const assertionMissing = (): AppError => new AppError(403, 'webauthn_required', 'Passkey required', 'This action requires a passkey assertion.')
export const nonceMissing = (): AppError => new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
