import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { repo } from '../../repo'
import { fail, succeed, type AuthStatus } from '../../repo/types'
import { LoginPage } from './LoginPage'

vi.mock('../../data', async (orig) => ({ ...(await orig<typeof import('../../data')>()), useSession: () => ({ status: 'unauthenticated', refresh: vi.fn() }) }))

const at = (url: string) => vi.stubGlobal('location', new URL(url))
const base: AuthStatus = { adminExists: true, setupCodeRequired: false, passkeyLogin: false }
const withStatus = (s: Partial<AuthStatus>) => vi.spyOn(repo.auth, 'status').mockResolvedValue(succeed({ ...base, ...s }))
const renderPage = () => render(<MemoryRouter><LoginPage /></MemoryRouter>)
const submit = () => {
  fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
  fireEvent.change(screen.getByLabelText(/^Parola/), { target: { value: 'kirmizi-armut-12-gece' } })
  fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }))
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('LoginPage origin uyarısı (spec-0009)', () => {
  it('AC-12: code origin + canonicalOrigin + loopback sayfa -> uyarı ve kanonik bağlantı (mesaj metnine bakılmaz)', async () => {
    at('http://127.0.0.1:7300/giris?x=1#h')
    withStatus({ canonicalOrigin: 'http://localhost:7300' })
    vi.spyOn(repo.auth, 'login').mockResolvedValue(fail('origin', 'tamamen farklı sunucu metni', 403))
    renderPage()
    await waitFor(() => expect(repo.auth.status).toHaveBeenCalled())
    submit()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Bu sayfayı http://localhost:7300 adresinden açın.')
    expect(screen.getByRole('link', { name: /adresine git/ }).getAttribute('href')).toBe('http://localhost:7300/giris')
  })

  it('code origin, canonicalOrigin yok -> genel metin, bağlantısız', async () => {
    at('http://localhost:7300/giris')
    withStatus({})
    vi.spyOn(repo.auth, 'login').mockResolvedValue(fail('origin', 'x', 403))
    renderPage()
    await waitFor(() => expect(repo.auth.status).toHaveBeenCalled())
    submit()
    expect((await screen.findByRole('alert')).textContent).toBe('İstek kaynağı kabul edilmedi.')
    expect(screen.queryByRole('link', { name: /adresine git/ })).toBeNull()
  })

  it('başka hata kodunda bildirim yok, r.reason aynen', async () => {
    at('http://localhost:7300/giris')
    withStatus({ canonicalOrigin: 'http://localhost:7300' })
    vi.spyOn(repo.auth, 'login').mockResolvedValue(fail('unauthorized', 'Kullanıcı adı ya da parola yanlış.', 401))
    renderPage()
    await waitFor(() => expect(repo.auth.status).toHaveBeenCalled())
    submit()
    expect((await screen.findByRole('alert')).textContent).toBe('Kullanıcı adı ya da parola yanlış.')
  })
})

describe('LoginPage passkey ipucu (AC-14)', () => {
  const hint = () => screen.queryByText(/Passkey bu adreste çalışmaz/)
  const loaded = async () => {
    renderPage()
    await screen.findByRole('button', { name: 'Passkey ile giriş yap' })
  }

  it('canonical localhost, sayfa başka loopback origin -> ipucu + bağlantı; parola formu açık', async () => {
    at('http://127.0.0.1:7300/giris')
    withStatus({ passkeyLogin: true, canonicalOrigin: 'http://localhost:7300' })
    await loaded()
    expect(hint()?.textContent).toBe('Passkey bu adreste çalışmaz; http://localhost:7300 adresinden açın.')
    expect(screen.getByRole('link', { name: /adresine git/ }).getAttribute('href')).toBe('http://localhost:7300/giris')
    expect((screen.getByRole('button', { name: 'Giriş yap' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('origin eşitse ipucu yok', async () => {
    at('http://localhost:7300/giris')
    withStatus({ passkeyLogin: true, canonicalOrigin: 'http://localhost:7300' })
    await loaded()
    expect(hint()).toBeNull()
  })

  it('sayfa loopback değilse ipucu düz metin, bağlantısız', async () => {
    at('http://192.168.1.5:7300/giris')
    withStatus({ passkeyLogin: true, canonicalOrigin: 'http://localhost:7300' })
    await loaded()
    expect(hint()).not.toBeNull()
    expect(screen.queryByRole('link', { name: /adresine git/ })).toBeNull()
  })

  it('canonical ana makine IP ise ipucu hiç yok', async () => {
    at('http://localhost:7300/giris')
    withStatus({ passkeyLogin: true, canonicalOrigin: 'http://127.0.0.1:7300' })
    await loaded()
    expect(hint()).toBeNull()
  })
})
