import { describe, expect, it } from 'vitest'
import { CODE_WORDS, WORD_COUNT, codeHash, generateCode, normalizeCode, wordList } from '../../src/auth/words.js'

describe('kayıt kodu (B-13, §11.3)', () => {
  it('65 536 benzersiz kelime = 16 bit; 8 kelime = 128 bit', () => {
    expect(new Set(wordList()).size).toBe(WORD_COUNT)
    expect(WORD_COUNT).toBe(65536)
    expect(CODE_WORDS * Math.log2(WORD_COUNT)).toBe(128)
  })

  it('üretilen kod 8 kelime, kanonik biçime döner; büyük harf ve boşluk serbest', () => {
    const c = generateCode()
    expect(c.split('-')).toHaveLength(8)
    expect(normalizeCode(c)).toBe(c)
    expect(normalizeCode(c.toUpperCase().replaceAll('-', '  '))).toBe(c)
  })

  it('Türkçe klavyeden büyük İ ile yazılan kod kabul edilir', () => {
    const c = 'balden-kimor-zenal-hasur-pelen-dikon-fumer-gasis'
    expect(normalizeCode(c)).toBe(c)
    expect(normalizeCode(c.toLocaleUpperCase('tr-TR'))).toBe(c)
  })

  it('eksik, fazla ya da bilinmeyen kelime reddedilir', () => {
    const c = generateCode().split('-')
    expect(normalizeCode(c.slice(0, 7).join('-'))).toBeNull()
    expect(normalizeCode([...c, 'balden'].join('-'))).toBeNull()
    expect(normalizeCode([...c.slice(0, 7), 'zzzzzz'].join('-'))).toBeNull()
    expect(normalizeCode('')).toBeNull()
  })

  it('kodlar çakışmaz ve özet kanoniktir', () => {
    const s = new Set(Array.from({ length: 200 }, () => generateCode()))
    expect(s.size).toBe(200)
    const c = generateCode()
    expect(codeHash(c)).toMatch(/^[0-9a-f]{64}$/)
    expect(codeHash(c)).not.toContain(c)
  })
})
