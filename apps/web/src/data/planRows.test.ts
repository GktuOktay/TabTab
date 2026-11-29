import { describe, expect, it } from 'vitest'
import { emptyFilter } from '../ui'
import { riskParams } from '../features/dashboard/riskParams'
import { reportParams } from '../features/specs/reportParams'
import { requirementParams } from '../features/questions/requirementParams'
import { deliveryParams } from '../features/work/deliveryParams'
import { planDates } from './planRows'

// WP-18: planlama liste süzgeçlerinin sunucu sorgu parametrelerine çevrilmesi (saf işlevler).

const f = (over: Partial<ReturnType<typeof emptyFilter>> = {}) => ({ ...emptyFilter(), ...over })

describe('planlama liste parametreleri', () => {
  it('risk: seviye, durum, arama, sıralama', () => {
    const p = riskParams(f({ q: ' ağ ', facets: { level: ['Yüksek', 'Düşük'], status: ['open'] } }), { key: 'priority', dir: 'desc' }, ['p1'])
    expect(p).toMatchObject({ project: 'p1', 'f.q': 'ağ', 'f.level': 'high,low', 'f.status': 'open', sort: 'priority:desc' })
    expect(riskParams(f({ facets: { level: ['bilinmez'] } }), null, [])).toBeNull()
  })
  it('rapor: yazar ve yalnız okunmamışlar', () => {
    expect(reportParams(f({ facets: { yazar: ['qa-engineer'] } }), { key: 'name', dir: 'asc' }, [], true)).toMatchObject({ 'f.author': 'qa-engineer', 'f.status': 'unread', sort: 'title:asc' })
  })
  it('ister: durum süzgeci; geçersiz durum boş sonuç', () => {
    expect(requirementParams(f({ facets: { status: ['planned'] } }), null, ['a', 'b'])).toMatchObject({ project: 'a,b', 'f.status': 'planned' })
    expect(requirementParams(f({ facets: { status: ['x'] } }), null, [])).toBeNull()
  })
  it('teslim: müşteri görünümünde CI süzgeci gönderilmez; sıralama updated', () => {
    expect(deliveryParams(f({ facets: { ci: ['failed'], durum: ['delivered'] } }), { key: 'due', dir: 'desc' }, [], false)).toMatchObject({ 'f.ci': 'failed', 'f.status': 'delivered', sort: 'updated:desc' })
    expect(deliveryParams(f({ facets: { ci: ['failed'] } }), null, [], true)?.['f.ci']).toBeUndefined()
  })
  it('tarih süzgeci YYYY-MM-DD', () => {
    expect(planDates({ days: null, from: '2026-01-05', to: '2026-01-09' }, new Date('2026-02-01T00:00:00Z'))).toEqual({ from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), to: '2026-01-09' })
  })
})
