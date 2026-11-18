import { describe, expect, it } from 'vitest'
import { axisScale, axisTicks, labelFits, monthSegments, pxPerDay, thinTicks, toMs, type GanttRange } from './model'

const range = (a: string, b: string): GanttRange => ({ start: toMs(a), end: toMs(b), days: Math.round((toMs(b) - toMs(a)) / 86_400_000) })

describe('zaman ekseni', () => {
  it('ölçeği aralığa göre seçer', () => {
    expect(axisScale(200)).toBe('month')
    expect(axisScale(90)).toBe('week')
    expect(axisScale(20)).toBe('day')
  })
  it('etiketleri en az 72px arayla seyreltir', () => {
    const t = axisTicks(range('2026-01-01', '2026-03-31'), 3, 'day')
    for (let i = 1; i < t.length; i++) expect(t[i].x - t[i - 1].x).toBeGreaterThanOrEqual(72)
    expect(thinTicks([{ ms: 0, x: 0 }, { ms: 1, x: 10 }, { ms: 2, x: 80 }]).map((x) => x.x)).toEqual([0, 80])
  })
  it('ay dilimleri aralığı kapsar', () => {
    const r = range('2026-01-15', '2026-04-10')
    const sum = monthSegments(r, 4).reduce((a, m) => a + m.width, 0)
    expect(Math.round(sum)).toBe(r.days * 4)
  })
  it('gün başına piksel en az 2', () => {
    expect(pxPerDay(900, 'ay')).toBe(10)
    expect(pxPerDay(100, 'ceyrek')).toBe(2)
  })
  it('çubuk etiketi sığmazsa dışarı', () => {
    expect(labelFits('Faz 1 · %50', 40)).toBe(false)
    expect(labelFits('Faz 1 · %50', 200)).toBe(true)
  })
})
