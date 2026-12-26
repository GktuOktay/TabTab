import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { problemResponse } from '../../test/fixtures'

/* spec-0025 AC-14 (b), (c) ve AC-8: gerçek AuthGate, gerçek sorgu istemcisi, http modu. */

const B = 'http://tabtab.test/api/v1'
const KEY = 'alfa bravo delta eko fokstrot golf hotel indiya'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())

type Mode = 'open' | 'closed' | 'network' | '500'
let me: Mode
let meCalls: number
let status: Mode
const reply = (mode: Mode, ok: () => Response) => (mode === 'open' ? ok() : mode === 'closed' ? problemResponse(401, 'unauthenticated') : mode === '500' ? problemResponse(500, 'internal_error') : HttpResponse.error())

beforeEach(() => {
  me = 'open'
  status = 'open'
  meCalls = 0
  sessionStorage.clear()
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => {
      meCalls += 1
      return reply(me, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'c'.repeat(32) }))
    }),
    http.get(`${B}/auth/status`, () => HttpResponse.json({ adminExists: true, setupCodeRequired: false, passkeyLogin: false })),
    http.get(`${B}/credentials`, () => HttpResponse.json([])),
    http.get(`${B}/auth/recovery-key`, () => reply(status, () => HttpResponse.json({ exists: false }))),
    http.post(`${B}/auth/recovery-key`, () => HttpResponse.json({ recoveryKey: KEY, createdAt: '2026-12-26T10:00:00.000Z' })),
    http.post(`${B}/auth/password/reset`, () => {
      me = 'closed'
      return HttpResponse.json({ recoveryKey: KEY })
    }),
  )
})
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
})

async function mount(path: string) {
  const { DataProvider } = await import('../../data/DataProvider')
  const { createQueryClient } = await import('../../data/queryClient')
  const { keys } = await import('../../data/keys')
  const { AuthGate } = await import('./AuthGate')
  const { RecoveryPage } = await import('./CodeFlowPage')
  const { SecurityTab } = await import('../dashboard/SecurityTab')
  const { SetupWizard } = await import('../setup/SetupWizard')
  const { useSession } = await import('../../data/session')
  const Status = () => <p>{useSession().status}</p>
  const qc = createQueryClient()
  render(
    <DataProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="giris" element={<p>GIRIS-SAYFASI</p>} />
          <Route path="kurtarma" element={<RecoveryPage />} />
          <Route path="durum" element={<Status />} />
          <Route path="baslangic" element={<SetupWizard />} />
          <Route path="ayarlar" element={<AuthGate><SecurityTab /></AuthGate>} />
        </Routes>
      </MemoryRouter>
    </DataProvider>,
  )
  /** Oturumu yeniden okutur ve okumanın bitmesini bekler. */
  const reread = async () => {
    const before = meCalls
    await act(() => qc.invalidateQueries({ queryKey: keys.me }))
    expect(meCalls).toBeGreaterThan(before)
  }
  return { qc, keys, reread }
}
const keyBox = () => screen.queryByRole('group', { name: 'Kurtarma anahtarı' })
const finish = (label: string) => {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Anahtarı sakladım' }))
  fireEvent.click(screen.getByRole('button', { name: label }))
}
/** AC-8: anahtar hiçbir kalıcı ya da paylaşılan yerde yok. */
const nowhereElse = (qc: { getQueryCache: () => { getAll: () => { state: unknown }[] }; getMutationCache: () => { getAll: () => { state: unknown }[] } }) => {
  expect(JSON.stringify({ ...localStorage })).not.toContain(KEY)
  expect(JSON.stringify({ ...sessionStorage })).not.toContain(KEY)
  expect(window.location.href).not.toContain('alfa')
  expect(JSON.stringify([...qc.getQueryCache().getAll(), ...qc.getMutationCache().getAll()].map((q) => q.state))).not.toContain(KEY)
  for (const el of document.querySelectorAll('[aria-live],[role="status"],[role="alert"],.flag')) expect(el.textContent).not.toContain(KEY)
}

async function createInSettings() {
  const ctx = await mount('/ayarlar')
  fireEvent.click(await screen.findByRole('button', { name: 'Anahtar oluştur' }))
  const card = screen.getByRole('region', { name: 'Kurtarma anahtarı' })
  fireEvent.change(within(card).getByLabelText('Mevcut parola'), { target: { value: 'parolam-12345-x' } })
  fireEvent.click(within(card).getByRole('button', { name: 'Anahtar oluştur' }))
  await screen.findByRole('group', { name: 'Kurtarma anahtarı' })
  return ctx
}

describe('AC-14 (b): sıfırlama', () => {
  it('oturum yeniden okunurken anahtar ekranı kalır; devamdan sonra /giris', async () => {
    me = 'closed'
    const { qc, reread } = await mount('/kurtarma')
    fireEvent.change(screen.getByLabelText(/^Kurtarma anahtarı ya da/), { target: { value: 'eski bir kurtarma anahtari' } })
    for (const el of screen.getAllByLabelText(/^Yeni parola/)) fireEvent.change(el, { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.click(screen.getByRole('button', { name: 'Parolayı sıfırla' }))
    expect((await screen.findByRole('group', { name: 'Kurtarma anahtarı' })).getAttribute('translate')).toBe('no')
    for (const mode of ['closed', 'network', '500', 'open'] as const) {
      me = mode
      await reread()
      expect(keyBox()?.textContent).toBe(KEY)
    }
    nowhereElse(qc)
    me = 'closed'
    await reread()
    finish('Girişe git')
    expect(await screen.findByText('GIRIS-SAYFASI')).toBeTruthy()
    expect(keyBox()).toBeNull()
  })
})

describe('AC-14 (b): sıfırlama, okuma açık oturum döndürürse', () => {
  it('ekran çizildikten sonra da anahtar kalır', async () => {
    me = 'closed'
    const { reread } = await mount('/kurtarma')
    fireEvent.change(screen.getByLabelText(/^Kurtarma anahtarı ya da/), { target: { value: 'eski bir kurtarma anahtari' } })
    for (const el of screen.getAllByLabelText(/^Yeni parola/)) fireEvent.change(el, { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.click(screen.getByRole('button', { name: 'Parolayı sıfırla' }))
    await screen.findByRole('group', { name: 'Kurtarma anahtarı' })
    me = 'open'
    await reread()
    // Sorgu istemcisi aboneleri bir sonraki makro görevde bilgilendirir; beklemeden yapılan denetim yeniden çizimden önce koşar.
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(keyBox()?.textContent).toBe(KEY)
  })
})

describe('AC-14 (c): Ayarlar > Güvenlik', () => {
  it('oturum okuması ağ hatası ya da 5xx verirken ve anahtar durumu değişirken kalır; devamdan sonra kart', async () => {
    const { qc, reread } = await createInSettings()
    status = '500'
    for (const mode of ['network', '500'] as const) {
      me = mode
      await reread()
      expect(keyBox()?.textContent).toBe(KEY)
      expect(screen.queryByRole('heading', { name: 'Bağlanılamadı' })).toBeNull()
    }
    nowhereElse(qc)
    finish('Devam')
    expect(screen.getByRole('button', { name: 'Anahtarı yenile' })).toBeTruthy()
    expect(keyBox()).toBeNull()
  })

  it('yeniden okumada gerçek 401 girişi açar', async () => {
    const { reread } = await createInSettings()
    me = 'closed'
    await reread()
    expect(await screen.findByText('GIRIS-SAYFASI')).toBeTruthy()
  })

  it('anahtar durumu okuması 401 verirse oturum yeniden okunur ve giriş açılır', async () => {
    status = 'closed'
    server.use(
      http.get(`${B}/auth/recovery-key`, () => {
        me = 'closed'
        return problemResponse(401, 'unauthenticated')
      }),
    )
    await mount('/ayarlar')
    expect(await screen.findByText('GIRIS-SAYFASI')).toBeTruthy()
  })
})

describe('AC-11: kurulum hesap adımı (gerçek istemci)', () => {
  async function submitSetup(refusal: () => Response) {
    me = 'closed'
    const { createMockSetupApi } = await import('../setup/setupApi')
    const snap = await createMockSetupApi().status()
    if (!snap.ok) throw new Error('mock')
    let created = false
    let setupReads = 0
    server.use(
      http.get(`${B}/setup`, () => {
        setupReads += 1
        // Süper admin varken kimliksiz okuma 401 döner (ADR-0008).
        return created ? problemResponse(401, 'unauthenticated') : HttpResponse.json({ ...snap.data, phase: 'pre-admin', credentialCount: 0 })
      }),
      http.get(`${B}/auth/status`, () => HttpResponse.json({ adminExists: false, setupCodeRequired: false, passkeyLogin: false })),
      http.post(`${B}/auth/setup-admin`, () => {
        created = true
        return refusal()
      }),
    )
    await mount('/baslangic?s=admin')
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: /Süper admin oluştur/ })
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
    for (const el of screen.getAllByLabelText(/^Parola/)) fireEvent.change(el, { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.click(button)
    return { reads: () => setupReads }
  }

  it('409 admin_exists + oturum yok: hesap var ekranı kalır, 401 girişe atmaz', async () => {
    const { reads } = await submitSetup(() => problemResponse(409, 'admin_exists'))
    expect(await screen.findByText(/^Süper admin hesabı oluşturuldu/)).toBeTruthy()
    await act(() => new Promise((r) => setTimeout(r, 100)))
    expect(reads()).toBeGreaterThan(1)
    expect(screen.getByText(/^Süper admin hesabı oluşturuldu/)).toBeTruthy()
    expect(screen.getByText(/Anahtar da yoksa son çare/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Girişe git' }).getAttribute('href')).toBe('/giris')
    expect(screen.queryByText('GIRIS-SAYFASI')).toBeNull()
  })

  it('403 origin: kaynak uyarısı görünür, kurulum kodu metni değil', async () => {
    await submitSetup(() => problemResponse(403, 'origin'))
    expect((await screen.findByRole('alert')).textContent).toBe('İstek kaynağı kabul edilmedi.')
  })
})

describe('AC-14 (c): anahtar isteğine kullanılabilir yanıt gelmezse', () => {
  const NO_RESPONSE = 'Yanıt alınamadı; size gösterilemeyen yeni bir anahtar oluşturulmuş olabilir. Bu durumda varsa eski anahtarınız artık çalışmaz. Anahtarı burada yeniden oluşturun.'

  it.each([
    ['ağ hatası', () => HttpResponse.error()],
    ['okunamayan yanıt', () => new HttpResponse('x', { status: 201 })],
    ['5xx', () => problemResponse(500, 'internal_error')],
  ] as const)('%s: alan hatası, durum yeniden okunur, form kalır', async (_n, answer) => {
    let exists = false
    server.use(
      http.get(`${B}/auth/recovery-key`, () => HttpResponse.json(exists ? { exists, createdAt: '2026-12-26T10:00:00.000Z' } : { exists })),
      http.post(`${B}/auth/recovery-key`, () => {
        exists = true
        return answer()
      }),
    )
    await mount('/ayarlar')
    fireEvent.click(await screen.findByRole('button', { name: 'Anahtar oluştur' }))
    const card = screen.getByRole('region', { name: 'Kurtarma anahtarı' })
    const input = within(card).getByLabelText('Mevcut parola')
    fireEvent.change(input, { target: { value: 'parolam-12345-x' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Anahtar oluştur' }))
    expect(await within(card).findByRole('button', { name: 'Anahtarı yenile' })).toBeTruthy()
    expect(within(card).getByRole('alert').textContent).toBe(NO_RESPONSE)
    expect(within(card).getByLabelText('Mevcut parola')).toBe(input)
  })
})

describe('useSession: önceki açık oturum yokken okuma hatası', () => {
  it.each(['network', '500'] as const)('veri yokken %s: hata ekranı', async (mode) => {
    me = mode
    await mount('/ayarlar')
    expect(await screen.findByRole('heading', { name: 'Bağlanılamadı' })).toBeTruthy()
  })

  it('veri null iken (oturum kapalı) yeniden okuma hatası: durum hata', async () => {
    me = 'closed'
    const { reread } = await mount('/durum')
    expect(await screen.findByText('unauthenticated')).toBeTruthy()
    me = '500'
    await reread()
    expect(await screen.findByText('error')).toBeTruthy()
  })
})
