import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppRoutes } from './routes'
import { crumbItems } from './AppBreadcrumb.lib'
import { useStore } from '../mocks/store'

const scoped = (p: string) => `${p}?p=sr`

describe('crumbItems', () => {
  it('Pano', () => expect(crumbItems({ segments: [], tab: null, scoped: (p) => p })).toEqual([{ label: 'Pano' }]))
  it('iş detayı', () => expect(crumbItems({ segments: ['isler', 'x'], tab: null, scoped: (p) => p, recordKey: 'TAB-12' })).toEqual([{ label: 'İşler', to: '/isler' }, { label: 'TAB-12' }]))
  it('tek proje kapsamı proje adını ekler ve ?p= korunur', () => {
    expect(crumbItems({ segments: ['belgeler'], tab: null, scoped, scopeProject: { id: 'sr', title: 'Atlas Stok' } })).toEqual([{ label: 'Projeler', to: '/projeler' }, { label: 'Atlas Stok', to: '/projeler/sr' }, { label: 'Belgeler' }])
    expect(crumbItems({ segments: ['isler', 'a'], tab: null, scoped, scopeProject: { id: 'sr', title: 'Atlas Stok' }, recordKey: 'SRI-1' })[3]).toEqual({ label: 'SRI-1' })
  })
  it('proje sayfası sekmesi', () => expect(crumbItems({ segments: ['projeler', 'sr'], tab: 'amac', scoped: (p) => p, routeProject: 'Atlas Stok' }).map((c) => c.label)).toEqual(['Projeler', 'Atlas Stok', 'Amaç']))
  it('bilinmeyen adres boş', () => expect(crumbItems({ segments: ['yok'], tab: null, scoped: (p) => p })).toEqual([]))
})

describe('AppBreadcrumb', () => {
  beforeEach(() => useStore.getState().resetMock())
  it('sayfanın üstünde yol gösterir', async () => {
    render(<MemoryRouter initialEntries={['/belgeler?p=sr']}><AppRoutes /></MemoryRouter>)
    await screen.findByRole('heading', { level: 1, name: 'Belgeler' })
    const nav = screen.getByRole('navigation', { name: 'Sayfa yolu' })
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Belgeler')
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Projeler', 'Atlas Stok'])
  })
})
