import { describe, expect, it } from 'vitest'
import { PROJECT_COLORS } from '../mocks/projects'
import { contrastRatio, parseHex, readableTextOn } from './contrast'

describe('contrast', () => {
  it('hex çözümler (kısa ve uzun biçim)', () => {
    expect(parseHex('#fff')).toEqual([255, 255, 255])
    expect(parseHex('#0C66E4')).toEqual([12, 102, 228])
    expect(parseHex('red')).toBeNull()
  })

  it('bilinen oranları doğru hesaplar', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5)
  })

  it('her proje rengi için seçilen metin rengi en az 4.5:1 sağlar', () => {
    for (const bg of PROJECT_COLORS) {
      const fg = readableTextOn(bg)
      expect(contrastRatio(bg, fg), `${bg} / ${fg}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('orta parlaklıktaki zeminde de (beyaz ya da siyah) 4.5:1 sağlar', () => {
    // Orta gri: beyaz da siyah da tek başına zayıf kalabilen bölge.
    for (let v = 0; v <= 255; v += 1) {
      const c = v.toString(16).padStart(2, '0')
      const hex = `#${c}${c}${c}`
      const fg = readableTextOn(hex)
      expect(contrastRatio(hex, fg)!, hex).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('çözümlenemeyen renkte beyaz döner', () => {
    expect(readableTextOn('not-a-color')).toBe('#ffffff')
  })
})
