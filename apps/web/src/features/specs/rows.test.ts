import { describe, expect, it } from 'vitest'
import type { Spec, SignatureSourced } from '@tabtab/domain'
import { applyFilter } from '../../ui'
import { SPEC_FILTER, specParams } from './rows'

const spec = (id: string, signatureSource?: 'tabtab' | 'git') => ({ id, status: 'awaiting_signature', key: id, title: id, findings: [], signatureSource }) as unknown as Spec & SignatureSourced
const EMPTY_FILTER = { q: '', facets: {}, days: null, from: '', to: '', quick: [] as string[], conditions: [] }
const imza = { ...EMPTY_FILTER, quick: ['imza'] }
const SORT = { key: 'updated', dir: 'desc' } as const

describe('imza hızlı süzgeci', () => {
  it('git kaynaklı spec süzgece girmez; alan yoksa tabtab', () => {
    expect(applyFilter([spec('a'), spec('b', 'tabtab'), spec('c', 'git')], imza, SPEC_FILTER).map((s) => s.id)).toEqual(['a', 'b'])
  })

  it('sunucu sorgusu yalnız CEO oturumunda signatureSource gönderir', () => {
    expect(specParams(imza, SORT, [])?.signatureSource).toBe('tabtab')
    expect(specParams(imza, SORT, [], undefined, true)?.signatureSource).toBeUndefined()
    expect(specParams(EMPTY_FILTER, SORT, [])?.signatureSource).toBeUndefined()
  })
})
