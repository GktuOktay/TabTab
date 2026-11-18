import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import { isoCBOR } from '@simplewebauthn/server/helpers'
import type { AssertionInput, AttestationInput } from '../../src/auth/webauthn.js'

// Yazılım WebAuthn authenticator'ı (ES256, attestation 'none'): gerçek CBOR/COSE/DER biçimi üretir, böylece
// @simplewebauthn/server doğrulaması uçtan uca sınanır. Sayaç davranışı ve clientData sapmaları ayarlanabilir.

const FLAG_UP = 0x01
const FLAG_UV = 0x04
const FLAG_AT = 0x40
const FLAG_BE = 0x08
const FLAG_BS = 0x10

export interface FakeOptions {
  rpId?: string
  origin?: string
  /** `zero`: senkron passkey gibi hep 0; `increment`: her assertion'da +1. */
  counter?: 'zero' | 'increment'
}

export interface ClientDataOverrides {
  type?: string
  origin?: string
  crossOrigin?: boolean
  /** UV bayrağını kapat. */
  noUv?: boolean
  /** Challenge yerine bunu yaz. */
  challenge?: string
}

export class FakeAuthenticator {
  readonly credentialId = randomBytes(32)
  private readonly privateKey: KeyObject
  private readonly x: Buffer
  private readonly y: Buffer
  counter = 0
  readonly rpId: string
  readonly origin: string
  private readonly mode: 'zero' | 'increment'

  constructor(opts: FakeOptions = {}) {
    this.rpId = opts.rpId ?? 'tabtab.home.arpa'
    this.origin = opts.origin ?? 'https://tabtab.home.arpa'
    this.mode = opts.counter ?? 'zero'
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    this.privateKey = privateKey
    const jwk = publicKey.export({ format: 'jwk' })
    this.x = Buffer.from(jwk.x!, 'base64url')
    this.y = Buffer.from(jwk.y!, 'base64url')
  }

  get id(): string {
    return this.credentialId.toString('base64url')
  }

  private rpIdHash(): Buffer {
    return createHash('sha256').update(this.rpId).digest()
  }

  private clientData(type: string, challenge: string, o: ClientDataOverrides): Buffer {
    return Buffer.from(JSON.stringify({ type: o.type ?? type, challenge: o.challenge ?? challenge, origin: o.origin ?? this.origin, crossOrigin: o.crossOrigin ?? false }))
  }

  attestation(challenge: string, o: ClientDataOverrides = {}): AttestationInput {
    const cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(this.x)],
        [-3, new Uint8Array(this.y)],
      ]),
    )
    const counter = Buffer.alloc(4)
    const credLen = Buffer.alloc(2)
    credLen.writeUInt16BE(this.credentialId.length)
    const flags = FLAG_UP | (o.noUv ? 0 : FLAG_UV) | FLAG_AT | FLAG_BE | FLAG_BS
    const authData = Buffer.concat([this.rpIdHash(), Buffer.from([flags]), counter, Buffer.alloc(16), credLen, this.credentialId, Buffer.from(cose)])
    const attestationObject = Buffer.from(isoCBOR.encode(new Map<string, string | Uint8Array | Map<string, never>>([['fmt', 'none'], ['attStmt', new Map<string, never>()], ['authData', new Uint8Array(authData)]])))
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: { clientDataJSON: this.clientData('webauthn.create', challenge, o).toString('base64url'), attestationObject: attestationObject.toString('base64url'), transports: ['internal'] },
      clientExtensionResults: {},
    }
  }

  assertion(challenge: string, o: ClientDataOverrides & { counter?: number } = {}): AssertionInput {
    if (o.counter !== undefined) this.counter = o.counter
    else if (this.mode === 'increment') this.counter++
    const counter = Buffer.alloc(4)
    counter.writeUInt32BE(this.counter)
    const flags = FLAG_UP | (o.noUv ? 0 : FLAG_UV) | FLAG_BE | FLAG_BS
    const authData = Buffer.concat([this.rpIdHash(), Buffer.from([flags]), counter])
    const cd = this.clientData('webauthn.get', challenge, o)
    const sign = createSign('sha256')
    sign.update(Buffer.concat([authData, createHash('sha256').update(cd).digest()]))
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: { clientDataJSON: cd.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: sign.sign(this.privateKey).toString('base64url'), userHandle: null },
      clientExtensionResults: {},
    }
  }
}
