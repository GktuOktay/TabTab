import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const session = vi.hoisted(() => ({ status: 'unauthenticated' as string }))
vi.mock('../../data', () => ({ useSession: () => ({ status: session.status, error: null, refresh: () => undefined }) }))
import { AuthGate } from './AuthGate'

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname}</div>
}

describe('AuthGate (spec-0012 AC-8)', () => {
  beforeEach(() => {
    session.status = 'unauthenticated'
  })

  it('oturumsuz /ayarlar?t=yetkiler -> /giris; sekme içeriği açılmaz', () => {
    render(
      <MemoryRouter initialEntries={['/ayarlar?t=yetkiler']}>
        <Routes>
          <Route path="giris" element={<Where />} />
          <Route path="ayarlar" element={<AuthGate><p>GIZLI-YETKILER</p></AuthGate>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('where').textContent).toBe('/giris')
    expect(screen.queryByText('GIZLI-YETKILER')).toBeNull()
  })

  it('yükleniyor dalı busy geçirir (Yükleniyor başlığı aynen); hata dalı geçirmez (spec-0015 AC-8)', () => {
    session.status = 'loading'
    const a = render(<MemoryRouter><AuthGate>x</AuthGate></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Yükleniyor' })).toBeTruthy()
    expect(a.container.querySelector('.lm-busy')).not.toBeNull()
    a.unmount()
    session.status = 'error'
    const b = render(<MemoryRouter><AuthGate>x</AuthGate></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Bağlanılamadı' })).toBeTruthy()
    expect(b.container.querySelector('.lm-busy')).toBeNull()
    expect(b.container.querySelector('.lm-in')).toBeNull()
  })
})
