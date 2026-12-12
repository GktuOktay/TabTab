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
const deferred = <T,>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}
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

describe('LoginPage /giris yerleşimi (spec-0017 AC-4, 5, 6, 13)', () => {
  const names = ['Giriş', 'Kullanıcı adı', 'Parola', 'Giriş yap', 'Parolamı unuttum', 'Kurulum', 'Karakterleri göster']
  const loaded = async (s: Partial<AuthStatus> = {}) => {
    withStatus(s)
    const r = renderPage()
    await waitFor(() => expect(repo.auth.status).toHaveBeenCalled())
    return r
  }

  it('AC-4: adlar tam bir öğe; bağlantı hedefleri; tek h1; kullanıcı adı odakta', async () => {
    at('http://localhost:7300/giris')
    await loaded()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Giriş')
    expect(screen.getAllByLabelText(/^Kullanıcı adı/)).toHaveLength(1)
    expect(screen.getAllByLabelText(/^Parola/)).toHaveLength(1)
    for (const n of names.slice(3)) expect(screen.getAllByRole(n === 'Parolamı unuttum' || n === 'Kurulum' ? 'link' : 'button', { name: n }), n).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Parolamı unuttum' }).getAttribute('href')).toBe('/kurtarma')
    expect(screen.getByRole('link', { name: 'Kurulum' }).getAttribute('href')).toBe('/baslangic')
    expect(document.activeElement).toBe(screen.getByLabelText(/^Kullanıcı adı/))
    expect(screen.getByText('Süper admin kullanıcı adı ve parolanızla giriş yapın.')).toBeTruthy()
  })

  it('AC-4: DOM sırası kullanıcı adı, parola, göster, Parolamı unuttum, Giriş yap, passkey, Kurulum', async () => {
    at('http://localhost:7300/giris')
    withStatus({ passkeyLogin: true })
    renderPage()
    await screen.findByRole('button', { name: 'Passkey ile giriş yap' })
    const els = [
      screen.getByLabelText(/^Kullanıcı adı/),
      screen.getByLabelText(/^Parola/),
      screen.getByRole('button', { name: 'Karakterleri göster' }),
      screen.getByRole('link', { name: 'Parolamı unuttum' }),
      screen.getByRole('button', { name: 'Giriş yap' }),
      screen.getByRole('button', { name: 'Passkey ile giriş yap' }),
      screen.getByRole('link', { name: 'Kurulum' }),
    ]
    for (let i = 0; i < els.length - 1; i++) expect(els[i]!.compareDocumentPosition(els[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy()
  })

  it('AC-5: passkeyLogin=false: "ya da" ve passkey düğmesi yok; true: ikisi var', async () => {
    at('http://localhost:7300/giris')
    const a = await loaded({ passkeyLogin: false })
    expect(screen.queryByText('ya da')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Passkey ile giriş yap' })).toBeNull()
    a.unmount()
    vi.restoreAllMocks()
    withStatus({ passkeyLogin: true })
    renderPage()
    expect(await screen.findByRole('button', { name: 'Passkey ile giriş yap' })).toBeTruthy()
    expect(screen.getByText('ya da')).toBeTruthy()
  })

  it.each(['http://localhost:7300/giris', 'http://127.0.0.1:7300/giris', 'http://[::1]:7300/giris'])('AC-6: loopback %s -> not var, Kurulum var', async (url) => {
    at(url)
    await loaded()
    expect(screen.getByText('Bu masa kendi makinenizde çalışır.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Kurulum' })).toBeTruthy()
  })

  it('AC-6: ağ ana makinesi -> not DOM\'da yok, Kurulum var', async () => {
    at('http://192.168.1.5:7300/giris')
    await loaded()
    expect(screen.queryByText('Bu masa kendi makinenizde çalışır.')).toBeNull()
    expect(screen.getByRole('link', { name: 'Kurulum' })).toBeTruthy()
  })

  it('AC-13: boşta Giriş yap içinde aria-hidden svg, spin yok; busy: .spin, simge yok, Bekleniyor..., aria-busy, sr-only durum', async () => {
    at('http://localhost:7300/giris')
    await loaded()
    const idle = screen.getByRole('button', { name: 'Giriş yap' })
    expect(idle.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(idle.querySelector('.spin')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('')
    const d = deferred<Awaited<ReturnType<typeof repo.auth.login>>>()
    vi.spyOn(repo.auth, 'login').mockReturnValue(d.promise)
    submit()
    const busy = await screen.findByRole('button', { name: 'Bekleniyor...' })
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.querySelector('.spin')).not.toBeNull()
    expect(busy.querySelector('svg')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Giriş isteği gönderiliyor')
    d.resolve(fail('unauthorized', 'x', 401))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Giriş yap' })).toBeTruthy())
  })

  it('AC-3: sayfada tek h1; panelde heading yok', async () => {
    at('http://localhost:7300/giris')
    const { container } = await loaded()
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.querySelectorAll('.auth-panel h1,.auth-panel h2,.auth-panel h3,.auth-panel [role=heading]')).toHaveLength(0)
    expect(container.querySelectorAll('.logo-mark')).toHaveLength(0)
  })
})
