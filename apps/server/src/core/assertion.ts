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

/** Adım-yukarı kanıtı (ADR-0008): oturum (varsayılan) ya da isteğe bağlı passkey assertion'ı. */
export type StepProof = { method: 'session' } | { method: 'passkey'; credentialId: string; assertion: AssertionInput }

/**
 * Yüksek etkili CEO eylemleri oturumla yapılır; assertion gönderilmişse doğrulanır (passkey yolu çalışmaya devam eder).
 * `require` (politika kipi `webauthn`) true ise assertion yokluğu `403 webauthn_required`. Ajan zaten yetki matrisinde elenir.
 */
export async function proveStep(o: {
  require: boolean
  assertion: unknown
  nonce: string | undefined
  verify: (assertion: AssertionInput, nonce: string) => Promise<{ credentialId: string }>
}): Promise<StepProof> {
  if (o.assertion === undefined) {
    if (o.require) throw assertionMissing()
    return { method: 'session' }
  }
  if (o.nonce === undefined) throw nonceMissing()
  const assertion = parseAssertion(o.assertion)
  const { credentialId } = await o.verify(assertion, o.nonce)
  return { method: 'passkey', credentialId, assertion }
}
