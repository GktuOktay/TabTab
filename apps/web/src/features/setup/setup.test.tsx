/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentAccount } from '../../repo'
import { ImportWizard } from './ImportWizard'
import { PenpotWizard } from './PenpotWizard'
import { TerminalArt } from './art'
import { SetupCodeHelp } from './panels'
import { PhoneCa } from './PhoneCa'
import { encodeQr } from './qr'
import { SetupGate } from './SetupGate'
import { t } from '../dashboard/copy'
import { SetupResumeCard } from './SetupResumeCard'
import { SetupWizard } from './SetupWizard'
import { agencyGateExpiry } from './AgentPanel.lib'
import { AGENCY_GATE_SCOPES } from '@tabtab/domain'
import { createMockSetupApi, type SetupApi, type SetupEnvironmentT, type SetupStatusT } from './setupApi'
import { SETUP_DONE_KEY } from './setupText'

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })

const ENV_OK: SetupEnvironmentT = { ok: true, production: false, origin: 'http://localhost:5173', rpId: 'localhost', checks: [{ id: 'proxy', status: 'ok', code: 'ok' }, { id: 'tls', status: 'warn', code: 'origin_local_http' }, { id: 'rpid', status: 'ok', code: 'ok' }, { id: 'data', status: 'ok', code: 'ok' }, { id: 'backups', status: 'ok', code: 'ok' }, { id: 'anchors', status: 'ok', code: 'ok' }] }
const ENV_BAD: SetupEnvironmentT = { ...ENV_OK, ok: false, checks: ENV_OK.checks.map((c) => (c.id === 'rpid' ? { ...c, status: 'fail' as const, code: 'rpid_mismatch' } : c)) }

const accounts = vi.hoisted(() => ({ list: [] as unknown[] }))
vi.mock('../../data', async (orig) => ({ ...(await orig<typeof import('../../data')>()), useAgentAccounts: () => ({ data: accounts.list as AgentAccount[], status: 'ready', error: null }) }))

/** Mock API'yi geçersiz kılar; durum kaynağı mock'un belleğidir. */
const BK_NONE = { lastKind: null, lastFull: null, fullCount: 0, missingFiles: null, problem: null, totalBytes: 0 } as const
const BK_BASE = { dirConfigured: true, dirWritable: true, recipientPresent: true, ageAvailable: true, jobsEnabled: true, backupCount: 3, ok: true } as const
function api(over: Partial<SetupApi> = {}): SetupApi {
  return { ...createMockSetupApi(), ...over }
}
const withStatus = (base: SetupApi, patch: (s: SetupStatusT) => SetupStatusT): SetupApi => ({
  ...base,
  status: () => base.status().then((r) => (r.ok ? { ok: true as const, data: patch(r.data) } : r)),
})

const submitButton = () => screen.getByRole('button', { name: /Süper admin oluştur/ }) as HTMLButtonElement
const canSubmit = () => waitFor(() => expect(submitButton().disabled).toBe(false))

function Where() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname}{l.search}</p>
}
const renderWizard = (a: SetupApi, at = '/baslangic') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="baslangic" element={<SetupWizard api={a} />} />
        <Route path="baslangic/aktarim" element={<ImportWizard api={a} />} />
        <Route path="baslangic/penpot" element={<PenpotWizard api={a} />} />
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
  it('süs terminal çizimi kök kurulum komutunu gösterir (spec-0026 CB-4)', () => {
    const { container } = render(<TerminalArt />)
    expect(container.textContent).toContain('$ docker compose logs…')
    expect(container.textContent).not.toContain('./stack')
  })
  it('telefon kartı adımlardan önce bunun yalnız ./stack TLS kurulumu için olduğunu söyler (spec-0026 CB-5)', () => {
    const { container } = render(<PhoneCa />)
    const note = 'Bu adımlar ./stack ile yapılan TLS\'li kurulum içindir. Kök klasörde docker compose ile kurduysanız TabTab yalnız bu bilgisayardan açılır; telefon bağlanamaz.'
    const p = [...container.querySelectorAll('p')].find((el) => el.textContent === note)!
    expect(p).toBeTruthy()
    expect(p.compareDocumentPosition(screen.getByRole('list')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('./stack tabtab doctor')).toBeTruthy()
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
    expect(await screen.findByRole('heading', { name: 'Sonraki adımlar' })).toBeTruthy()
  })

  it('süper admin yokken: karşılama ekranı; sonraki ekranlara doğrudan gidiş karşılamaya döner; admin ekranı formu gösterir', async () => {
    const base = api()
    const pre = withStatus(base, (s) => ({ ...s, phase: 'pre-admin', credentialCount: 0, steps: s.steps.map((x) => (x.id === 'admin' ? { ...x, status: 'pending' as const, verified: false } : x)) }))
    const a = renderWizard(pre, '/baslangic?s=yedek')
    expect(await screen.findByRole('heading', { name: "TabTab'a hoş geldiniz" })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Kurulum ilerlemesi' })).toBeTruthy()
    a.unmount()
    renderWizard(pre, '/baslangic?s=admin')
    expect(await screen.findByRole('heading', { name: 'Süper admin oluştur' })).toBeTruthy()
    expect(screen.getByLabelText(/Kullanıcı adı/)).toBeTruthy()
    expect(screen.getAllByLabelText(/^Parola/)).toHaveLength(2)
    expect(screen.getByText('Neden gerekli?')).toBeTruthy()
  })

  it('çekirdek akış: karşılama → admin → yedek → bitti → Sonraki adımlar; proje olmadan tamamlanır, Pano\'ya geçilir', async () => {
    localStorage.removeItem(SETUP_DONE_KEY)
    const a = api()
    await a.complete('admin')
    renderWizard(a, '/baslangic')
    // admin hazır, yedek bekliyor: doğrudan yedek bilgi ekranı (nereye gittiği yazılı)
    expect(await screen.findByRole('heading', { name: 'Yedekleriniz nereye gider?' })).toBeTruthy()
    expect(screen.getAllByText(/\/backups/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/age/).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Anladım, devam' }))
    expect(await screen.findByRole('heading', { name: 'Kurulum tamam!' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki adımlara bak' }))
    expect(await screen.findByRole('heading', { name: 'Sonraki adımlar' })).toBeTruthy()
    // hiçbir proje yok; yine de kurulum tamam. Kartlar: proje, Claude, aktarım, Penpot...
    for (const t of ['Proje oluştur', "Claude'u bağla", 'Eski verileri taşı', "Penpot'u bağla"]) expect(screen.getByRole('heading', { name: t })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Eski verileri taşı/ }).getAttribute('href')).toBe('/baslangic/aktarim')
    expect(screen.getByRole('link', { name: /Penpot'u bağla/ }).getAttribute('href')).toBe('/baslangic/penpot')
    fireEvent.click(screen.getByRole('button', { name: "Pano'ya git" }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/'))
    expect(localStorage.getItem(SETUP_DONE_KEY)).toBe('1')
  })

  it('kurulum kodu yardımı: sunucuda okuma komutu, kopyala düğmesi ve dosya/günlük seçenekleri görünür', () => {
    render(<SetupCodeHelp />)
    expect(screen.getByRole('heading', { name: /Kurulum kodu nerede\?/ })).toBeTruthy()
    expect(screen.getByLabelText('Kurulum kodunu okuma komutu').textContent).toBe('docker compose exec tabtab cat /data/setup-code.txt')
    expect(screen.getByRole('button', { name: 'Kurulum kodunu okuma komutu: kopyala' })).toBeTruthy()
    expect(screen.getByLabelText('Günlükten kod bulma komutu').textContent).toContain("grep 'kurulum kodu'")
    expect(screen.getByLabelText('Docker ile günlükten okuma').textContent).toBe("docker compose logs tabtab | grep 'kurulum kodu'")
    expect(screen.getByLabelText('./stack ile dosyadan okuma').textContent).toBe('./stack tabtab setup-code')
    for (const l of ['Kurulum kodunu okuma komutu', 'Docker ile günlükten okuma']) expect(screen.getByLabelText(l).textContent).not.toContain('--project-name')
    expect(screen.getAllByRole('listitem').filter((li) => /^\d\./.test(li.textContent ?? '')).length).toBe(3)
  })

  it('admin oluşmuşsa parola sıfırlama için kök kurulum komutu görünür; yedek hatası kök günlük komutunu verir', async () => {
    const { AdminPanel } = await import('./panels')
    const { BACKUP_CODE_TEXT } = await import('./setupText')
    const status = (await createMockSetupApi().status()) as { ok: true; data: SetupStatusT }
    const ctx = { api: api(), status: { ...status.data, phase: 'ready' as const }, step: status.data.steps[0]!, authed: true, busy: false, error: '', complete: vi.fn(), skip: vi.fn(), reload: vi.fn(() => Promise.resolve()), saveData: vi.fn(), back: vi.fn(), hasPrev: false }
    const { container } = render(<MemoryRouter><AdminPanel ctx={ctx as never} onKey={vi.fn()} /></MemoryRouter>)
    expect(container.textContent).toContain('docker compose exec tabtab node apps/server/dist/cli.js reset-password')
    expect(BACKUP_CODE_TEXT.failed).toContain('docker compose logs tabtab')
  })

  it('admin formu: yerel doğrulama (kısa parola, uyuşmayan tekrar); geçerli girişte oluşturma çağrılır', async () => {
    const { AdminPanel } = await import('./panels')
    const create = vi.fn(() => Promise.resolve({ ok: true as const, data: { recoveryKey: 'a b' } }))
    const status = (await createMockSetupApi().status()) as { ok: true; data: SetupStatusT }
    const ctx = { api: api(), status: { ...status.data, phase: 'pre-admin' as const }, step: { ...status.data.steps[0]!, status: 'pending' as const }, authed: false, busy: false, error: '', complete: vi.fn(), skip: vi.fn(), reload: vi.fn(() => Promise.resolve()), saveData: vi.fn(), back: vi.fn(), hasPrev: false }
    render(<MemoryRouter><AdminPanel ctx={ctx as never} create={create} onKey={vi.fn()} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
    fireEvent.change(screen.getAllByLabelText(/^Parola/)[0]!, { target: { value: 'kisa' } })
    fireEvent.change(screen.getAllByLabelText(/^Parola/)[1]!, { target: { value: 'kisa' } })
    await canSubmit()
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

  describe('admin formu origin uyarısı (spec-0009 AC-15b)', () => {
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })
    const fill = async (create: ReturnType<typeof vi.fn>, canonicalOrigin?: string) => {
      const { repo } = await import('../../repo')
      vi.spyOn(repo.auth, 'status').mockResolvedValue({ ok: true, data: { adminExists: false, setupCodeRequired: false, passkeyLogin: false, ...(canonicalOrigin ? { canonicalOrigin } : {}) } })
      const { AdminPanel } = await import('./panels')
      const status = (await createMockSetupApi().status()) as { ok: true; data: SetupStatusT }
      const ctx = { api: api(), status: { ...status.data, phase: 'pre-admin' as const }, step: { ...status.data.steps[0]!, status: 'pending' as const }, authed: false, busy: false, error: '', complete: vi.fn(), skip: vi.fn(), reload: vi.fn(() => Promise.resolve()), saveData: vi.fn(), back: vi.fn(), hasPrev: false }
      render(<MemoryRouter><AdminPanel ctx={ctx as never} create={create as never} onKey={vi.fn()} /></MemoryRouter>)
      await canSubmit()
      fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
      fireEvent.change(screen.getAllByLabelText(/^Parola/)[0]!, { target: { value: 'kirmizi-armut-12-gece' } })
      fireEvent.change(screen.getAllByLabelText(/^Parola/)[1]!, { target: { value: 'kirmizi-armut-12-gece' } })
      fireEvent.click(screen.getByRole('button', { name: /Süper admin oluştur/ }))
      return screen.findByRole('alert')
    }

    it("code 'origin' + canonicalOrigin -> uyarı + bağlantı", async () => {
      vi.stubGlobal('location', new URL('http://127.0.0.1:7300/baslangic?s=admin'))
      const alert = await fill(vi.fn(() => Promise.resolve({ ok: false as const, code: 'origin', reason: 'başka metin' })), 'http://localhost:7300')
      expect(alert.textContent).toBe('Bu sayfayı http://localhost:7300 adresinden açın.')
      expect(screen.getByRole('link', { name: /adresine git/ }).getAttribute('href')).toBe('http://localhost:7300/baslangic')
    })

    it("code 'origin', canonicalOrigin yok -> genel metin", async () => {
      vi.stubGlobal('location', new URL('http://localhost:7300/baslangic'))
      const alert = await fill(vi.fn(() => Promise.resolve({ ok: false as const, code: 'origin', reason: 'x' })))
      expect(alert.textContent).toBe('İstek kaynağı kabul edilmedi.')
    })

    it('başka kodda r.reason aynen, bildirim yok', async () => {
      vi.stubGlobal('location', new URL('http://localhost:7300/baslangic'))
      const alert = await fill(vi.fn(() => Promise.resolve({ ok: false as const, code: 'rate_limited', reason: 'Admin zaten var.' })), 'http://localhost:7300')
      expect(alert.textContent).toBe('Admin zaten var.')
    })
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

  describe('yedek durumu (CB-13)', () => {
    const withBackup = (d: Record<string, unknown>) => api({ backup: () => ok({ ...BK_BASE, lastBackup: 'daily-20261214.full.age', ...BK_NONE, ...d } as never) })
    it('yüklenirken "Yedek durumu okunuyor…" görünür', async () => {
      renderWizard(api({ backup: () => new Promise(() => {}) }), '/baslangic?s=yedek')
      expect((await screen.findByText('Yedek durumu okunuyor…')).closest('[role="status"]')).toBeTruthy()
    })
    it('okunamazsa alert gösterir, hazır demez', async () => {
      renderWizard(api({ backup: () => Promise.resolve({ ok: false as const, reason: 'Sunucuya ulaşılamadı.' } as never) }), '/baslangic?s=yedek')
      expect((await screen.findByText('Sunucuya ulaşılamadı.')).closest('[role="alert"]')).toBeTruthy()
      expect(screen.queryByText(/Yedekleme hazır/)).toBeNull()
      expect(screen.queryByText('Yedek durumu okunuyor…')).toBeNull()
    })
    it('full: son tam yedek tarihi ve "yüklenen dosyalar dahil"', async () => {
      renderWizard(withBackup({ lastKind: 'full', lastFull: 'daily-20261214.full.age', fullCount: 2 }), '/baslangic?s=yedek')
      expect((await screen.findByText('Yedekleme hazır. Son tam yedek: 14 Aralık 2026, yüklenen dosyalar dahil.')).closest('[role="status"]')).toBeTruthy()
    })
    it('partial: eksik dosya sayısı ve son tam yedek (yoksa "yok")', async () => {
      const r = renderWizard(withBackup({ lastKind: 'partial', lastFull: 'weekly-20261207.full.age', missingFiles: 4, problem: 'files_missing', ok: false }), '/baslangic?s=yedek')
      expect(await screen.findByText('Son yedekte 4 dosya eksik. Son tam yedek: 7 Aralık 2026.')).toBeTruthy()
      r.unmount()
      renderWizard(withBackup({ lastKind: 'partial', lastFull: null, missingFiles: 1, ok: false }), '/baslangic?s=yedek')
      expect(await screen.findByText('Son yedekte 1 dosya eksik. Son tam yedek: yok.')).toBeTruthy()
    })
    it('partial, sayı bilinmiyorsa sayısız cümle', async () => {
      renderWizard(withBackup({ lastKind: 'partial', lastFull: null, missingFiles: null, ok: false }), '/baslangic?s=yedek')
      expect(await screen.findByText('Son yedekte bazı yüklenen dosyalar eksik. Son tam yedek: yok.')).toBeTruthy()
    })
    it('db: yalnız veritabanı ve neden (sorun kodu yoksa nedensiz)', async () => {
      const r = renderWizard(withBackup({ lastKind: 'db', problem: 'no_space', ok: false }), '/baslangic?s=yedek')
      expect(await screen.findByText('Son yedekte yalnız veritabanı var, yüklenen dosyalar yok.')).toBeTruthy()
      expect(screen.getByText(/Yedek diskinde yer kalmadı/)).toBeTruthy()
      r.unmount()
      renderWizard(withBackup({ lastKind: 'db', problem: null, ok: false }), '/baslangic?s=yedek')
      expect(await screen.findByText('Son yedekte yalnız veritabanı var, yüklenen dosyalar yok.')).toBeTruthy()
      expect(screen.queryByText(/Yedek diskinde/)).toBeNull()
    })
    it('yedek yok: bugünkü metin korunur', async () => {
      renderWizard(withBackup({ backupCount: 0, lastBackup: null }), '/baslangic?s=yedek')
      expect(await screen.findByText('Yedekleme hazır.')).toBeTruthy()
    })
    it('test yedeği "incomplete" anlaşılır metin verir', async () => {
      renderWizard(api({ testBackup: () => ok({ ok: false, bytes: 0, ms: 5, code: 'incomplete' as const }) }), '/baslangic?s=yedek')
      fireEvent.click(await screen.findByRole('button', { name: 'Şimdi test yedeği al' }))
      expect(await screen.findByText(/yüklenen dosyalardan bazıları eksik/)).toBeTruthy()
    })
  })

  it('yedek yapılandırması eksikse takılmaz: ipucu görünür, "Anladım, devam" adımı atlar ve ilerler', async () => {
    const skip = vi.fn((id) => api().skip(id))
    const complete = vi.fn((id) => api().complete(id))
    renderWizard(api({ skip, complete, backup: () => ok({ dirConfigured: false, dirWritable: false, recipientPresent: false, ageAvailable: false, jobsEnabled: true, backupCount: 0, lastBackup: null, ...BK_NONE, ok: false }) }), '/baslangic?s=yedek')
    expect(await screen.findByText(/deploy\/backup\.pub/)).toBeTruthy()
    expect(screen.getByText(/henüz tam hazır değil/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Anladım, devam' }))
    await waitFor(() => expect(skip).toHaveBeenCalledWith('yedek'))
    expect(complete).not.toHaveBeenCalled()
    expect(await screen.findByRole('heading', { name: 'Kurulum tamam!' })).toBeTruthy()
  })

  it('proje isteğe bağlı: "Şimdilik atla" Sonraki adımlar\'a döner', async () => {
    const a = api()
    await a.complete('admin')
    renderWizard(a, '/baslangic?s=proje')
    expect(await screen.findByRole('heading', { name: 'Proje oluştur' })).toBeTruthy()
    expect(screen.getByText('İsteğe bağlı')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Şimdilik atla' }))
    expect(await screen.findByRole('heading', { name: 'Sonraki adımlar' })).toBeTruthy()
    expect(screen.getAllByText('Atlandı').length).toBeGreaterThan(0)
  })

  it('bitti ekranı: süper admin yoksa düğmeler kapalı', async () => {
    renderWizard(withStatus(api(), (s) => ({ ...s, complete: false, steps: s.steps.map((x) => (x.id === 'admin' ? { ...x, status: 'pending' as const } : x)) })), '/baslangic?s=bitti')
    expect(await screen.findByText(/Süper admin oluşturulmadan kurulum bitirilemez/)).toBeTruthy()
    expect((screen.getByRole('button', { name: "Pano'ya git" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it.each(['runner', 'olmayan'])('?s=%s bilinmeyen ekrandır: ilk açık adım gösterilir (spec-0029 REQ-10)', async (screenKey) => {
    renderWizard(api(), `/baslangic?s=${screenKey}`)
    expect(await screen.findByRole('button', { name: 'Anladım, devam' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/runner/i)
  })

  it('kurulum adımlarında ve Sonraki adımlar kartlarında runner yoktur (spec-0029 REQ-10)', async () => {
    const st = await createMockSetupApi().status()
    expect(st.ok && st.data.steps.map((x) => x.id as string)).not.toContain('runner')
    renderWizard(api(), '/baslangic?s=sonraki')
    expect(await screen.findByRole('heading', { name: 'Sonraki adımlar' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/runner/i)
  })

  it('veri aktarımı kendi rotasında sihirbaz: kaynak seç → dosya → deneme → işaret kaydı; kurulum sihirbazında artık yok', async () => {
    const saveData = vi.fn((id, data) => api().saveData(id, data))
    const complete = vi.fn((id) => api().complete(id))
    renderWizard(withStatus(api({ saveData, complete }), (s) => ({ ...s, importers: { bookstack: true, plane: false } })), '/baslangic/aktarim')
    expect(await screen.findByRole('heading', { name: 'Nereden taşıyoruz?' })).toBeTruthy()
    expect(screen.getByText('Bu sürümde yok')).toBeTruthy() // Plane
    fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    expect(await screen.findByLabelText('Dökümü sunucuya koy')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    expect(await screen.findByText('docker compose exec tabtab node apps/server/dist/cli.js import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız" --dry-run')).toBeTruthy()
    expect(screen.getByText('./stack tabtab import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız" --dry-run')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: 'Tamamlandı' }))
    await waitFor(() => expect(saveData).toHaveBeenCalledWith('aktarim', { bsDry: true }))
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Bitir ve Sonraki adımlara dön' }))
    await waitFor(() => expect(complete).toHaveBeenCalledWith('aktarim'))
    expect(await screen.findByRole('heading', { name: 'Sonraki adımlar' })).toBeTruthy()
  })

  it('Penpot kendi rotasında sihirbaz: adres doğrulanır ve kaydedilir; atla Sonraki adımlar\'a döner', async () => {
    const saveData = vi.fn((id, data) => api().saveData(id, data))
    renderWizard(api({ saveData }), '/baslangic/penpot')
    expect(await screen.findByRole('heading', { name: 'Penpot nedir?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    fireEvent.change(await screen.findByLabelText('Penpot adresi'), { target: { value: 'javascript:x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByText(/ile başlayan bir adres girin/)).toBeTruthy()
    expect(saveData).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Penpot adresi'), { target: { value: 'https://penpot.example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    await waitFor(() => expect(saveData).toHaveBeenCalledWith('penpot', { penpotUrl: 'https://penpot.example.com' }))
    fireEvent.click(screen.getByRole('button', { name: 'Şimdilik atla' }))
    expect(await screen.findByRole('heading', { name: 'Sonraki adımlar' })).toBeTruthy()
  })

  it('Claude tek düğme: tüm projeler + 365 gün istenir, komutta düz token yok, bağlantı kendiliğinden izlenir', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => ok({ agentId: 'claude-code', tokenId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', command: "curl -fsSL 'http://localhost:7300/api/v1/setup/claude-install?code=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' | sh", expiresAt: '2026-11-23T10:10:00.000Z' }))
    const watch = vi.fn((_id: string, cb: (e: 'connected') => void) => {
      setTimeout(() => cb('connected'), 10)
      return () => undefined
    })
    renderWizard(api({ claudeConnect, watchAgent: watch }), '/baslangic?s=ajan')
    await screen.findByRole('heading', { name: "Claude'u bağla" })
    expect(screen.getByText(/Tüm projeler · 1 yıl geçerli/)).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /Claude'u bağla/ }))
    expect(await screen.findByLabelText('Kurulum komutu')).toBeTruthy()
    expect(claudeConnect).toHaveBeenCalledTimes(1)
    expect(claudeConnect.mock.calls[0]![0]).toMatchObject({ projects: '*', ttlDays: 365 })
    expect((claudeConnect.mock.calls[0]![0] as { scopes: string[] }).scopes.some((x) => x.startsWith('gate:'))).toBe(false)
    expect(screen.getByLabelText('Kurulum komutu').textContent).toContain('curl -fsSL')
    expect(document.body.textContent).not.toMatch(/tt_agent_[A-Za-z0-9]/)
    // izleme otomatik başlar (düğmeye basmadan) ve bağlanınca başarı görünür
    expect(await screen.findByText('Ajan bağlandı.')).toBeTruthy()
    expect(watch).toHaveBeenCalledWith('01J9Z3K8M6Q4W2T7V5X1B0C8DE', expect.any(Function))
    expect(document.body.textContent).not.toMatch(/runner|ajan kiti/i)
  })

  it('Özelleştir: Claude Code izin listesinde kapı kapsamı yoktur', async () => {
    renderWizard(api(), '/baslangic?s=ajan')
    await screen.findByRole('heading', { name: "Claude'u bağla" })
    fireEvent.click(screen.getByText('Özelleştir'))
    expect(screen.getByRole('checkbox', { name: 'Spec yazma' })).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /^Kapı:/ })).toBeNull()
  })

  it('Özelleştir: süre ve proje kapsamı; seçili projeler boşken bağlama kapalı; sunucu hatası gösterilir', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => Promise.resolve({ ok: false as const, code: 'forbidden', reason: 'Yetkiniz yok.', status: 403 }))
    renderWizard(api({ claudeConnect }), '/baslangic?s=ajan')
    await screen.findByRole('heading', { name: "Claude'u bağla" })
    fireEvent.click(screen.getByText('Özelleştir'))
    fireEvent.change(screen.getByLabelText('Süre'), { target: { value: '30' } })
    expect(screen.getByText(/Tüm projeler · 30 gün geçerli/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Claude'u bağla/ }))
    expect(await screen.findByText('Yetkiniz yok.')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Seçili projeler' }))
    expect((screen.getByRole('button', { name: /Claude'u bağla/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Özelleştir: "Proje açma" işaretliyken 422 alan hatası ilgili alanın altında gösterilir', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => Promise.resolve({ ok: false as const, code: 'validation', reason: 'ham sunucu metni', status: 422, fields: ['scopes'] }))
    renderWizard(api({ claudeConnect }), '/baslangic?s=ajan')
    await screen.findByRole('heading', { name: "Claude'u bağla" })
    fireEvent.click(screen.getByText('Özelleştir'))
    const box = screen.getByRole('checkbox', { name: t('agents.token.scope.projects.label') })
    fireEvent.click(box)
    fireEvent.click(screen.getByRole('button', { name: /Claude'u bağla/ }))
    const alert = await screen.findByText(t('agents.token.scope.projects.error.allProjects'))
    expect(alert.getAttribute('role')).toBe('alert')
    expect(box.getAttribute('aria-describedby')).toContain(alert.id)
    expect(screen.queryByText('Bağlantı kurulamadı. Yeniden deneyin.')).toBeNull()
    expect(document.body.textContent).not.toContain('ham sunucu metni')
  })

  it('Özelleştir: ttlDays 422 hatası süre alanının altında gösterilir', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => Promise.resolve({ ok: false as const, code: 'validation', reason: 'x', status: 422, fields: ['ttlDays'] }))
    renderWizard(api({ claudeConnect }), '/baslangic?s=ajan')
    await screen.findByRole('heading', { name: "Claude'u bağla" })
    fireEvent.click(screen.getByText('Özelleştir'))
    fireEvent.click(screen.getByRole('checkbox', { name: t('agents.token.scope.projects.label') }))
    fireEvent.click(screen.getByRole('button', { name: /Claude'u bağla/ }))
    const alert = await screen.findByText(t('agents.token.scope.projects.error.ttl'))
    expect(alert.getAttribute('role')).toBe('alert')
    expect(screen.getByLabelText('Süre').getAttribute('aria-describedby')).toContain(alert.id)
  })

  it('izleme zaman aşımına uğrarsa kod süresi içinde kendiliğinden yeniden beklenir', async () => {
    let n = 0
    const watch = vi.fn((_id: string, cb: (e: 'timeout' | 'connected') => void) => {
      n += 1
      const e = n < 3 ? 'timeout' : 'connected'
      setTimeout(() => cb(e), 5)
      return () => undefined
    })
    renderWizard(api({ watchAgent: watch }), '/baslangic?s=ajan')
    await screen.findByRole('heading', { name: "Claude'u bağla" })
    fireEvent.click(screen.getByRole('button', { name: /Claude'u bağla/ }))
    expect(await screen.findByText('Ajan bağlandı.')).toBeTruthy()
    expect(watch).toHaveBeenCalledTimes(3)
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
    expect(await screen.findByRole('heading', { name: /Kurulum %22/ })).toBeTruthy()
    expect(screen.getByText(/Yapılabilecek adımlar: Yedekleme/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Kuruluma devam et' }).getAttribute('href')).toBe('/baslangic?s=sonraki')

    const all = api()
    for (const id of ['admin', 'ortam', 'yedek', 'proje', 'ajan', 'bildirim', 'aktarim', 'penpot', 'bitti'] as const) await all.complete(id)
    const { container } = render(<MemoryRouter><SetupResumeCard api={all} /></MemoryRouter>)
    await new Promise((r) => setTimeout(r, 20))
    expect(container.textContent).toBe('')
  })
})

function cleanupAll() {
  document.body.innerHTML = ''
}

describe('aktarım komutları iki kurulum için (spec-0026 CB-1, CB-2)', () => {
  const BS = 'import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız"'
  const PL = 'import-plane /data/import/plane.json --map "SRI=KOD"'
  it.each([
    ['BookStack', 'bs.json', [`${BS} --dry-run`, BS, 'import-verify --source bookstack /data/import/bs.json']],
    ['Plane', 'plane.json', [`${PL} --dry-run`, PL, 'import-verify --source plane /data/import/plane.json']],
  ])('%s: dosyayı koyma ve üç komut, önce kök sonra ./stack', async (title, file, args) => {
    renderWizard(withStatus(api(), (s) => ({ ...s, importers: { bookstack: true, plane: true } })), '/baslangic/aktarim')
    fireEvent.click(await screen.findByRole('radio', { name: new RegExp(title) }))
    const next = () => fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    const text = (label: string) => screen.getByLabelText(label).textContent
    const inOrder = (a: string, b: string) => expect(screen.getByLabelText(a).compareDocumentPosition(screen.getByLabelText(b)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const leads = () => [...document.querySelectorAll('p.small')].map((p) => p.textContent)
    const LEADS = ['Kök klasörde docker compose ile kurduysanız:', './stack ile kurduysanız:']
    next()
    expect(text('Dökümü sunucuya koy')).toBe(`docker compose exec -T tabtab sh -c 'umask 077 && mkdir -p /data/import && cat > /data/import/${file}' < ./${file}`)
    expect(text('Dökümü sunucuya koy (./stack)')).toBe(`./stack tabtab import-put ./${file}`)
    inOrder('Dökümü sunucuya koy', 'Dökümü sunucuya koy (./stack)')
    expect(leads()).toEqual(expect.arrayContaining(LEADS))
    const labels = ['1. Deneme çalıştırma (hiçbir şey yazmaz)', '2. Gerçek aktarım', '3. Doğrulama']
    for (const [i, l] of labels.entries()) {
      next()
      const label = `${title} ${l}`
      expect(text(label)).toBe(`docker compose exec tabtab node apps/server/dist/cli.js ${args[i]}`)
      expect(text(`${label} (./stack)`)).toBe(`./stack tabtab ${args[i]}`)
      inOrder(label, `${label} (./stack)`)
      expect(screen.getByRole('button', { name: `${label}: kopyala` })).toBeTruthy()
      expect(screen.getByRole('button', { name: `${label} (./stack): kopyala` })).toBeTruthy()
      expect(leads()).toEqual(expect.arrayContaining(LEADS))
    }
  })
})

describe('geçiş kılavuzu iki kurulumu da anlatır (spec-0026 CB-6)', () => {
  const md = readFileSync('../../docs/kilavuz/gecis.md', 'utf8')
  const code = [...md.matchAll(/^```[a-z]*\n([\s\S]*?)^```/gm)].flatMap((m) => m[1]!.split('\n'))
  const inline = [...md.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!)
  const commands = [...code, ...inline].map((l) => l.trim())
  const rootArgs = commands.flatMap((l) => /^docker compose exec (?:-e \S+ )*tabtab node apps\/server\/dist\/cli\.js (.+)$/.exec(l)?.[1] ?? [])
  it('her ./stack aktarım ve yedek komutunun kök karşılığı var', () => {
    const stack = commands.flatMap((l) => /^\.\/stack tabtab ((?:import-(?!put)|backup).*)$/.exec(l)?.[1] ?? [])
    expect(stack.length).toBeGreaterThan(5)
    expect(stack.filter((a) => !rootArgs.includes(a))).toEqual([])
    for (const f of ['plane.token', '<dosya>']) expect(md).toContain(`cat > /data/import/${f}`)
    expect(code.filter((l) => l.includes('cat > /data/import/<dosya>'))).toHaveLength(1)
  })
  it('eski proje adı, ikinci geri dönüş kopyası ve cp talimatı yok; fetch belirteçleri geçirir', () => {
    expect(md).not.toContain('--project-name')
    expect(code.join('\n')).not.toContain('docker compose cp')
    expect(md).not.toMatch(/tabtab restore/)
    expect(md).toContain('/yardim/kurulum#geri-yukleme')
    expect(md).toContain('docker compose exec -e BOOKSTACK_TOKEN_ID -e BOOKSTACK_TOKEN_SECRET tabtab node apps/server/dist/cli.js import-bookstack --fetch')
    expect(commands).toContain('docker compose exec tabtab rm -rf /data/import')
    expect(commands).toContain('docker exec tabtab-tabtab-1 rm -rf /data/import')
    expect(commands).toContain('docker compose exec tabtab mkdir -p -m 700 /data/import')
    expect(commands).toContain('docker exec tabtab-tabtab-1 mkdir -p -m 700 /data/import')
  })
})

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

describe('sihirbaz yerleşimi', () => {
  it('sayfa kendi kaydırma kabıdır (body overflow:hidden olduğundan): tam yükseklik + overflow-y:auto; telefonda tek sütun kuralları var', () => {
    const css = readFileSync('src/features/setup/setup.css', 'utf8')
    const page = /\.sw-page\s*\{([^}]*)\}/.exec(css)![1]!
    expect(page).toMatch(/overflow-y:\s*auto/)
    expect(page).toMatch(/height:\s*100d?vh/)
    expect(page).not.toMatch(/min-height:\s*100vh/)
    expect(css).toMatch(/@media \(max-width: 760px\)[\s\S]*\.sw-tiles \{ grid-template-columns: minmax\(0, 1fr\)/)
    const auth = readFileSync('src/features/auth/auth.css', 'utf8')
    expect(/\.auth-page\s*\{([^}]*)\}/.exec(auth)![1]).toMatch(/overflow-y:\s*auto/)
  })
})

describe('Ajan paneli: agency-gate (AC-12 UI, AC-18)', () => {
  const GATE_OK = { agentId: 'agency-gate', tokenId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', command: "curl -fsSL 'http://localhost:7300/api/v1/setup/agency-gate-install?code=abc' | sh", expiresAt: '2026-11-23T10:10:00.000Z' }
  const pick = async (a: SetupApi) => {
    renderWizard(a, '/baslangic?s=ajan')
    fireEvent.click(await screen.findByRole('radio', { name: /Agency gate/ }))
  }
  it('varsayilan: yedi izin, kapi izinleri kapali (tiklanamaz), TTL 90', async () => {
    expect(AGENCY_GATE_SCOPES).toEqual(['read', 'write:comments', 'write:questions', 'write:issues', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board'])
    await pick(api())
    expect(screen.getByText(/Tüm projeler · 90 gün geçerli · 7 izin/)).toBeTruthy()
    for (const n of [/Kapı: appsec/, /Kapı: spec-critic/, /Kapı: architecture-board/]) expect((screen.getByRole('checkbox', { name: n }) as HTMLInputElement).disabled).toBe(true)
  })
  it('baglan: role agency-gate, 90 gun, tum projeler; basari: komut + kod suresi, token degeri yok', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => ok(GATE_OK))
    await pick(api({ claudeConnect }))
    fireEvent.click(screen.getByRole('button', { name: /Agency gate'i bağla/ }))
    expect(await screen.findByText(/agency-gate-install/)).toBeTruthy()
    expect(claudeConnect.mock.calls[0]![0]).toMatchObject({ role: 'agency-gate', projects: '*', ttlDays: 90, scopes: AGENCY_GATE_SCOPES })
    expect(screen.getByText(/10 dakika/)).toBeTruthy()
    expect(screen.queryByText(/tt_agent_/)).toBeNull()
  })
  it('yukleniyor: dugme loading iken tekrar basilamaz', async () => {
    let release!: () => void
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => new Promise((r) => { release = () => r(ok(GATE_OK)) }))
    await pick(api({ claudeConnect }))
    fireEvent.click(screen.getByRole('button', { name: /Agency gate'i bağla/ }))
    await waitFor(() => expect((screen.getByRole('button', { name: /Agency gate'i bağla/ }) as HTMLButtonElement).disabled).toBe(true))
    release()
    await screen.findByText(/agency-gate-install/)
  })
  it('hata: insecure_origin -> "https ya da localhost" ve form korunur', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => Promise.resolve({ ok: false as const, code: 'insecure_origin', reason: 'x', status: 422 }))
    await pick(api({ claudeConnect }))
    fireEvent.click(screen.getByRole('button', { name: /Agency gate'i bağla/ }))
    expect(((await screen.findByRole('alert')).textContent ?? '')).toMatch(/adres güvenli değil\. https ya da localhost/i)
    expect(screen.getByRole('radio', { name: /Agency gate/ })).toHaveProperty('checked', true)
  })
  it('yetkisiz (401): giris istenir', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => Promise.resolve({ ok: false as const, code: 'unauthorized', reason: 'x', status: 401 }))
    await pick(api({ claudeConnect }))
    fireEvent.click(screen.getByRole('button', { name: /Agency gate'i bağla/ }))
    expect(((await screen.findByRole('alert')).textContent ?? '')).toMatch(/Oturumunuz kapalı\. Giriş yapıp yeniden deneyin\./)
  })
  it('forbidden (403): sabit "Yetkiniz yok." metni; ham gerekçe gösterilmez', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => Promise.resolve({ ok: false as const, code: 'forbidden', reason: 'SECRET-INTERNAL-DETAIL', status: 403 }))
    await pick(api({ claudeConnect }))
    fireEvent.click(screen.getByRole('button', { name: /Agency gate'i bağla/ }))
    const t = (await screen.findByRole('alert')).textContent ?? ''
    expect(t).toMatch(/Yetkiniz yok\./)
    expect(t).not.toMatch(/SECRET-INTERNAL-DETAIL/)
  })
  it('önceden bağlanmış agency-gate token: gerçek bitiş ve 14 gün uyarısı listelenir; iptal edilmiş gösterilmez', async () => {
    const day = 86_400_000
    const tok = (id: string, d: number, over: Record<string, unknown> = {}) => ({ id, prefix: `tt_agent_${id}`, scopes: ['read'], projects: '*', expiresAt: new Date(Date.now() + d * day).toISOString(), lastUsedAt: null, revokedAt: null, pausedAt: null, ...over })
    accounts.list = [{ id: 'agency-gate', displayName: 'Agency gate', pausedAt: null, tokens: [tok('old1', 5), tok('old2', 60), tok('gone', 3, { revokedAt: new Date().toISOString() })] }]
    try {
      await pick(api())
      expect(await screen.findAllByText(/Son kullanma/)).toHaveLength(2)
      expect(screen.getByText(/\(5 gün kaldı\)/)).toBeTruthy()
      expect(screen.getByText(/\(60 gün kaldı\)/)).toBeTruthy()
      expect(screen.getAllByRole('alert')).toHaveLength(1)
      expect(screen.getByRole('alert').textContent).toMatch(/yakında doluyor/)
    } finally {
      accounts.list = []
    }
  })
  it('bilinmeyen kod: genel metin, sunucu gerekçesi gösterilmez', async () => {
    const claudeConnect = vi.fn<SetupApi['claudeConnect']>(() => Promise.resolve({ ok: false as const, code: 'weird', reason: 'SECRET-INTERNAL-DETAIL', status: 500 }))
    await pick(api({ claudeConnect }))
    fireEvent.click(screen.getByRole('button', { name: /Agency gate'i bağla/ }))
    const t = (await screen.findByRole('alert')).textContent ?? ''
    expect(t).toMatch(/Bağlantı kurulamadı\. Yeniden deneyin\./)
    expect(t).not.toMatch(/SECRET-INTERNAL-DETAIL/)
  })
  it('token satiri: son kullanma + ayni kullanici notu', async () => {
    await pick(api({ claudeConnect: () => ok(GATE_OK) }))
    fireEvent.click(screen.getByRole('button', { name: /Agency gate'i bağla/ }))
    await screen.findByText(/agency-gate-install/)
    expect(screen.getByText(/Son kullanma/)).toBeTruthy()
    expect(screen.getByText(/aynı kullanıcıyla çalışan programlar/i)).toBeTruthy()
  })
  it('uyari 14 gunde baslar, 15te degil', () => {
    const now = Date.parse('2026-12-01T00:00:00Z')
    const at = (d: number) => new Date(now + d * 86_400_000).toISOString()
    expect(agencyGateExpiry(at(15), now).warn).toBe(false)
    expect(agencyGateExpiry(at(14), now).warn).toBe(true)
    expect(agencyGateExpiry(at(-1), now)).toMatchObject({ warn: true, expired: true })
  })
})

describe('SetupPage logo (spec-0015 AC-5, AC-11)', () => {
  const lockup = (c: HTMLElement) => c.querySelector('.sw-top .logo-lockup svg.logo-mark')!

  it('lockup: TabTab bir kez, Kurulum görünür, işaret aria-hidden lm-s 28', async () => {
    const { SetupPage } = await import('./Shell')
    const { container } = render(<MemoryRouter><SetupPage>x</SetupPage></MemoryRouter>)
    expect(screen.getAllByText('TabTab')).toHaveLength(1)
    expect(screen.getByText('Kurulum')).toBeTruthy()
    const m = lockup(container)
    expect(m.getAttribute('aria-hidden')).toBe('true')
    expect(m.getAttribute('width')).toBe('28')
    expect(m.classList.contains('lm-s')).toBe(true)
    expect(container.querySelector('.sw-brand')).toBeNull()
  })

  it('animate varsayılan false: giriş animasyonu yok', async () => {
    vi.resetModules()
    const { SetupPage } = await import('./Shell')
    const { container } = render(<MemoryRouter><SetupPage>x</SetupPage></MemoryRouter>)
    expect(lockup(container).classList.contains('lm-in')).toBe(false)
  })

  it('ilk bağlanmada animate lm-in verir; yeniden render ve ikinci bağlanma vermez', async () => {
    vi.resetModules()
    const { SetupPage } = await import('./Shell')
    const first = render(<MemoryRouter><SetupPage animate>x</SetupPage></MemoryRouter>)
    expect(lockup(first.container).classList.contains('lm-in')).toBe(true)
    first.rerender(<MemoryRouter><SetupPage animate>y</SetupPage></MemoryRouter>)
    expect(lockup(first.container).classList.contains('lm-in')).toBe(true)
    first.unmount()
    const second = render(<MemoryRouter><SetupPage animate>z</SetupPage></MemoryRouter>)
    expect(lockup(second.container).classList.contains('lm-in')).toBe(false)
  })
})

describe('hesap adımı durumları (spec-0025 AC-11)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const NOT_NEEDED = 'Bu bilgisayardan bağlandığınız için kurulum kodu gerekmiyor.'
  const NEEDED = 'Kurulum kodu gerekiyor: sunucu bu bağlantıyı bu bilgisayardan saymıyor ya da bu kurulumda önceden kalma kayıtlar var.'
  const EXISTS = "Süper admin hesabı oluşturuldu. Kurtarma anahtarını saklamadıysanız Ayarlar > Güvenlik'ten, mevcut parolanızla yenisini oluşturun. Bu hesabı siz açmadıysanız parolayı sıfırlamayın; kurulumu silip yeniden kurun."
  const authOk = (setupCodeRequired: boolean) => ({ ok: true as const, data: { adminExists: false, setupCodeRequired, passkeyLogin: false } })
  const refused = (code: string, status: number) => ({ ok: false as const, code, reason: 'Sunucu reddetti.', status })

  async function mountPanel({ create = vi.fn(), setupStatus, auth = [authOk(false)] }: { create?: ReturnType<typeof vi.fn>; setupStatus?: SetupApi['status']; auth?: Array<unknown> } = {}) {
    const { repo } = await import('../../repo')
    const spy = vi.spyOn(repo.auth, 'status')
    for (const a of auth) spy.mockResolvedValueOnce(a as never)
    spy.mockResolvedValue(auth.at(-1) as never)
    const { AdminPanel } = await import('./panels')
    const status = (await createMockSetupApi().status()) as { ok: true; data: SetupStatusT }
    const onKey = vi.fn()
    const ctx = { api: api(setupStatus ? { status: setupStatus } : {}), status: { ...status.data, phase: 'pre-admin' as const }, step: { ...status.data.steps[0]!, status: 'pending' as const }, authed: false, busy: false, error: '', complete: vi.fn(), skip: vi.fn(), reload: vi.fn(() => Promise.resolve()), saveData: vi.fn(), back: vi.fn(), hasPrev: false }
    render(<MemoryRouter><AdminPanel ctx={ctx as never} create={create as never} onKey={onKey} /></MemoryRouter>)
    return { onKey, ctx, spy }
  }
  const fillAndSubmit = async () => {
    await canSubmit()
    fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
    for (const el of screen.getAllByLabelText(/^Parola/)) fireEvent.change(el, { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.click(submitButton())
  }

  it('kod gerekmiyor: metin görünür, kod alanı yok', async () => {
    await mountPanel()
    expect(await screen.findByText(NOT_NEEDED)).toBeTruthy()
    expect(screen.queryByLabelText(/^Kurulum kodu/)).toBeNull()
  })

  it('kod gerekiyor: kod alanı ve yardım', async () => {
    await mountPanel({ auth: [authOk(true)] })
    expect(await screen.findByRole('textbox', { name: /^Kurulum kodu/ })).toBeTruthy()
    expect(screen.getByText(NEEDED)).toBeTruthy()
  })

  it('durum yükleniyor: form gönderilemez', async () => {
    const create = vi.fn()
    await mountPanel({ create, auth: [new Promise(() => undefined)] })
    expect(screen.getByRole('status').textContent).toBe('Yükleniyor…')
    expect(submitButton().disabled).toBe(true)
    fireEvent.submit(submitButton().closest('form')!)
    expect(create).not.toHaveBeenCalled()
    expect(screen.queryByText(NOT_NEEDED)).toBeNull()
  })

  it('durum alınamadı: uyarı, gönderilemez, "Yeniden dene" durumu yeniden okur', async () => {
    await mountPanel({ auth: [{ ok: false, code: 'network', reason: 'x' }, authOk(false)] })
    expect((await screen.findByRole('alert')).textContent).toContain('Kurulum durumu alınamadı.')
    expect(submitButton().disabled).toBe(true)
    expect(screen.queryByText(NOT_NEEDED)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }))
    expect(await screen.findByText(NOT_NEEDED)).toBeTruthy()
    expect(submitButton().disabled).toBe(false)
  })

  it('gönderiliyor: düğme meşgul; hata: neden gösterilir, alanlar korunur', async () => {
    let done: (v: unknown) => void = () => undefined
    const create = vi.fn(() => new Promise((r) => (done = r)))
    await mountPanel({ create })
    await fillAndSubmit()
    expect(submitButton().disabled).toBe(true)
    done(refused('rate_limited', 429))
    expect((await screen.findByRole('alert')).textContent).toBe('Sunucu reddetti.')
    expect((screen.getByLabelText(/Kullanıcı adı/) as HTMLInputElement).value).toBe('ceo')
    expect((screen.getAllByLabelText(/^Parola/)[0] as HTMLInputElement).value).toBe('kirmizi-armut-12-gece')
  })

  it('403: codeNeeded gösterilir, kimlik durumu yeniden okunur ve kod alanı çıkar', async () => {
    await mountPanel({ create: vi.fn(() => Promise.resolve(refused('forbidden', 403))), auth: [authOk(false), authOk(true)] })
    await fillAndSubmit()
    expect(await screen.findByRole('textbox', { name: /^Kurulum kodu/ })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe(NEEDED)
    expect((screen.getByLabelText(/Kullanıcı adı/) as HTMLInputElement).value).toBe('ceo')
  })

  it.each([
    ['409', 'admin_exists', 409],
    ['kayıp yanıt', 'network', 0],
    ['okunamayan yanıt', 'bad_response', 201],
  ])('%s + oturum yok: kurulum durumu yeniden okunur (401), hesap var metni ve /giris bağlantısı', async (_n, code, st) => {
    const setupStatus = vi.fn(() => Promise.resolve({ ok: false as const, code: 'unauthenticated', reason: 'x', status: 401 }))
    const { ctx } = await mountPanel({ create: vi.fn(() => Promise.resolve(refused(code, st))), setupStatus })
    await fillAndSubmit()
    expect(await screen.findByText(EXISTS)).toBeTruthy()
    expect(setupStatus).toHaveBeenCalled()
    expect(screen.getByText(/Anahtar da yoksa son çare/).textContent).toContain('docker compose exec tabtab node apps/server/dist/cli.js reset-password')
    expect(screen.getByRole('link', { name: 'Girişe git' }).getAttribute('href')).toBe('/giris')
    expect(screen.queryByLabelText(/Kullanıcı adı/)).toBeNull()
    expect(ctx.reload).not.toHaveBeenCalled()
  })

  it('kayıp yanıt ama hesap oluşmamış: hata ve form kalır', async () => {
    const base = createMockSetupApi()
    const setupStatus = () => base.status().then((r) => (r.ok ? { ok: true as const, data: { ...r.data, phase: 'pre-admin' as const } } : r))
    await mountPanel({ create: vi.fn(() => Promise.resolve(refused('network', 0))), setupStatus })
    await fillAndSubmit()
    expect((await screen.findByRole('alert')).textContent).toBe('Sunucu reddetti.')
    expect(screen.getByLabelText(/Kullanıcı adı/)).toBeTruthy()
    expect(screen.queryByText(EXISTS)).toBeNull()
  })
})

describe('kurulumda anahtar ekranı (spec-0025 AC-14 a): gerçek SetupWizard, AuthGate, sorgu istemcisi', () => {
  const B = 'http://tabtab.test/api/v1'
  const KEY = 'alfa bravo delta eko fokstrot golf hotel indiya'
  type After = 'ready' | 'network' | '500' | '401'
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each<After>(['ready', 'network', '500', '401'])('oturum açılır, kurulum durumu "%s": anahtar düğmeye kadar kalır', async (after) => {
    const [{ setupServer }, { http, HttpResponse }, { problemResponse }] = await Promise.all([import('msw/node'), import('msw'), import('../../test/fixtures')])
    vi.stubEnv('VITE_DATA_SOURCE', 'http')
    vi.stubEnv('VITE_API_BASE', B)
    // Dosya başındaki `../../data` taklidi ilk (mock kipi) modülü tutar; burada gerçek oturum kancası gerekir.
    vi.doUnmock('../../data')
    vi.resetModules()
    sessionStorage.clear()
    localStorage.clear()
    let created = false
    let down = after
    let statusAfter = 0
    const saved: string[] = []
    const snap = (await createMockSetupApi().status()) as { ok: true; data: SetupStatusT }
    const steps = snap.data.steps.map((x) => (x.id === 'admin' ? { ...x, status: 'done' as const } : x))
    const server = setupServer(
      http.get(`${B}/me`, () => (created ? HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'c'.repeat(32) }) : problemResponse(401, 'unauthenticated'))),
      http.get(`${B}/auth/status`, () => HttpResponse.json({ adminExists: false, setupCodeRequired: false, passkeyLogin: false })),
      http.post(`${B}/auth/setup-admin`, () => {
        created = true
        return HttpResponse.json({ recoveryKey: KEY, csrfToken: 'c'.repeat(32) }, { status: 201 })
      }),
      http.get(`${B}/setup`, () => {
        if (!created) return HttpResponse.json({ ...snap.data, phase: 'pre-admin', complete: false, credentialCount: 0, steps: snap.data.steps })
        statusAfter += 1
        if (down === 'network') return HttpResponse.error()
        if (down === '500') return problemResponse(500, 'internal_error')
        if (down === '401') return problemResponse(401, 'unauthenticated')
        return HttpResponse.json({ ...snap.data, steps })
      }),
      http.put(`${B}/setup/steps/:id/data`, async ({ request }) => {
        saved.push(await request.text())
        return HttpResponse.json(snap.data)
      }),
      http.get(`${B}/setup/backup`, () => problemResponse(500, 'internal_error')),
    )
    server.listen({ onUnhandledFrame: 'error' })
    try {
      const { AppTree } = await import('../../app/App')
      render(
        <MemoryRouter initialEntries={['/baslangic?s=admin']}>
          <AppTree />
          <Where />
        </MemoryRouter>,
      )
      await screen.findByRole('heading', { name: 'Süper admin oluştur' }, { timeout: 5000 })
      await fillForm()
      const box = await screen.findByRole('group', { name: 'Kurtarma anahtarı' })
      await waitFor(() => expect(statusAfter).toBeGreaterThan(0))
      // Oturum ve durum okumaları bitsin.
      await act(() => new Promise((r) => setTimeout(r, 50)))
      expect(screen.getByRole('group', { name: 'Kurtarma anahtarı' })).toBe(box)
      expect(box.textContent).toBe(KEY)
      expect(screen.getByRole('list', { name: 'Kurulum ilerlemesi' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^(Geri|Şimdilik atla|Sonraki adım)$/ })).toBeNull()
      // Anahtar hiçbir depoda, adreste, canlı bölgede ya da sihirbaz verisinde değil.
      const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, saved, screen.getByTestId('where').textContent])
      expect(stored).not.toContain('bravo')
      for (const live of document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')) expect(live.textContent).not.toContain('bravo')
      down = 'ready'
      fireEvent.click(screen.getByRole('checkbox', { name: 'Anahtarı sakladım' }))
      fireEvent.click(screen.getByRole('button', { name: 'Devam' }))
      expect(await screen.findByRole('heading', { name: 'Yedekleriniz nereye gider?' })).toBeTruthy()
      expect(screen.queryByRole('group', { name: 'Kurtarma anahtarı' })).toBeNull()
    } finally {
      server.close()
    }
  })

  async function fillForm() {
    await canSubmit()
    fireEvent.change(screen.getByLabelText(/Kullanıcı adı/), { target: { value: 'ceo' } })
    for (const el of screen.getAllByLabelText(/^Parola/)) fireEvent.change(el, { target: { value: 'kirmizi-armut-12-gece' } })
    fireEvent.click(submitButton())
  }
})
