import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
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
    fireEvent.change(pw('Mevcut parola'), { target: { value: 'eski-parola-12345' } })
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

describe('SecurityTab sıfırlama komutu', () => {
  it('kök kurulum komutunu gösterir', () => {
    const { container } = wrap(createMockSecurityApi())
    expect(container.textContent).toContain('docker compose exec tabtab node apps/server/dist/cli.js reset-password')
  })
})
