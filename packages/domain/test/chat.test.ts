import { describe, expect, it } from 'vitest'
import { CHAT_TEXT_MAX, extractKeyCandidates, extractMentions, sanitizeChatText, validateChatText } from '../src/index.js'

describe('sohbet arındırma (K-41, KA-37)', () => {
  it('gizli ve bidi karakterleri çıkarır, satır sonlarını korur', () => {
    expect(sanitizeChatText('a\u200Bb\u202Ec\u0000d\r\ne\tf')).toBe('abcd\ne\tf')
  })
  it('ham HTML başlangıcını etkisizleştirir, kod tipi yazımına dokunmaz', () => {
    expect(sanitizeChatText('<script>alert(1)</script>')).toBe('&lt;script>alert(1)&lt;/script>')
    expect(sanitizeChatText('<!-- x --> <?php')).toBe('&lt;!-- x --> &lt;?php')
    expect(sanitizeChatText('a < b ve 3<4')).toBe('a < b ve 3<4')
    expect(sanitizeChatText('x: Array<string>')).toBe('x: Array&lt;string>')
  })
  it('NFC ve kırpma', () => {
    expect(sanitizeChatText('  é  ')).toBe('é')
  })
  it('boş ve aşırı uzun metin reddedilir', () => {
    expect(validateChatText(' \u200B ')).toMatchObject({ ok: false, status: 422, code: 'validation_failed' })
    expect(validateChatText('x'.repeat(CHAT_TEXT_MAX))).toMatchObject({ ok: true })
    expect(validateChatText('x'.repeat(CHAT_TEXT_MAX + 1))).toMatchObject({ ok: false, status: 422 })
  })
})

describe('bahis ve bağ çıkarımı (K-42)', () => {
  const known = new Set(['backend-engineer', 'spec-critic'])
  it('yalnız bilinen ajan bahisleri', () => {
    expect(extractMentions('selam @backend-engineer ve @nobody, (@spec-critic) bak @backend-engineer', known)).toEqual(['backend-engineer', 'spec-critic'])
    expect(extractMentions('mail a@backend-engineer', known)).toEqual([])
  })
  it('anahtar adayları', () => {
    expect(extractKeyCandidates('SR-12 SR-S3 SR-D1, SR-B4; SR-ONY2 ve spec-0003. foo-1x SR-12')).toEqual(['SR-12', 'SR-S3', 'SR-D1', 'SR-B4', 'SR-ONY2', 'spec-0003'])
    expect(extractKeyCandidates('x-SR-12 ve a')).toEqual([])
    expect(extractKeyCandidates('#SR-12 ve SR-DOK3, SR-D1')).toEqual(['SR-12', 'SR-DOK3', 'SR-D1'])
  })
})
