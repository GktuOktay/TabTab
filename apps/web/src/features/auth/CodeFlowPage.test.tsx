import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { repo } from '../../repo'
import { fail, succeed, type AuthStatus } from '../../repo/types'
import { RecoveryPage } from './CodeFlowPage'

vi.mock('../../data', async (orig) => ({ ...(await orig<typeof import('../../data')>()), useSession: () => ({ status: 'unauthenticated', refresh: vi.fn() }) }))

const at = (url: string) => vi.stubGlobal('location', new URL(url))
const base: AuthStatus = { adminExists: true, setupCodeRequired: false, passkeyLogin: false }
const submit = () => {
  fireEvent.change(screen.getByLabelText(/Sıfırlama kodu/), { target: { value: 'abcdefgh12' } })
  const pws = screen.getAllByLabelText(/^Yeni parola/)
  fireEvent.change(pws[0]!, { target: { value: 'kirmizi-armut-12-gece' } })
  fireEvent.change(pws[1]!, { target: { value: 'kirmizi-armut-12-gece' } })
  fireEvent.click(screen.getByRole('button', { name: 'Parolayı sıfırla' }))
}
const renderPage = async (s: Partial<AuthStatus>, r: ReturnType<typeof fail>) => {
  vi.spyOn(repo.auth, 'status').mockResolvedValue(succeed({ ...base, ...s }))
  vi.spyOn(repo.auth, 'resetPassword').mockResolvedValue(r)
  render(<MemoryRouter><RecoveryPage /></MemoryRouter>)
  await waitFor(() => expect(repo.auth.status).toHaveBeenCalled())
  submit()
  return screen.findByRole('alert')
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('RecoveryPage origin uyarısı (AC-15c)', () => {
  it('code origin + canonicalOrigin, loopback sayfa -> uyarı ve bağlantı', async () => {
    at('http://127.0.0.1:7300/kurtarma')
    const alert = await renderPage({ canonicalOrigin: 'http://localhost:7300' }, fail('origin', 'başka metin', 403))
    expect(alert.textContent).toBe('Bu sayfayı http://localhost:7300 adresinden açın.')
    expect(screen.getByRole('link', { name: /adresine git/ }).getAttribute('href')).toBe('http://localhost:7300/kurtarma')
  })

  it('canonicalOrigin yoksa genel metin', async () => {
    at('http://localhost:7300/kurtarma')
    const alert = await renderPage({}, fail('origin', 'x', 403))
    expect(alert.textContent).toBe('İstek kaynağı kabul edilmedi.')
  })

  it('başka hata kodunda r.reason aynen', async () => {
    at('http://localhost:7300/kurtarma')
    const alert = await renderPage({ canonicalOrigin: 'http://localhost:7300' }, fail('invalid_code', 'Kod geçersiz.', 400))
    expect(alert.textContent).toBe('Kod geçersiz.')
  })
})

describe('RecoveryPage sıfırlama komutu', () => {
  it('kök kurulum komutunu ve ./stack karşılığını gösterir', () => {
    vi.spyOn(repo.auth, 'status').mockResolvedValue(succeed(base))
    const { container } = render(<MemoryRouter><RecoveryPage /></MemoryRouter>)
    expect(container.textContent).toContain('docker compose exec tabtab node apps/server/dist/cli.js reset-password')
    expect(container.textContent).toContain('./stack tabtab reset-password')
    expect(container.textContent).toContain('Komut eski parolanızı hemen kapatır; süre dolarsa yeniden çalıştırın.')
  })
})
