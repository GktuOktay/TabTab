import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAwaitingSpecs } from './specCount'

const seen = vi.hoisted(() => ({ customer: false, params: [] as unknown[] }))
vi.mock('../repo', async (orig) => ({ ...(await orig<object>()), DATA_SOURCE: 'http' }))
vi.mock('./records', () => ({ useCustomerView: () => seen.customer }))
vi.mock('./pages', () => ({
  useServerList: (_list: string, params: unknown) => {
    seen.params.push(params)
    return { total: 3 }
  },
}))

describe('imza bekleyen sayacı (http)', () => {
  it.each([
    ['CEO görünümü', false, 'tabtab'],
    ['müşteri görünümü', true, undefined],
  ])('%s: imza kaynağı süzgeci', (_name, customer, signatureSource) => {
    seen.customer = customer
    expect(renderHook(() => useAwaitingSpecs(['sr'])).result.current).toBe(3)
    expect(seen.params.at(-1)).toEqual({ 'f.status': 'awaiting_signature', signatureSource, project: undefined })
  })
})
