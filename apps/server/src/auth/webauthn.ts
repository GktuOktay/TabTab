import { createHash } from 'node:crypto'
import type { AssertionResponse, AttestationResponse } from '@tabtab/api-contract'
import type { z } from 'zod'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'

// WebAuthn doğrulama sarmalayıcısı (spec-0001 §10, §20.11, B-16, KC-6). `@simplewebauthn/server` kriptografiyi yapar;
// burası politikayı sabitler: attestation 'none', UV zorunlu, residentKey zorunlu, `clientData.type`, `crossOrigin`,
// origin, rpId ve signCount kuralı (kayıtlı 0 ve gelen 0 kabul; aksi halde artış şart).

/** API sözleşmesindeki (zod) biçimler; kütüphane JSON tiplerine `toLib*` ile çevrilir. */
export type AssertionInput = z.infer<typeof AssertionResponse>
export type AttestationInput = z.infer<typeof AttestationResponse>

const toLibAssertion = (a: AssertionInput): AuthenticationResponseJSON => ({
  id: a.id,
  rawId: a.rawId,
  type: a.type,
  response: { clientDataJSON: a.response.clientDataJSON, authenticatorData: a.response.authenticatorData, signature: a.response.signature, ...(a.response.userHandle ? { userHandle: a.response.userHandle } : {}) },
  clientExtensionResults: a.clientExtensionResults ?? {},
  ...(a.authenticatorAttachment ? { authenticatorAttachment: a.authenticatorAttachment as AuthenticationResponseJSON['authenticatorAttachment'] } : {}),
})

const toLibAttestation = (a: AttestationInput): RegistrationResponseJSON => ({
  id: a.id,
  rawId: a.rawId,
  type: a.type,
  response: { clientDataJSON: a.response.clientDataJSON, attestationObject: a.response.attestationObject, ...(a.response.transports ? { transports: a.response.transports as never } : {}) },
  clientExtensionResults: a.clientExtensionResults ?? {},
  ...(a.authenticatorAttachment ? { authenticatorAttachment: a.authenticatorAttachment as RegistrationResponseJSON['authenticatorAttachment'] } : {}),
})

export class AssertionError extends Error {
  constructor(
    readonly kind: 'invalid' | 'sign_count',
    message: string,
    /** Yalnız `sign_count`: kayıtlı ve gelen sayaç (log/bildirim için). */
    readonly detail?: { stored: number; received: number },
  ) {
    super(message)
    this.name = 'AssertionError'
  }
}

/** CEO tek kullanıcı: tüm passkey'ler aynı kullanıcı tutamacını taşır (rpId + userHandle çifti tek hesap). */
export const USER_HANDLE = createHash('sha256').update('tabtab:user:ceo').digest()

export interface StoredCredential {
  id: string
  publicKey: Buffer
  signCount: number
  transports: string[]
}

export interface RegisteredCredential {
  id: string
  publicKey: Buffer
  signCount: number
  transports: string[]
  aaguid: string
}

export interface WebAuthnConfig {
  rpId: string
  origin: string
  rpName?: string
}

interface ClientData {
  type?: unknown
  crossOrigin?: unknown
  origin?: unknown
  challenge?: unknown
}

function decodeClientData(b64: string): ClientData {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'))
    if (parsed === null || typeof parsed !== 'object') throw new Error('not an object')
    return parsed as ClientData
  } catch {
    throw new AssertionError('invalid', 'clientDataJSON çözülemedi')
  }
}

export class WebAuthn {
  constructor(private readonly cfg: WebAuthnConfig) {}

  /** B-16 ön kontrolü: `type`, `crossOrigin=false`, `origin`. Kütüphane Safari'de `topOrigin` yokken `crossOrigin`'i geçirir; burada kesin red. */
  private precheck(clientDataJSON: string, type: 'webauthn.create' | 'webauthn.get'): ClientData {
    const cd = decodeClientData(clientDataJSON)
    if (cd.type !== type) throw new AssertionError('invalid', `clientData.type ${String(cd.type)} beklenen ${type} değil`)
    if (cd.crossOrigin === true) throw new AssertionError('invalid', 'crossOrigin=true reddedildi')
    if (cd.origin !== this.cfg.origin) throw new AssertionError('invalid', 'origin eşleşmiyor')
    return cd
  }

  registrationOptions(i: { challenge: Uint8Array; displayName: string; excludeIds: string[] }): Promise<PublicKeyCredentialCreationOptionsJSON> {
    return generateRegistrationOptions({
      rpName: this.cfg.rpName ?? 'TabTab',
      rpID: this.cfg.rpId,
      userName: 'ceo',
      userDisplayName: i.displayName,
      userID: new Uint8Array(USER_HANDLE),
      challenge: i.challenge as Uint8Array<ArrayBuffer>,
      timeout: 120_000,
      attestationType: 'none',
      excludeCredentials: i.excludeIds.map((id) => ({ id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    })
  }

  authenticationOptions(i: { challenge: Uint8Array; allowIds?: string[] }): Promise<PublicKeyCredentialRequestOptionsJSON> {
    return generateAuthenticationOptions({
      rpID: this.cfg.rpId,
      challenge: i.challenge as Uint8Array<ArrayBuffer>,
      timeout: 120_000,
      userVerification: 'required',
      ...(i.allowIds && i.allowIds.length > 0 ? { allowCredentials: i.allowIds.map((id) => ({ id })) } : {}),
    })
  }

  async verifyRegistration(input: AttestationInput, expectedChallenge: string): Promise<RegisteredCredential> {
    const response = toLibAttestation(input)
    this.precheck(response.response.clientDataJSON, 'webauthn.create')
    let result
    try {
      result = await verifyRegistrationResponse({
        response,
        expectedChallenge,
        expectedOrigin: this.cfg.origin,
        expectedRPID: this.cfg.rpId,
        expectedType: 'webauthn.create',
        requireUserPresence: true,
        requireUserVerification: true,
      })
    } catch (e) {
      throw new AssertionError('invalid', (e as Error).message)
    }
    if (!result.verified) throw new AssertionError('invalid', 'attestation doğrulanamadı')
    const c = result.registrationInfo.credential
    return {
      id: c.id,
      publicKey: Buffer.from(c.publicKey),
      signCount: c.counter,
      transports: c.transports ?? response.response.transports ?? [],
      aaguid: result.registrationInfo.aaguid,
    }
  }

  /**
   * Assertion doğrulaması. `expectedChallenge` base64url metindir. Kütüphaneye kayıtlı sayaç olarak 0 verilir ki sayaç
   * kuralını imza doğrulandıktan SONRA biz uygulayalım (geçersiz imza sayaç bilgisi sızdırmaz; kural §20.11:
   * kayıtlı 0 ve gelen 0 kabul, aksi halde gelen > kayıtlı).
   */
  async verifyAssertion(input: AssertionInput, expectedChallenge: string, credential: StoredCredential): Promise<{ newCounter: number }> {
    const response = toLibAssertion(input)
    this.precheck(response.response.clientDataJSON, 'webauthn.get')
    if (response.id !== credential.id) throw new AssertionError('invalid', 'credential id eşleşmiyor')
    let result
    try {
      result = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: this.cfg.origin,
        expectedRPID: this.cfg.rpId,
        expectedType: 'webauthn.get',
        requireUserVerification: true,
        credential: { id: credential.id, publicKey: new Uint8Array(credential.publicKey), counter: 0, transports: credential.transports },
      })
    } catch (e) {
      throw new AssertionError('invalid', (e as Error).message)
    }
    if (!result.verified) throw new AssertionError('invalid', 'imza doğrulanamadı')
    const received = result.authenticationInfo.newCounter
    const stored = credential.signCount
    if ((stored > 0 || received > 0) && received <= stored) {
      throw new AssertionError('sign_count', 'signCount artmadı', { stored, received })
    }
    return { newCounter: received }
  }
}

