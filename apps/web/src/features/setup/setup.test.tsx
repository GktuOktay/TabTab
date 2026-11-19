import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { PhoneCa } from './PhoneCa'
import { encodeQr } from './qr'
import { SetupGate } from './SetupGate'
import { SetupResumeCard } from './SetupResumeCard'
import { SetupWizard } from './SetupWizard'
import { createMockSetupApi, type SetupApi, type SetupEnvironmentT, type SetupStatusT } from './setupApi'
import { SETUP_DONE_KEY } from './setupText'

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })

const ENV_OK: SetupEnvironmentT = { ok: true, production: false, origin: 'http://localhost:5173', rpId: 'localhost', checks: [{ id: 'proxy', status: 'ok', code: 'ok' }, { id: 'tls', status: 'warn', code: 'origin_local_http' }, { id: 'rpid', status: 'ok', code: 'ok' }, { id: 'data', status: 'ok', code: 'ok' }, { id: 'backups', status: 'ok', code: 'ok' }, { id: 'anchors', status: 'ok', code: 'ok' }] }
const ENV_BAD: SetupEnvironmentT = { ...ENV_OK, ok: false, checks: ENV_OK.checks.map((c) => (c.id === 'rpid' ? { ...c, status: 'fail' as const, code: 'rpid_mismatch' } : c)) }

/** Mock API'yi geçersiz kılar; durum kaynağı mock'un belleğidir. */
function api(over: Partial<SetupApi> = {}): SetupApi {
  return { ...createMockSetupApi(), ...over }
}
const withStatus = (base: SetupApi, patch: (s: SetupStatusT) => SetupStatusT): SetupApi => ({
  ...base,
  status: () => base.status().then((r) => (r.ok ? { ok: true as const, data: patch(r.data) } : r)),
})

function Where() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname}{l.search}</p>
}
const renderWizard = (a: SetupApi, at = '/baslangic') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="baslangic" element={<SetupWizard api={a} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )

describe('QR üretici', () => {
  it('geçerli yapı: boyut 4v+17, üç bulucu desen, zamanlama deseni', () => {
    const m = encodeQr('https://tabtab.home.arpa:8443/tabtab-ca.crt')!
    expect(m).not.toBeNull()
    const n = m.length
    expect((n - 17) % 4).toBe(0)
    expect(m.every((r) => r.length === n)).toBe(true)
    for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]] as const) {
      for (let i = 0; i < 7; i++) {
        expect(m[oy]![ox + i]).toBe(true) // üst kenar
        expect(m[oy + 6]![ox + i]).toBe(true) // alt kenar
        expect(m[oy + i]![ox]).toBe(true)
        expect(m[oy + i]![ox + 6]).toBe(true)
      }
      expect(m[oy + 3]![ox + 3]).toBe(true) // merkez
      expect(m[oy + 1]![ox + 1]).toBe(false) // iç boşluk halkası
    }
    for (let i = 8; i < n - 8; i++) expect(m[6]![i]).toBe(i % 2 === 0)
    expect(m[n - 8]![8]).toBe(true) // sabit koyu modül
  })
  it('çok uzun metin null; aynı girdi aynı matris', () => {
    expect(encodeQr('x'.repeat(400))).toBeNull()
    expect(encodeQr('abc')).toEqual(encodeQr('abc'))
  })
  it('telefon kartı QR ve indirme adresini gösterir; geçersiz adres hata verir', () => {
    render(<PhoneCa />)
    expect(screen.getByRole('img', { name: /QR kod: http:\/\/localhost:\d*\/?tabtab-ca\.crt|QR kod: .*\/tabtab-ca\.crt/ })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Telefonun açacağı adres'), { target: { value: 'https://192.168.1.20:8443' } })
    expect(screen.getByText('https://192.168.1.20:8443/tabtab-ca.crt')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Telefonun açacağı adres'), { target: { value: 'tabtab' } })
    expect(screen.getByText(/ile başlayan bir adres girin/)).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })
})

describe('Sihirbaz', () => {
  it('ortam kontrolü: hata düzeltme ipucu + rehber bağlantısı, Devam kapalı; düzelince açılır ve yedek adımına geçer', async () => {
    let bad = true
    const complete = vi.fn((id) => api().complete(id))
    renderWizard(api({ environment: () => ok(bad ? ENV_BAD : ENV_OK), complete }), '/baslangic?s=ortam')
    expect(await screen.findByRole('heading', { name: 'Ortam kontrolü' })).toBeTruthy()
    expect(await screen.findByText(/TABTAB_RP_ID, TABTAB_ORIGIN/)).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Yardım' }).some((a) => a.getAttribute('href') === '/yardim/kurulum#passkey')).toBe(true)
    expect(screen.getByText('1 hata')).toBeTruthy()
    const next = screen.getByRole('button', { name: 'Kontroller tamam, devam' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    bad = false
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden kontrol et' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Kontroller tamam, devam' }) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByText('1 uyarı')).toBeTruthy() // http origin geliştirmede uyarı
    fireEvent.click(screen.getByRole('button', { name: 'Kontroller tamam, devam' }))
    await waitFor(() => expect(complete).toHaveBeenCalledWith('ortam'))
    expect(await screen.findByRole('heading', { name: 'Yedekleme' })).toBeTruthy()
  })

  it('süper admin yokken: adımlar kilitli, ilk adım "Süper admin oluştur" formu; "neden gerekli" açıklaması', async () => {
    const base = api()
    renderWizard(withStatus(base, (s) => ({ ...s, phase: 'pre-admin', credentialCount: 0, steps: s.steps.map((x) => (x.id === 'admin' ? { ...x, status: 'pending' as const, verified: false } : x)) })), '/baslangic?s=admin')
    expect(await screen.findByRole('heading', { name: 'Süper admin oluştur' })).toBeTruthy()
    expect(screen.getByLabelText(/Kullanıcı adı/)).toBeTruthy()
    expect(screen.getAllByLabelText(/^Parola/)).toHaveLength(2)
    const nav = screen.getByRole('navigation', { name: 'Kurulum adımları' })
    expect((within(nav).getByRole('button', { name: /^Yedekleme/ }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(nav).getByRole('button', { name: /^Ortam/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Neden gerekli?')).toBeTruthy()
  })

  it('admin formu: yerel doğrulama (kısa parola, uyuşmayan tekrar); geçerli girişte oluşturma çağrılır', async () => {
    const { AdminPanel } = await import('./panels')
    const create = vi.fn(() => Promise.resolve({ ok: true as const }))
    const status = (await createMockSetupApi().status()) as { ok: true; data: SetupStatusT }
    const ctx = { api: api(), status: { ...status.data, phase: 'pre-admin' as const }, step: { ...status.data.steps[0]!, status: 'pending' as const }, authed: false, busy: false, error: '', complete: vi.fn(), skip: vi.fn(), reload: vi.fn(() => Promise.resolve()), saveData: vi.fn(), back: vi.fn(), hasPrev: false }
    render(<MemoryRouter><AdminPanel ctx={ctx as never} create={create} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
    fireEvent.change(screen.getAllByLabelText(/^Parola/)[0]!, { target: { value: 'kisa' } })
    fireEvent.change(screen.getAllByLabelText(/^Parola/)[1]!, { target: { value: 'kisa' } })
    fireEvent.click(screen.getByRole('button', { name: /Süper admin oluştur/ }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/en az 12 karakter/)
    fireEvent.change(screen.getAllByLabelText(/^Parola/)[0]!, { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.change(screen.getAllByLabelText(/^Parola/)[1]!, { target: { value: 'baska-bir-parola-12' } })
    fireEvent.click(screen.getByRole('button', { name: /Süper admin oluştur/ }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/aynı değil/))
    expect(create).not.toHaveBeenCalled()
    fireEvent.change(screen.getAllByLabelText(/^Parola/)[1]!, { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.click(screen.getByRole('button', { name: /Süper admin oluştur/ }))
    await waitFor(() => expect(create).toHaveBeenCalledWith({ username: 'ceo', password: 'kirmizi-armut-12-gece' }))
  })

  it('admin oluşmuşsa onay mesajı ve isteğe bağlı passkey bağlantısı görünür; Devam açık', async () => {
    renderWizard(api(), '/baslangic?s=admin')
    expect(await screen.findByText(/Süper admin oluşturuldu/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ayarlar > Güvenlik/ }).getAttribute('href')).toBe('/ayarlar?t=guvenlik')
  })

  it('yedekleme: yapılandırma satırları ve "şimdi test yedeği al" sonucu', async () => {
    const testBackup = vi.fn(() => ok({ ok: true, bytes: 20480, ms: 90, code: 'ok' as const }))
    renderWizard(api({ testBackup }), '/baslangic?s=yedek')
    expect(await screen.findByRole('list', { name: 'Yedekleme denetimi' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi test yedeği al' }))
    expect(await screen.findByText(/Test yedeği başarılı/)).toBeTruthy()
    expect(testBackup).toHaveBeenCalledTimes(1)
  })

  it('yedek yapılandırması eksikse Devam kapalı ve düzeltme ipucu görünür', async () => {
    renderWizard(api({ backup: () => ok({ dirConfigured: false, dirWritable: false, recipientPresent: false, ageAvailable: false, jobsEnabled: true, backupCount: 0, lastBackup: null, ok: false }) }), '/baslangic?s=yedek')
    expect(await screen.findByText(/deploy\/backup\.pub/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Devam' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('ilk proje atlanabilir (içe aktarım); gerekli adımlar bitince Pano\'ya geçilir ve işaret yazılır', async () => {
    localStorage.removeItem(SETUP_DONE_KEY)
    const a = api()
    for (const id of ['admin', 'ortam', 'yedek'] as const) await a.complete(id)
    renderWizard(a, '/baslangic?s=proje')
    fireEvent.click(await screen.findByRole('button', { name: 'İçe aktaracağım, atla' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Ajan bağlantısı' })).toBeTruthy())
    // kalan adımları atla → bitti
    for (const name of ['Ajan bağlantısı', 'Bildirimler', 'Veri aktarımı', 'Penpot', 'Runner']) {
      await screen.findByRole('heading', { name })
      fireEvent.click(screen.getByRole('button', { name: 'Şimdilik atla' }))
    }
    expect(await screen.findByRole('list', { name: 'Kurulum özeti' })).toBeTruthy()
    const go = screen.getByRole('button', { name: "Pano'ya git" }) as HTMLButtonElement
    expect(go.disabled).toBe(false)
    fireEvent.click(go)
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/'))
    expect(localStorage.getItem(SETUP_DONE_KEY)).toBe('1')
  })

  it('bitti adımı: gerekli adım bekliyorsa Pano düğmesi kapalı ve eksikler yazılı', async () => {
    renderWizard(withStatus(api(), (s) => ({ ...s, complete: false, steps: s.steps.map((x) => (x.id === 'yedek' ? { ...x, status: 'pending' as const } : x)) })), '/baslangic?s=bitti')
    expect(await screen.findByText(/Gerekli adımlar bitmeden Pano'ya geçilemez: .*Yedekleme/)).toBeTruthy()
    expect((screen.getByRole('button', { name: "Pano'ya git" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('runner yoksa anahtar devre dışı ve not görünür; maliyet dengesi açıklanır', async () => {
    renderWizard(api(), '/baslangic?s=runner')
    expect(await screen.findByText(/Maliyet dengesi/)).toBeTruthy()
    expect((screen.getByRole('switch', { name: "Runner'ı etkinleştir" }) as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText(/bu kurulumda runner bileşeni yok/i)).toBeTruthy()
  })

  it('veri aktarımı: aktarıcı yoksa uyarı + anahtar kapalı; varsa komutlar ve işaret kaydı', async () => {
    const saveData = vi.fn((id, data) => api().saveData(id, data))
    renderWizard(withStatus(api({ saveData }), (s) => ({ ...s, importers: { bookstack: true, plane: false } })), '/baslangic?s=aktarim')
    expect(await screen.findByText('./stack tabtab import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız" --dry-run')).toBeTruthy()
    expect(screen.getByText('Bu sürümde yok')).toBeTruthy()
    const bs = screen.getByRole('region', { name: 'BookStack' })
    fireEvent.click(within(bs).getAllByRole('switch', { name: 'Tamamlandı' })[0]!)
    await waitFor(() => expect(saveData).toHaveBeenCalledWith('aktarim', { bsDry: true }))
    const pl = screen.getByRole('region', { name: 'Plane' })
    for (const sw of within(pl).getAllByRole('switch')) expect((sw as HTMLInputElement).disabled).toBe(true)
  })

  it('Penpot adresi doğrulanır ve kaydedilir', async () => {
    const saveData = vi.fn((id, data) => api().saveData(id, data))
    renderWizard(api({ saveData }), '/baslangic?s=penpot')
    fireEvent.change(await screen.findByLabelText('Penpot adresi'), { target: { value: 'javascript:x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByText(/ile başlayan bir adres girin/)).toBeTruthy()
    expect(saveData).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Penpot adresi'), { target: { value: 'https://penpot.home.arpa' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    await waitFor(() => expect(saveData).toHaveBeenCalledWith('penpot', { penpotUrl: 'https://penpot.home.arpa' }))
  })

  it('ajan bağlantısı: kopyalanabilir komutlarda düz token yok; bağlantı testi canlı sonucu gösterir', async () => {
    const watch = vi.fn((_id: string, cb: (e: 'connected') => void) => {
      setTimeout(() => cb('connected'), 10)
      return () => undefined
    })
    const a = withStatus(api({ watchAgent: watch }), (s) => ({ ...s, steps: s.steps.map((x) => (x.id === 'ajan' ? { ...x, data: { agentId: 'claude-code', tokenId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE' } } : x)) }))
    renderWizard(a, '/baslangic?s=ajan')
    await screen.findByRole('heading', { name: 'Ajan bağlantısı' })
    expect(document.body.textContent).not.toMatch(/tt_agent_[A-Za-z0-9]/)
    expect(await screen.findByText('Kopyalanabilir komutlar')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Bağlantıyı test et' }))
    expect(await screen.findByText('Ajan bağlandı.')).toBeTruthy()
    expect(watch).toHaveBeenCalledWith('01J9Z3K8M6Q4W2T7V5X1B0C8DE', expect.any(Function))
  })

  it('sunucu 401 verirse (kurulum bitmiş, giriş yok) girişe yönlenir', async () => {
    render(
      <MemoryRouter initialEntries={['/baslangic']}>
        <Routes>
          <Route path="baslangic" element={<SetupWizard api={api({ status: () => Promise.resolve({ ok: false as const, code: 'unauthenticated', reason: 'x', status: 401 }) })} />} />
          <Route path="giris" element={<p>GİRİŞ</p>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('GİRİŞ')).toBeTruthy()
  })
})

describe('SetupGate ve devam kartı', () => {
  it('gerekli adımlar bitmemişse /baslangic\'a yönlendirir; bitmişse içeriği gösterir', async () => {
    const run = (check: () => Promise<'wizard' | 'pass'>) =>
      render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="baslangic" element={<p>SİHİRBAZ</p>} />
            <Route path="*" element={<SetupGate check={check}><p>PANO</p></SetupGate>} />
          </Routes>
        </MemoryRouter>,
      )
    const a = run(() => Promise.resolve('wizard'))
    expect(await screen.findByText('SİHİRBAZ')).toBeTruthy()
    a.unmount()
    run(() => Promise.resolve('pass'))
    expect(await screen.findByText('PANO')).toBeTruthy()
    // ağ hatası geçirir (giriş ekranı kendi işini yapar)
    cleanupAll()
    run(() => Promise.reject(new Error('ağ')))
    expect(await screen.findByText('PANO')).toBeTruthy()
  })

  it('"Kurulum %x" kartı bekleyen adımları ve devam bağlantısını gösterir; tamamsa görünmez', async () => {
    const base = api()
    await base.complete('admin')
    await base.complete('ortam')
    render(<MemoryRouter><SetupResumeCard api={base} /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: /Kurulum %20/ })).toBeTruthy()
    expect(screen.getByText(/Bekleyen adımlar: Yedekleme/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Kuruluma devam et' }).getAttribute('href')).toBe('/baslangic?s=yedek')

    const all = api()
    for (const id of ['admin', 'ortam', 'yedek', 'proje', 'ajan', 'bildirim', 'aktarim', 'penpot', 'runner', 'bitti'] as const) await all.complete(id)
    const { container } = render(<MemoryRouter><SetupResumeCard api={all} /></MemoryRouter>)
    await new Promise((r) => setTimeout(r, 20))
    expect(container.textContent).toBe('')
  })
})

function cleanupAll() {
  document.body.innerHTML = ''
}

describe('sihirbaz yardım bağlantıları', () => {
  it('her ipucu çapası gerçek bir kılavuz başlığına işaret eder', async () => {
    const { CHECK_HINT, GUIDE, GUIDE_DATA_IMPORT } = await import('./setupText')
    const { GUIDES } = await import('../help/guides')
    const links = [...Object.values(CHECK_HINT).map((h) => h.anchor), `${GUIDE}#yedek`, GUIDE_DATA_IMPORT]
    for (const l of links) {
      const [, slug, id] = /^\/yardim\/([a-z-]+)#(.+)$/.exec(l) ?? []
      const g = GUIDES.find((x) => x.slug === slug)
      expect(g, l).toBeTruthy()
      expect(g!.sections.some((s) => s.id === id), l).toBe(true)
    }
  })
})
