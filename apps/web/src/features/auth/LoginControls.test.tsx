import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { repo } from '../../repo'
import { fail, succeed, type AuthStatus } from '../../repo/types'
import { LoginPage } from './LoginPage'

vi.mock('../../data', async (orig) => ({ ...(await orig<typeof import('../../data')>()), useSession: () => ({ status: 'unauthenticated', refresh: vi.fn() }) }))

const base: AuthStatus = { adminExists: true, setupCodeRequired: false, passkeyLogin: false }
const withStatus = (s: Partial<AuthStatus> = {}) => vi.spyOn(repo.auth, 'status').mockResolvedValue(succeed({ ...base, ...s }))
const renderPage = () => render(<MemoryRouter><LoginPage /></MemoryRouter>)
const fill = () => {
  fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
  fireEvent.change(screen.getByLabelText(/^Parola/), { target: { value: 'kirmizi-armut-12-gece' } })
}
const deferred = <T,>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

afterEach(() => vi.restoreAllMocks())

describe('LoginPage parola göster/gizle (AC-7)', () => {
  it('girdi öznitelikleri, tek eşleşme, toggle davranışı, login çağrılmaz', async () => {
    withStatus()
    const login = vi.spyOn(repo.auth, 'login')
    renderPage()
    const pw = screen.getAllByLabelText(/^Parola/)
    expect(pw).toHaveLength(1)
    const input = pw[0] as HTMLInputElement
    expect(input.type).toBe('password')
    expect(input.getAttribute('autocomplete')).toBe('current-password')
    expect(input.getAttribute('aria-required')).toBe('true')
    expect(input.getAttribute('spellcheck')).toBe('false')
    expect(input.getAttribute('autocapitalize')).toBe('off')
    expect(input.getAttribute('autocorrect')).toBe('off')
    expect(screen.getByLabelText(/Kullanıcı adı/).getAttribute('autocomplete')).toBe('username')
    const t = screen.getByRole('button', { name: 'Karakterleri göster' })
    expect(t.getAttribute('type')).toBe('button')
    expect(t.getAttribute('aria-pressed')).toBe('false')
    expect(t.getAttribute('aria-label')).not.toMatch(/parola|giriş yap|kullanıcı adı/i)
    fill()
    fireEvent.click(t)
    expect(input.type).toBe('text')
    expect(input.value).toBe('kirmizi-armut-12-gece')
    expect(t.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Karakterleri göster' })).toBe(t)
    expect(login).not.toHaveBeenCalled()
    fireEvent.click(t)
    expect(input.type).toBe('password')
    await waitFor(() => expect(repo.auth.status).toHaveBeenCalled())
  })
  it('DOM sırası: kullanıcı adı, parola, toggle, Giriş yap', async () => {
    withStatus()
    renderPage()
    const els = [screen.getByLabelText(/Kullanıcı adı/), screen.getByLabelText(/^Parola/), screen.getByRole('button', { name: 'Karakterleri göster' }), screen.getByRole('button', { name: 'Giriş yap' })]
    for (let i = 0; i < els.length - 1; i++) expect(els[i].compareDocumentPosition(els[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await waitFor(() => expect(repo.auth.status).toHaveBeenCalled())
  })
  it('form gönderiminde parola yeniden gizlenir', async () => {
    withStatus()
    vi.spyOn(repo.auth, 'login').mockResolvedValue(fail('invalid', 'x', 401))
    renderPage()
    fill()
    fireEvent.click(screen.getByRole('button', { name: 'Karakterleri göster' }))
    expect((screen.getByLabelText(/^Parola/) as HTMLInputElement).type).toBe('text')
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }))
    expect((screen.getByLabelText(/^Parola/) as HTMLInputElement).type).toBe('password')
    await screen.findByRole('alert')
  })
  it('ui.css yerel göster/sil düğmelerini gizler', () => {
    const css = readFileSync('src/ui/ui.css', 'utf8')
    expect(css).toMatch(/::-ms-reveal/)
    expect(css).toMatch(/::-ms-clear/)
  })
})

describe('LoginPage yükleniyor göstergesi (AC-14)', () => {
  it('login sürerken gösterge, aria-busy, devre dışı; hata dönünce eski hal', async () => {
    withStatus()
    const d = deferred<Awaited<ReturnType<typeof repo.auth.login>>>()
    vi.spyOn(repo.auth, 'login').mockReturnValue(d.promise)
    renderPage()
    fill()
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }))
    const busy = await screen.findByRole('button', { name: 'Bekleniyor...' })
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    const spin = busy.querySelector('.spin')
    expect(spin?.getAttribute('aria-hidden')).toBe('true')
    d.resolve(fail('invalid', 'x', 401))
    const back = await screen.findByRole('button', { name: 'Giriş yap' })
    expect(back.getAttribute('aria-busy')).toBeNull()
    expect(back.querySelector('.spin')).toBeNull()
    expect((back as HTMLButtonElement).disabled).toBe(false)
  })
  it('passkey sürerken gönder düğmesi göstergeli, passkey düğmesi devre dışı; bitince eski hal', async () => {
    withStatus({ passkeyLogin: true })
    const d = deferred<Awaited<ReturnType<typeof repo.auth.loginWithPasskey>>>()
    vi.spyOn(repo.auth, 'loginWithPasskey').mockReturnValue(d.promise)
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Passkey ile giriş yap' }))
    const busy = await screen.findByRole('button', { name: 'Bekleniyor...' })
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.querySelector('.spin')).not.toBeNull()
    expect((screen.getByRole('button', { name: 'Passkey ile giriş yap' }) as HTMLButtonElement).disabled).toBe(true)
    d.resolve(fail('invalid', 'x', 401))
    const back = await screen.findByRole('button', { name: 'Giriş yap' })
    expect(back.getAttribute('aria-busy')).toBeNull()
    expect((screen.getByRole('button', { name: 'Passkey ile giriş yap' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('LoginPage busy dayanıklılığı ve duyuru (spec-0014 G-7)', () => {
  it('AC-6: login reddederse busy kalkar, alert görünür', async () => {
    withStatus()
    vi.spyOn(repo.auth, 'login').mockRejectedValue(new Error('ağ'))
    renderPage()
    fill()
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Giriş isteği tamamlanamadı. Yeniden deneyin.')
    const back = screen.getByRole('button', { name: 'Giriş yap' })
    expect((back as HTMLButtonElement).disabled).toBe(false)
    expect(back.getAttribute('aria-busy')).toBeNull()
  })
  it('AC-6: loginWithPasskey reddederse busy kalkar, alert görünür', async () => {
    withStatus({ passkeyLogin: true })
    vi.spyOn(repo.auth, 'loginWithPasskey').mockRejectedValue(new Error('iptal'))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Passkey ile giriş yap' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Giriş isteği tamamlanamadı. Yeniden deneyin.')
    const back = screen.getByRole('button', { name: 'Giriş yap' })
    expect((back as HTMLButtonElement).disabled).toBe(false)
    expect(back.getAttribute('aria-busy')).toBeNull()
    expect((screen.getByRole('button', { name: 'Passkey ile giriş yap' }) as HTMLButtonElement).disabled).toBe(false)
  })
  it('AC-7: busy iken status bölgesi "Giriş isteği gönderiliyor", bitince boş; bölge .sr-only', async () => {
    withStatus()
    const d = deferred<Awaited<ReturnType<typeof repo.auth.login>>>()
    vi.spyOn(repo.auth, 'login').mockReturnValue(d.promise)
    renderPage()
    const region = screen.getByRole('status')
    expect(region.textContent).toBe('')
    expect(region.classList.contains('sr-only')).toBe(true)
    expect(region.getAttribute('aria-live')).toBe('polite')
    fill()
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }))
    await screen.findByRole('button', { name: 'Bekleniyor...' })
    expect(screen.getByRole('status').textContent).toBe('Giriş isteği gönderiliyor')
    d.resolve(fail('invalid', 'x', 401))
    await screen.findByRole('button', { name: 'Giriş yap' })
    expect(screen.getByRole('status').textContent).toBe('')
  })
})
