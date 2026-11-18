import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { auditHash, canonicalJson, GENESIS_HASH, hashBody, normalizeBody, signChallenge, toHex, approveChallenge, tokenChallenge } from '../src/index.js'

const vectors = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8')) as {
  sha256: Array<{ text: string; hex: string }>
  jcs: Array<{ name: string; input: string; canonical: string }>
}

describe('hashBody (SHA-256)', () => {
  for (const v of vectors.sha256) it(`vektör: ${JSON.stringify(v.text)}`, () => expect(hashBody(v.text)).toBe(v.hex))
  it('64 küçük harf hex; metni değiştirmez', () => {
    expect(hashBody('a')).toMatch(/^[0-9a-f]{64}$/)
    expect(hashBody('a')).not.toBe(hashBody('b'))
    expect(hashBody('a\r\nb')).not.toBe(hashBody('a\nb')) // normalleştirme hashBody'nin işi değil
  })
})

describe('normalizeBody (K-32 depolama biçimi)', () => {
  it('NFC ve \\n', () => {
    expect(normalizeBody('é\r\nx\ry')).toBe('é\nx\ny')
    expect(hashBody(normalizeBody('é'))).toBe(hashBody('é'))
  })
})

describe('canonicalJson (RFC 8785)', () => {
  for (const v of vectors.jcs) it(v.name, () => expect(canonicalJson(JSON.parse(v.input))).toBe(v.canonical))
  it('undefined alanı atlanır, dizgeler değişmez, geçersiz sayı hata', () => {
    expect(canonicalJson({ a: undefined, b: 'é' })).toBe('{"b":"é"}')
    expect(() => canonicalJson({ a: NaN })).toThrow()
    expect(canonicalJson(-0)).toBe('0')
  })
})

describe('challenge', () => {
  const base = { specId: 'spec-0001', versionN: 3, bodyHash: 'ab'.repeat(32), nonce: 'n1' }
  it('belirlenimli, 32 bayt; her alan sonucu değiştirir', () => {
    const c = signChallenge(base)
    expect(c).toHaveLength(32)
    expect(toHex(signChallenge(base))).toBe(toHex(c))
    expect(toHex(signChallenge({ ...base, versionN: 4 }))).not.toBe(toHex(c))
    expect(toHex(signChallenge({ ...base, nonce: 'n2' }))).not.toBe(toHex(c))
    expect(toHex(signChallenge({ ...base, bodyHash: 'cd'.repeat(32) }))).not.toBe(toHex(c))
  })
  it('imza challenge = sha256("tabtab-sign-v1" \\x1f specId \\x1f 3 \\x1f bodyHash \\x1f nonce)', () => {
    expect(toHex(signChallenge(base))).toBe(hashBody(['tabtab-sign-v1', 'spec-0001', '3', base.bodyHash, 'n1'].join('\x1f')))
  })
  it('alan sınırı kayması: ayraç sayesinde farklı bölünme farklı challenge', () => {
    expect(toHex(signChallenge({ ...base, specId: 'a', nonce: 'bc' }))).not.toBe(toHex(signChallenge({ ...base, specId: 'ab', nonce: 'c' })))
  })
  it('zarf ve token challenge farklı önek taşır', () => {
    const a = approveChallenge({ approvalId: 'x', type: 'push', decision: 'approved', projectId: 'p', specId: null, action: 'a', impact: 'i', reversible: true, evidence: [], nonce: 'n' })
    const t = tokenChallenge({ agentId: 'x', scopes: ['read'], projects: '*', ttlDays: 30, nonce: 'n' })
    expect(toHex(a)).not.toBe(toHex(t))
    expect(approveChallenge({ approvalId: 'x', type: 'push', decision: 'rejected', projectId: 'p', specId: null, action: 'a', impact: 'i', reversible: true, evidence: [], nonce: 'n' })).not.toEqual(a)
  })
})

describe('auditHash', () => {
  it('zincir: aynı olay farklı prev ile farklı; anahtar sırası etkisiz', () => {
    const e1 = auditHash(GENESIS_HASH, { a: 1, b: 2 })
    expect(e1).toBe(auditHash(GENESIS_HASH, { b: 2, a: 1 }))
    expect(auditHash(e1, { a: 1, b: 2 })).not.toBe(e1)
    expect(GENESIS_HASH).toHaveLength(64)
  })
})
