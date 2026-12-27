import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { repo } from '../../repo'
import { fail, succeed, type AuthStatus } from '../../repo/types'
import { RecoveryPage } from './CodeFlowPage'

vi.mock('../../data', async (orig) => ({ ...(await orig<typeof import('../../data')>()), useSession: () => ({ status: 'unauthenticated', refresh: vi.fn() }) }))

const at = (url: string) => vi.stubGlobal('location', new URL(url))
const base: AuthStatus = { adminExists: true, setupCodeRequired: false, passkeyLogin: false }
const submit = () => {
  fireEvent.change(screen.getByLabelText(/^Kurtarma anahtarı ya da sıfırlama kodu/), { target: { value: 'abcdefgh12' } })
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

describe('RecoveryPage giriş ekranı (spec-0025 AC-13)', () => {
  it('önce anahtar, sonra son çare olarak komut ve sonuçları; iki kurulumun komutu da görünür', () => {
    vi.spyOn(repo.auth, 'status').mockResolvedValue(succeed(base))
    const { container } = render(<MemoryRouter><RecoveryPage /></MemoryRouter>)
    const text = container.textContent!
    expect(text).toContain('Sakladığınız kurtarma anahtarını ve yeni parolanızı yazın. E-posta gönderilmez.')
    expect(text).toContain(`Anahtarınız yoksa son çare: uygulamanın kurulu olduğu bilgisayarda Terminal'i açıp docker compose exec tabtab node apps/server/dist/cli.js reset-password (./stack ile kurduysanız ./stack tabtab reset-password) komutunu çalıştırın. Bu komut şu anki parolanızı ve eski kurtarma anahtarınızı hemen geçersiz kılar, oturumları kapatır. Verdiği sıfırlama kodunu aynı alana yazın. Kod 10 dakika geçerlidir ve bir kez kullanılır.`)
    expect(text.indexOf('Sakladığınız')).toBeLessThan(text.indexOf('son çare'))
    const input = screen.getByLabelText(/^Kurtarma anahtarı ya da sıfırlama kodu/)
    expect(input.getAttribute('autocomplete')).toBe('off')
    expect(input.getAttribute('autocapitalize')).toBe('none')
    expect(input.getAttribute('spellcheck')).toBe('false')
  })

  it.each(['', 'kisa'])('boş ya da kısa anahtar (%j): alan hatası, istek gitmez', (v) => {
    vi.spyOn(repo.auth, 'status').mockResolvedValue(succeed(base))
    const reset = vi.spyOn(repo.auth, 'resetPassword')
    render(<MemoryRouter><RecoveryPage /></MemoryRouter>)
    const input = screen.getByLabelText(/^Kurtarma anahtarı ya da sıfırlama kodu/)
    fireEvent.change(input, { target: { value: v } })
    fireEvent.click(screen.getByRole('button', { name: 'Parolayı sıfırla' }))
    expect(screen.getByRole('alert').textContent).toBe('Kurtarma anahtarını ya da sıfırlama kodunu yazın.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(reset).not.toHaveBeenCalled()
  })

  it.each([
    ['401', fail('unauthenticated', 'x', 401), 'Anahtar ya da kod kabul edilmedi. Yazdığınızı kontrol edip yeniden deneyin. Olmazsa yukarıdaki komutla yeni bir sıfırlama kodu alın.'],
    ['yanıt yok', fail('network', 'x', 0), "Yanıt alınamadı; parolanız değişmiş olabilir. Önce yeni parolanızla giriş yapmayı deneyin. Girebilirseniz Ayarlar > Güvenlik'ten yeni anahtar oluşturun. Giremezseniz bu sayfada yeniden deneyin."],
    ['okunamayan yanıt', fail('bad_response', 'x', 200), "Yanıt alınamadı; parolanız değişmiş olabilir. Önce yeni parolanızla giriş yapmayı deneyin. Girebilirseniz Ayarlar > Güvenlik'ten yeni anahtar oluşturun. Giremezseniz bu sayfada yeniden deneyin."],
    ['429', fail('rate_limited', 'Çok fazla deneme. Biraz bekleyip yeniden deneyin.', 429), 'Çok fazla deneme. Biraz bekleyip yeniden deneyin.'],
    ['502', fail('http_502', 'x', 502), "Yanıt alınamadı; parolanız değişmiş olabilir. Önce yeni parolanızla giriş yapmayı deneyin. Girebilirseniz Ayarlar > Güvenlik'ten yeni anahtar oluşturun. Giremezseniz bu sayfada yeniden deneyin."],
    ['500', fail('internal_error', 'x', 500), "Yanıt alınamadı; parolanız değişmiş olabilir. Önce yeni parolanızla giriş yapmayı deneyin. Girebilirseniz Ayarlar > Güvenlik'ten yeni anahtar oluşturun. Giremezseniz bu sayfada yeniden deneyin."],
  ])('%s: metin dosyasındaki hata', async (_n, r, text) => {
    at('http://localhost:7300/kurtarma')
    expect((await renderPage({}, r)).textContent).toBe(text)
  })

  it('gönderilirken düğme kapalı; başarıda başlık, durum metni, anahtar ekranı; devam /giris’e götürür', async () => {
    vi.spyOn(repo.auth, 'status').mockResolvedValue(succeed(base))
    let done!: (v: ReturnType<typeof succeed<{ recoveryKey: string }>>) => void
    vi.spyOn(repo.auth, 'resetPassword').mockReturnValue(new Promise((r) => (done = r)))
    render(
      <MemoryRouter initialEntries={['/kurtarma']}>
        <Routes>
          <Route path="kurtarma" element={<RecoveryPage />} />
          <Route path="giris" element={<p>GIRIS-SAYFASI</p>} />
        </Routes>
      </MemoryRouter>,
    )
    submit()
    expect(screen.getByRole('button', { name: 'Bekleniyor...' }).hasAttribute('disabled')).toBe(true)
    await act(async () => done(succeed({ recoveryKey: 'alfa bravo delta eko' })))
    expect(screen.getByRole('heading', { level: 1, name: 'Parolanız değişti' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Tüm oturumlar kapatıldı. Eski anahtar artık çalışmaz. Aşağıdaki yeni anahtarı saklayın, sonra yeni parolanızla giriş yapın.')
    expect(screen.getByRole('group', { name: 'Kurtarma anahtarı' }).textContent).toBe('alfa bravo delta eko')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Anahtarı sakladım' }))
    fireEvent.click(screen.getByRole('button', { name: 'Girişe git' }))
    expect(screen.getByText('GIRIS-SAYFASI')).toBeTruthy()
    expect(screen.queryByText('alfa bravo delta eko')).toBeNull()
  })
})
