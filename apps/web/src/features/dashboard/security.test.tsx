import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { fail } from '../../repo/types'
import { fullDate } from '../../mocks/format'
import { SecurityTab } from './SecurityTab'
import { createMockSecurityApi, type SecurityApi } from './securityApi'

const wrap = (api: SecurityApi) => render(<MemoryRouter><SecurityTab api={api} /></MemoryRouter>)
const pw = (name: RegExp | string) => screen.getByLabelText(name)

describe('ayarlar > güvenlik (parola + isteğe bağlı passkey, ADR-0008)', () => {
  beforeEach(() => {
    act(() => useStore.getState().resetMock())
    useFlagStore.setState({ flags: [], ringTick: 0 })
  })

  it('passkey yokken: "isteğe bağlı" açıklaması; liste boş mesajı', async () => {
    wrap(createMockSecurityApi())
    expect(await screen.findByText(/Kayıtlı passkey yok/)).toBeTruthy()
    expect(screen.getByText(/Passkey'ler \(isteğe bağlı\)/)).toBeTruthy()
  })

  it('parola değiştirme: kısa ve uyuşmayan yeni parola reddedilir; geçerli girişte mevcut parolayla çağrılır', async () => {
    const api = createMockSecurityApi()
    const change = vi.spyOn(api, 'changePassword')
    wrap(api)
    await screen.findByText(/Kayıtlı passkey yok/)
    fireEvent.change(within(screen.getByRole('button', { name: 'Parolayı değiştir' }).closest('form')!).getByLabelText('Mevcut parola'), { target: { value: 'eski-parola-12345' } })
    fireEvent.change(pw('Yeni parola'), { target: { value: 'kisa' } })
    fireEvent.change(pw(/^Yeni parola \(tekrar\)/), { target: { value: 'kisa' } })
    fireEvent.click(screen.getByRole('button', { name: 'Parolayı değiştir' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/en az 12 karakter/)
    fireEvent.change(pw('Yeni parola'), { target: { value: 'yepyeni-parola-5555' } })
    fireEvent.change(pw(/^Yeni parola \(tekrar\)/), { target: { value: 'baska-parola-12345' } })
    fireEvent.click(screen.getByRole('button', { name: 'Parolayı değiştir' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/aynı değil/))
    expect(change).not.toHaveBeenCalled()
    fireEvent.change(pw(/^Yeni parola \(tekrar\)/), { target: { value: 'yepyeni-parola-5555' } })
    fireEvent.click(screen.getByRole('button', { name: 'Parolayı değiştir' }))
    await waitFor(() => expect(change).toHaveBeenCalledWith('eski-parola-12345', 'yepyeni-parola-5555'))
  })

  it('passkey ekler (parola + ad ile), adını değiştirir ve iptal eder; sonuncusu da iptal edilebilir', async () => {
    const api = createMockSecurityApi()
    const add = vi.spyOn(api, 'add')
    const revoke = vi.spyOn(api, 'revoke')
    wrap(api)
    await screen.findByText(/Kayıtlı passkey yok/)
    fireEvent.change(pw('Ad (isteğe bağlı)'), { target: { value: 'Telefon' } })
    fireEvent.click(screen.getByRole('button', { name: 'Passkey ekle' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/parolanızı girin/)
    fireEvent.change(pw(/^Parolanız/), { target: { value: 'parolam-12345-x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Passkey ekle' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('parolam-12345-x', 'Telefon'))
    expect(await screen.findByRole('button', { name: 'Telefon adını değiştir' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Telefon adını değiştir' }))
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Ad'), { target: { value: 'Telefonum' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByRole('button', { name: 'Telefonum iptal et' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Telefonum iptal et' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'İptal et' }))
    await waitFor(() => expect(revoke).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Telefonum iptal et' })).toBeNull())
    expect(await screen.findByText(/Kayıtlı passkey yok/)).toBeTruthy()
  })

  it('ekleme iptal edilirse hata gösterilir ve liste değişmez', async () => {
    const api = createMockSecurityApi()
    api.add = () => Promise.resolve({ ok: false as const, code: 'webauthn_cancelled', reason: 'Passkey işlemi iptal edildi ya da zaman aşımına uğradı.', status: 0 })
    wrap(api)
    await screen.findByText(/Kayıtlı passkey yok/)
    fireEvent.change(pw(/^Parolanız/), { target: { value: 'parolam-12345-x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Passkey ekle' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryAllByRole('row')).toHaveLength(0)
  })
})

describe('güvenlik: kurtarma anahtarı kartı (spec-0025 AC-13)', () => {
  const card = () => within(screen.getByRole('region', { name: 'Kurtarma anahtarı' }))
  const none = 'Henüz kurtarma anahtarınız yok. Parolanızı unutursanız kullanmak için mevcut parolanızla bir anahtar oluşturun.'
  const type = (v: string) => fireEvent.change(card().getByLabelText('Mevcut parola'), { target: { value: v } })

  it('parola kartının son cümlesi anahtarı söyler; anahtar kartı önce gelir', () => {
    const { container } = wrap(createMockSecurityApi())
    expect(container.textContent).toContain('Parolanızı unutursanız giriş ekranındaki "Parolamı unuttum" sayfasında kurtarma anahtarınızı kullanın.')
    expect(container.textContent).not.toContain('reset-password')
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(names.indexOf('Kurtarma anahtarı')).toBeLessThan(names.indexOf('Parolayı değiştir'))
  })

  it('yükleniyor, sonra hata + yeniden dene, sonra anahtar yok', async () => {
    const api = createMockSecurityApi()
    const status = vi.spyOn(api, 'keyStatus').mockResolvedValueOnce(fail('network', 'x', 0))
    wrap(api)
    expect(card().getByRole('status').textContent).toBe('Yükleniyor…')
    expect((await card().findByRole('alert')).textContent).toContain('Kurtarma anahtarı bilgisi alınamadı.')
    fireEvent.click(card().getByRole('button', { name: 'Yeniden dene' }))
    expect(await card().findByText(none)).toBeTruthy()
    expect(status).toHaveBeenCalledTimes(2)
  })

  it('boş parola alan hatası; yanlış parola/kilit sunucu iletisi ve odak alanda; meşgulken düğme kapalı', async () => {
    const api = createMockSecurityApi()
    const create = vi.spyOn(api, 'createKey')
    wrap(api)
    const button = await card().findByRole('button', { name: 'Anahtar oluştur' })
    fireEvent.click(button)
    expect(card().getByRole('alert').textContent).toBe('Mevcut parolanızı girin.')
    expect(create).not.toHaveBeenCalled()
    for (const reason of ['Mevcut parola hatalı.', 'Çok fazla deneme. Biraz bekleyip yeniden deneyin.']) {
      create.mockResolvedValueOnce(fail('x', reason, 429))
      type('yanlis-parola-1234')
      fireEvent.click(button)
      await waitFor(() => expect(card().getByRole('alert').textContent).toBe(reason))
      expect(document.activeElement).toBe(card().getByLabelText('Mevcut parola'))
    }
    create.mockReturnValueOnce(new Promise(() => undefined))
    fireEvent.click(button)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.hasAttribute('disabled')).toBe(true)
  })

  it('oluşturur: anahtar kart içinde; devamdan sonra tarih, uyarı, yenile; odak kart başlığında', async () => {
    const api = createMockSecurityApi()
    const create = vi.spyOn(api, 'createKey')
    wrap(api)
    await card().findByRole('button', { name: 'Anahtar oluştur' })
    type('parolam-12345-x')
    fireEvent.click(card().getByRole('button', { name: 'Anahtar oluştur' }))
    const heading = await screen.findByRole('heading', { name: 'Kurtarma anahtarınız' })
    expect(create).toHaveBeenCalledWith('parolam-12345-x')
    expect(document.activeElement).toBe(heading)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Anahtarı sakladım' }))
    fireEvent.click(screen.getByRole('button', { name: 'Devam' }))
    expect(screen.queryByRole('group', { name: 'Kurtarma anahtarı' })).toBeNull()
    expect(card().getByText(`Oluşturulma: ${fullDate(new Date().toISOString())}. Güvenlik nedeniyle anahtar yeniden gösterilemez.`)).toBeTruthy()
    expect(card().getByText('Yenilerseniz eski anahtar hemen çalışmaz olur. Kaybettiyseniz ya da başkasının gördüğünü düşünüyorsanız yenileyin.')).toBeTruthy()
    expect(card().getByRole('button', { name: 'Anahtarı yenile' })).toBeTruthy()
    expect((card().getByLabelText('Mevcut parola') as HTMLInputElement).value).toBe('')
    expect(document.activeElement).toBe(card().getByRole('heading', { name: 'Kurtarma anahtarı' }))
  })
})
