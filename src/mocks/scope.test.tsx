import { act, renderHook } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { useScope, useScopeSync, useScopedRecords, useScopedTo } from './scope'
import { useStore } from './store'

const wrap = (initial: string) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[initial]}>{children}</MemoryRouter>
  }

function useAll() {
  useScopeSync()
  return { scope: useScope(), loc: useLocation(), issues: useScopedRecords('issues'), to: useScopedTo() }
}

describe('kapsam', () => {
  beforeEach(() => useStore.getState().resetMock())

  it('varsayılan kapsam boştur: tüm projeler, çoklu', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/') })
    expect(result.current.scope.isAll).toBe(true)
    expect(result.current.scope.ids).toHaveLength(useStore.getState().projects.length)
    expect(result.current.scope.multi).toBe(true)
    expect(result.current.scope.single).toBeNull()
  })

  it('URL ?p= kapsamı kurar (bilinmeyen proje yok sayılır)', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/sorular?p=sr,ia,yok') })
    expect(result.current.scope.scope).toEqual(['sr', 'ia'])
    expect(result.current.scope.ids).toEqual(['sr', 'ia'])
  })

  it('tek proje kapsamı single verir ve aktif projeyi günceller', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/?p=tw') })
    expect(result.current.scope.single).toBe('tw')
    expect(result.current.scope.multi).toBe(false)
    expect(useStore.getState().activeProjectId).toBe('tw')
  })

  it('kapsam değişince URL güncellenir, diğer parametreler korunur', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/isler?s=due:asc') })
    act(() => result.current.scope.setScope(['sr', 'tt']))
    expect(result.current.loc.search).toContain('p=sr%2Ctt')
    expect(result.current.loc.search).toContain('s=due%3Aasc')
    act(() => result.current.scope.setScope([]))
    expect(result.current.loc.search).not.toContain('p=')
    expect(result.current.loc.search).toContain('s=due')
  })

  it('?p= olmayan adrese gidilince mevcut kapsam adrese yazılır', () => {
    useStore.getState().setScope(['ia'])
    const { result } = renderHook(useAll, { wrapper: wrap('/plan') })
    expect(result.current.loc.search).toContain('p=ia')
    expect(result.current.scope.scope).toEqual(['ia'])
  })

  it('toggle: hepsinden birini çıkarır, hepsi seçilirse tümüne döner, sonuncuyu bırakmaz', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/') })
    act(() => result.current.scope.toggle('sr'))
    expect(result.current.scope.scope).toEqual(['ia', 'tw', 'tt'])
    act(() => result.current.scope.toggle('sr'))
    expect(result.current.scope.isAll).toBe(true)
    act(() => result.current.scope.setScope(['sr']))
    act(() => result.current.scope.toggle('sr'))
    expect(result.current.scope.scope).toEqual(['sr'])
  })

  it('useScopedRecords yalnız kapsamdaki projelerin kayıtlarını verir; arşivlenenler gizli', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/?p=ia') })
    expect(result.current.issues.length).toBeGreaterThan(0)
    expect(result.current.issues.every((t) => t.projectId === 'ia')).toBe(true)
    const first = result.current.issues[0].id
    act(() => {
      useStore.getState().archiveIssue(first)
    })
    expect(result.current.issues.some((t) => t.id === first)).toBe(false)
  })

  it('müşteri görünümü kapsamlı kayıtlara da uygulanır', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/') })
    const all = result.current.issues.length
    act(() => useStore.getState().setCustomerView(true))
    expect(result.current.issues.length).toBeLessThan(all)
    expect(result.current.issues.every((t) => t.visibility === 'customer')).toBe(true)
  })

  it('useScopedTo kapsamı adrese ekler', () => {
    const { result } = renderHook(useAll, { wrapper: wrap('/?p=sr,ia') })
    expect(result.current.to('/sorular')).toBe('/sorular?p=sr,ia')
    expect(result.current.to('/sorular?x=1')).toBe('/sorular?x=1&p=sr,ia')
  })
})
