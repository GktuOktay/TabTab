import { describe, expect, it } from 'vitest'
import { isSortKey, midKey } from '../src/index.js'

describe('midKey (kesirli dizin)', () => {
  it('iki anahtar arasında sıralı anahtar üretir', () => {
    const k = midKey('000000015', '000000025')
    expect('000000015' < k && k < '000000025').toBe(true)
    expect(isSortKey(k)).toBe(true)
  })
  it('sınırsız uçlar: başa ve sona ekler', () => {
    expect(midKey('', '000000015') < '000000015').toBe(true)
    expect(midKey('000000015', '') > '000000015').toBe(true)
    expect(isSortKey(midKey('', ''))).toBe(true)
  })
  it('ardışık anahtarlar arasına 200 kez eklense de sıra bozulmaz', () => {
    let lo = '000000015'
    const hi = '000000025'
    for (let n = 0; n < 200; n++) {
      const k = midKey(lo, hi)
      expect(lo < k && k < hi && isSortKey(k)).toBe(true)
      lo = k
    }
    let h = '000000025'
    for (let n = 0; n < 200; n++) {
      const k = midKey('000000015', h)
      expect('000000015' < k && k < h && isSortKey(k)).toBe(true)
      h = k
    }
  })
  it('a >= b hatadır', () => {
    expect(() => midKey('b', 'a')).toThrow()
    expect(() => midKey('a', 'a')).toThrow()
  })
})
