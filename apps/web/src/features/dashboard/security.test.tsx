import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { SecurityTab } from './SecurityTab'
import { createMockSecurityApi, type SecurityApi } from './securityApi'

const wrap = (api: SecurityApi) => render(<MemoryRouter><SecurityTab api={api} /></MemoryRouter>)

describe('ayarlar > güvenlik (passkey yönetimi)', () => {
  beforeEach(() => {
    act(() => useStore.getState().resetMock())
    useFlagStore.setState({ flags: [], ringTick: 0 })
  })

  it('tek passkey: ad, cihaz türü, tarihler görünür; iptal kapalı ve uyarı var', async () => {
    wrap(createMockSecurityApi())
    const table = await screen.findByRole('table', { name: "Kayıtlı passkey'ler" })
    expect(within(table).getByText('Passkey 1')).toBeTruthy()
    expect(within(table).getByText('Bu cihaz (dahili)')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Passkey 1 iptal et' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/Yalnız bir passkey kayıtlı/)).toBeTruthy()
  })

  it('passkey ekler (ad ile), adını değiştirir ve iptal eder; son passkey iptal edilemez', async () => {
    const api = createMockSecurityApi()
    const add = vi.spyOn(api, 'add')
    const revoke = vi.spyOn(api, 'revoke')
    wrap(api)
    await screen.findByRole('table', { name: "Kayıtlı passkey'ler" })
    fireEvent.change(screen.getByLabelText('Ad (isteğe bağlı)'), { target: { value: 'Telefon' } })
    fireEvent.click(screen.getByRole('button', { name: 'Passkey ekle' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('Telefon'))
    expect(await screen.findByRole('button', { name: 'Telefon adını değiştir' })).toBeTruthy()
    expect(screen.queryByText(/Yalnız bir passkey kayıtlı/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Telefon adını değiştir' }))
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Ad'), { target: { value: 'Telefonum' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByRole('button', { name: 'Telefonum iptal et' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Telefonum iptal et' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Passkey ile onayla ve iptal et' }))
    await waitFor(() => expect(revoke).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Telefonum iptal et' })).toBeNull())
    expect((screen.getByRole('button', { name: 'Passkey 1 iptal et' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('ekleme iptal edilirse hata gösterilir ve liste değişmez', async () => {
    const api = createMockSecurityApi()
    api.add = () => Promise.resolve({ ok: false as const, code: 'webauthn_cancelled', reason: 'Passkey işlemi iptal edildi ya da zaman aşımına uğradı.', status: 0 })
    wrap(api)
    await screen.findByRole('table', { name: "Kayıtlı passkey'ler" })
    fireEvent.click(screen.getByRole('button', { name: 'Passkey ekle' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })
})
