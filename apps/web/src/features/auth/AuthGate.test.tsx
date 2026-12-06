import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../../data', () => ({ useSession: () => ({ status: 'unauthenticated', error: null, refresh: () => undefined }) }))
import { AuthGate } from './AuthGate'

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname}</div>
}

describe('AuthGate (spec-0012 AC-8)', () => {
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
})
