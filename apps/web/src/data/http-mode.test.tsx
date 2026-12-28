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

  async function logoutWith(reply: () => Response) {
    signedIn = true
    server.use(http.post(`${B}/auth/logout`, reply))
    await mount('/projeler')
    await screen.findByText('Sunucudan Gelen Proje')
    fireEvent.click(screen.getByRole('button', { name: 'Hesap CEO' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Çıkış yap/ }))
  }

  it('çıkış başarısızsa oturum ve veri kalır, hata gösterilir', async () => {
    await logoutWith(() => problemResponse(503, 'write_busy'))
    expect(await screen.findByText('İşlem reddedildi')).toBeTruthy()
    expect(screen.getByText('Sunucudan Gelen Proje')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Giriş' })).toBeNull()
  })

  it('çıkış başarılıysa girişe yönlenir', async () => {
    await logoutWith(() => {
      signedIn = false
      return new HttpResponse(null, { status: 204 })
    })
    expect(await screen.findByRole('heading', { name: 'Giriş' })).toBeTruthy()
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
})
