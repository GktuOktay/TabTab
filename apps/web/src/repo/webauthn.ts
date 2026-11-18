import { startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'
import { fail, type Result } from './types'

/** Tarayıcı WebAuthn çağrıları tek yerde; testte `vi.mock` ile değiştirilir. */
export async function webauthnGet(options: Record<string, unknown>): ReturnType<typeof startAuthentication> {
  return startAuthentication({ optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON })
}

export async function webauthnCreate(options: Record<string, unknown>): ReturnType<typeof startRegistration> {
  return startRegistration({ optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON })
}

/** Kullanıcı pencereyi kapattı / zaman aşımı / desteklenmiyor -> Türkçe mesaj. */
export function webauthnError(e: unknown): Result<never> {
  const name = e instanceof Error ? e.name : ''
  if (name === 'NotAllowedError' || name === 'AbortError') return fail('webauthn_cancelled', 'Passkey işlemi iptal edildi ya da zaman aşımına uğradı.')
  if (name === 'InvalidStateError') return fail('webauthn_exists', 'Bu passkey zaten kayıtlı.')
  return fail('webauthn_failed', 'Passkey işlemi tamamlanamadı. Tarayıcınız passkey desteklemeyebilir.')
}
