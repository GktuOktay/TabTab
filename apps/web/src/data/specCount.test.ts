import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../mocks/store'
import { useAwaitingSpecs } from './specCount'

const count = () => renderHook(() => useAwaitingSpecs(['sr'])).result.current
const source = (signatureSource: 'tabtab' | 'git' | undefined) =>
  useStore.setState((s) => ({ specs: s.specs.map((x) => (x.id === 'spec-0004' ? { ...x, status: 'awaiting_signature' as const, signatureSource } : x)) }))

beforeEach(() => useStore.getState().resetMock())

describe('imza bekleyen sayacı', () => {
  it('git kaynaklı projenin spec\'i sayılmaz; alan yoksa tabtab sayılır', () => {
    source(undefined)
    const all = count()
    source('tabtab')
    expect(count()).toBe(all)
    source('git')
    expect(count()).toBe(all - 1)
  })
})
