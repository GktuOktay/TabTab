import { describe, expect, it } from 'vitest'
import { AssertionResponse, AttestationResponse } from '../src/index.js'

const a = (n: number) => 'A'.repeat(n)
const nonce = a(32)
const base = { id: a(43), rawId: a(43), type: 'public-key' as const }
const ok = (r: Record<string, unknown>) => AssertionResponse.safeParse({ ...base, response: { clientDataJSON: a(200), authenticatorData: a(50), signature: a(96), ...r } }).success

describe('WebAuthn alan sınırları', () => {
  it('gerçekçi ES256 yükü geçer; userHandle null kabul', () => {
    expect(ok({})).toBe(true)
    expect(ok({ userHandle: null })).toBe(true)
    expect(nonce.length).toBe(32)
  })
  it('signature: RSA-8192 (1366) geçer, 1367 reddedilir', () => {
    expect(ok({ signature: a(683) })).toBe(true)
    expect(ok({ signature: a(1366) })).toBe(true)
    expect(ok({ signature: a(1367) })).toBe(false)
  })
  it('clientDataJSON ve authenticatorData: 2048 geçer, 2049 reddedilir', () => {
    for (const k of ['clientDataJSON', 'authenticatorData']) {
      expect(ok({ [k]: a(2048) })).toBe(true)
      expect(ok({ [k]: a(2049) })).toBe(false)
    }
  })
  it('userHandle: 256 geçer, 257 reddedilir', () => {
    expect(ok({ userHandle: a(256) })).toBe(true)
    expect(ok({ userHandle: a(257) })).toBe(false)
  })
  it('id/rawId: 1364 geçer, 1365 reddedilir (assertion ve attestation)', () => {
    const r = { clientDataJSON: a(200), authenticatorData: a(50), signature: a(96) }
    expect(AssertionResponse.safeParse({ ...base, id: a(1364), rawId: a(1364), response: r }).success).toBe(true)
    expect(AssertionResponse.safeParse({ ...base, id: a(1365), response: r }).success).toBe(false)
    const att = { clientDataJSON: a(200), attestationObject: a(400) }
    expect(AttestationResponse.safeParse({ ...base, id: a(1364), response: att }).success).toBe(true)
    expect(AttestationResponse.safeParse({ ...base, rawId: a(1365), response: att }).success).toBe(false)
  })
  it('bilinmeyen alan ve base64url dışı karakter reddedilir', () => {
    expect(ok({ extra: 1 })).toBe(false)
    expect(ok({ signature: 'ab+/=' })).toBe(false)
  })
})
