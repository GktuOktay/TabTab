import { Suspense } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { lazyPage } from './lazyPage'

describe('RouteErrorBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('lazy rota yüklenemezse EmptyState ve "Yeniden dene" gösterir; yeniden deneyince sayfa açılır', async () => {
    let fail = true
    const Page = lazyPage(() => (fail ? Promise.reject(new Error('ağ')) : Promise.resolve({ default: () => <h1>Gerçek sayfa</h1> })))
    render(
      <MemoryRouter>
        <RouteErrorBoundary>
          <Suspense fallback={<p>yükleniyor</p>}>
            <Page />
          </Suspense>
        </RouteErrorBoundary>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Sayfa yüklenemedi')).toBeTruthy()
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }))
    expect(await screen.findByRole('heading', { name: 'Gerçek sayfa' })).toBeTruthy()
  })

  it('çizim hatasını da yakalar', () => {
    const Bomb = () => {
      throw new Error('patladı')
    }
    render(
      <MemoryRouter>
        <RouteErrorBoundary>
          <Bomb />
        </RouteErrorBoundary>
      </MemoryRouter>,
    )
    expect(screen.getByText('Sayfa yüklenemedi')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Yeniden dene' })).toBeTruthy()
  })
})
