import { describe, expect, it } from 'vitest'
import { isValidCron, nextRun, parseCron } from '../src/index.js'

const at = (s: string) => new Date(s)
const iso = (d: Date | null) => d?.toISOString() ?? null

describe('cron (K-47, KA-42)', () => {
  it('geçerli ve geçersiz ifadeler', () => {
    for (const ok of ['* * * * *', '*/15 * * * *', '0 9 * * 1-5', '0,30 8-18/2 1 1 *', '5 4 * * 7']) expect(isValidCron(ok), ok).toBe(true)
    for (const bad of ['', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '*/0 * * * *', '5-1 * * * *', 'a b c d e', '* * 0 * *', '* * * 13 *']) expect(isValidCron(bad), bad).toBe(false)
  })

  it('adım, liste ve aralık alanları genişler', () => {
    const c = parseCron('*/20 8-10 * * *')!
    expect([...c.minute]).toEqual([0, 20, 40])
    expect([...c.hour]).toEqual([8, 9, 10])
    expect([...parseCron('0 0 * * 7')!.dow]).toEqual([0])
  })

  it('nextRun kesin sonrayı verir', () => {
    expect(iso(nextRun('*/15 * * * *', at('2026-11-18T10:00:00Z')))).toBe('2026-11-18T10:15:00.000Z')
    expect(iso(nextRun('*/15 * * * *', at('2026-11-18T10:07:30Z')))).toBe('2026-11-18T10:15:00.000Z')
    expect(iso(nextRun('0 9 * * *', at('2026-11-18T09:00:00Z')))).toBe('2026-11-19T09:00:00.000Z')
  })

  it('gün ve ay sınırlarını geçer', () => {
    expect(iso(nextRun('30 23 31 * *', at('2026-11-18T00:00:00Z')))).toBe('2026-12-31T23:30:00.000Z')
    expect(iso(nextRun('0 0 1 1 *', at('2026-11-18T00:00:00Z')))).toBe('2027-01-01T00:00:00.000Z')
    expect(iso(nextRun('0 0 29 2 *', at('2026-03-01T00:00:00Z')))).toBe('2028-02-29T00:00:00.000Z')
  })

  it('haftanın günü: 2026-11-18 Çarşamba; hafta içi 09:00', () => {
    expect(iso(nextRun('0 9 * * 1-5', at('2026-11-20T09:00:00Z')))).toBe('2026-11-23T09:00:00.000Z') // Cuma -> Pazartesi
    expect(iso(nextRun('0 9 * * 0', at('2026-11-18T12:00:00Z')))).toBe('2026-11-22T09:00:00.000Z') // Pazar
  })

  it('gün ve haftanın günü birlikte kısıtlıysa VEYA', () => {
    // her ayın 1'i ya da Pazartesi: 2026-11-18'den sonra ilk eşleşme Pzt 23 Kasım
    expect(iso(nextRun('0 0 1 * 1', at('2026-11-18T00:00:00Z')))).toBe('2026-11-23T00:00:00.000Z')
  })

  it('olmayan tarih null; geçersiz ifade null', () => {
    expect(nextRun('0 0 31 2 *', at('2026-01-01T00:00:00Z'))).toBeNull()
    expect(nextRun('nonsense', at('2026-01-01T00:00:00Z'))).toBeNull()
  })
})
