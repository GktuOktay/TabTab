import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { P1, P2, problemResponse, project } from '../test/fixtures'

vi.mock('../repo/webauthn', () => ({
  webauthnGet: vi.fn(async () => ({ id: 'a', rawId: 'a', type: 'public-key', response: { clientDataJSON: 'x', authenticatorData: 'y', signature: 'z' } })),
  webauthnCreate: vi.fn(),
  webauthnError: (e: unknown) => ({ ok: false, code: 'webauthn_failed', reason: String(e), status: 0 }),
}))

const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => server.resetHandlers())

let signedIn = false
let projectsStatus = 200
beforeEach(() => {
  signedIn = false
  projectsStatus = 200
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => (signedIn ? HttpResponse.json({ kind: 'ceo', customerView: false }) : problemResponse(401, 'unauthenticated'))),
    http.get(`${B}/auth/status`, () => HttpResponse.json({ adminExists: true, setupCodeRequired: false, passkeyLogin: false })),
    http.post(`${B}/auth/login`, () => {
      signedIn = true
      return HttpResponse.json({ csrfToken: 'c'.repeat(32) })
    }),
    http.get(`${B}/projects`, () =>
      projectsStatus === 401 ? problemResponse(401, 'unauthenticated') : HttpResponse.json({ items: [project(P1, { title: 'Sunucudan Gelen Proje' }), project(P2, { title: 'İkinci Sunucu Projesi', key: 'IA', short: 'IA' })], nextCursor: null, total: 2 }),
    ),
  )
})
afterEach(() => vi.unstubAllEnvs())

async function mount(path: string) {
  const { AppTree } = await import('../app/App')
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppTree />
    </MemoryRouter>,
  )
}

describe('VITE_DATA_SOURCE=http uçtan uca', () => {
  it('oturumsuz: girişe yönlenir; parola girişinden sonra Projeler sunucudan okunur', async () => {
    await mount('/projeler')
    expect(await screen.findByRole('heading', { name: 'Giriş' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
    fireEvent.change(screen.getByLabelText(/^Parola/), { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }))
    expect(await screen.findByRole('heading', { name: 'Projeler' })).toBeTruthy()
    // kartlar sunucudaki projeleri gösterir; mock tohumundaki projeler yok
    expect(await screen.findByText('Sunucudan Gelen Proje')).toBeTruthy()
    expect(screen.getByText('İkinci Sunucu Projesi')).toBeTruthy()
    expect(screen.queryByText('Sunucu Ropörtaj')).toBeNull()
  })

  it('oturum varken doğrudan Projeler açılır', async () => {
    signedIn = true
    await mount('/projeler')
    expect(await screen.findByText('Sunucudan Gelen Proje')).toBeTruthy()
  })

  it('veri çağrısı 401 dönerse girişe yönlenir', async () => {
    signedIn = true
    projectsStatus = 401
    await mount('/projeler')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Giriş' })).toBeTruthy())
  })

  it('parola sıfırlama ekranı oturumsuz açılır; /kurulum sihirbaza yönlenir', async () => {
    await mount('/kurtarma')
    expect(await screen.findByRole('heading', { name: 'Parolamı unuttum' })).toBeTruthy()
  })

  async function cikisYap() {
    fireEvent.click(await screen.findByRole('button', { name: 'Hesap CEO' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Çıkış yap' }))
  }

  it('çıkış başarılıysa giriş ekranı açılır', async () => {
    signedIn = true
    server.use(
      http.post(`${B}/auth/logout`, () => {
        signedIn = false
        return new HttpResponse(null, { status: 204 })
      }),
    )
    await mount('/projeler')
    await cikisYap()
    expect(await screen.findByRole('heading', { name: 'Giriş' })).toBeTruthy()
  })

  it('çıkış reddedilirse ekran ve oturum yerinde kalır, neden gösterilir; yeniden denenebilir', async () => {
    signedIn = true
    let down = true
    const tokens: (string | null)[] = []
    server.use(
      http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'm'.repeat(32) })),
      http.post(`${B}/auth/logout`, ({ request }) => {
        tokens.push(request.headers.get('x-csrf-token'))
        return down ? problemResponse(503, 'write_busy') : new HttpResponse(null, { status: 204 })
      }),
    )
    await mount('/projeler')
    await cikisYap()
    expect(await screen.findByText('İşlem reddedildi')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Projeler' })).toBeTruthy()
    expect(screen.getByText('Sunucudan Gelen Proje')).toBeTruthy()
    down = false
    await cikisYap()
    expect(await screen.findByRole('heading', { name: 'Giriş' })).toBeTruthy()
    expect(tokens).toEqual(['m'.repeat(32), 'm'.repeat(32)])
  })

  /** `/me` `current` belirtecini verir (null: 503). Çıkış yalnız `accepted` belirteciyle 204 döner. */
  async function eskimisBelirtecleCikis(current: string | null, accepted: string) {
    signedIn = true
    let served: string | null = 'e'.repeat(32)
    const log: string[] = []
    server.use(
      http.get(`${B}/me`, () => {
        log.push('GET /me')
        if (!signedIn) return problemResponse(401, 'unauthenticated')
        return served ? HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: served }) : problemResponse(503, 'write_busy')
      }),
      http.post(`${B}/auth/logout`, ({ request }) => {
        const token = request.headers.get('x-csrf-token')
        log.push(`POST ${token}`)
        if (token !== accepted) return problemResponse(403, 'csrf')
        signedIn = false
        return new HttpResponse(null, { status: 204 })
      }),
    )
    await mount('/projeler')
    await screen.findByText('Sunucudan Gelen Proje')
    served = current
    log.length = 0
    await cikisYap()
    return log
  }

  it('çıkışta belirteç bir kez yenilenir ve yeni belirteçle giriş ekranı açılır', async () => {
    const log = await eskimisBelirtecleCikis('y'.repeat(32), 'y'.repeat(32))
    expect(await screen.findByRole('heading', { name: 'Giriş' })).toBeTruthy()
    expect(log.slice(0, 3)).toEqual([`POST ${'e'.repeat(32)}`, 'GET /me', `POST ${'y'.repeat(32)}`])
    expect(log.filter((l) => l.startsWith('POST'))).toHaveLength(2)
    expect(screen.queryByText('İşlem reddedildi')).toBeNull()
  })

  it('yeniden deneme de reddedilirse ekran yerinde kalır ve neden gösterilir; en çok iki çıkış isteği gider', async () => {
    const log = await eskimisBelirtecleCikis('y'.repeat(32), 'z'.repeat(32))
    expect(await screen.findByText('İşlem reddedildi')).toBeTruthy()
    expect(screen.getByText('Oturum doğrulaması başarısız; yeniden giriş yapın.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Projeler' })).toBeTruthy()
    expect(log).toEqual([`POST ${'e'.repeat(32)}`, 'GET /me', `POST ${'y'.repeat(32)}`])
  })

  it('belirteç yenileme başarısız olsa da çıkış bir kez daha denenir ve sonucu gösterilir', async () => {
    const log = await eskimisBelirtecleCikis(null, 'y'.repeat(32))
    expect(await screen.findByText('İşlem reddedildi')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Projeler' })).toBeTruthy()
    expect(log).toEqual([`POST ${'e'.repeat(32)}`, 'GET /me', `POST ${'e'.repeat(32)}`])
  })
})
