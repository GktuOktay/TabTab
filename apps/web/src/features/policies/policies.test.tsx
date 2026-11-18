import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { PoliciesTab } from './PoliciesTab'
import type { PolicyApi, PolicyListT, PolicyT } from './policyApi'

const PID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })

const row = (over: Partial<PolicyT> & Pick<PolicyT, 'kind'>): PolicyT => ({ mode: 'webauthn', source: 'default', defaultMode: 'webauthn', floor: 'auto', immutable: false, globalMode: null, projectMode: null, updatedAt: null, ...over })
const base = (): PolicyListT => ({
  projectId: null,
  items: [
    row({ kind: 'git_push', floor: 'session' }),
    row({ kind: 'git_tag' }),
    row({ kind: 'spec_sign', floor: 'webauthn', immutable: true }),
    row({ kind: 'money', floor: 'webauthn', immutable: true }),
  ],
})

function fakeApi(over: Partial<PolicyApi> = {}): PolicyApi {
  return { list: () => ok(base()), set: () => ok(base()), ...over }
}
const renderTab = (api: PolicyApi) => render(<MemoryRouter><PoliciesTab api={api} projects={[{ id: PID, code: 'SR', title: 'Sahra' }]} /></MemoryRouter>)

describe('Ayarlar > Onay politikaları (WP-14)', () => {
  it('tablo: etkin kip ve kaynak; alt sınırı sabit türler "değiştirilemez" rozetli ve düğmesiz', async () => {
    renderTab(fakeApi())
    const list = await screen.findByRole('list', { name: 'Onay politikaları' })
    const tag = within(list).getByText('git etiketi (tag)').closest('li')!
    expect(within(tag).getByText('Passkey ile onay')).toBeTruthy()
    expect(within(tag).getByRole('button', { name: 'Değiştir: git etiketi (tag)' })).toBeTruthy()
    for (const name of ['Spec imzası', 'Para ve ödeme']) {
      const li = within(list).getByText(name).closest('li')!
      expect(within(li).getByText('değiştirilemez')).toBeTruthy()
      expect(within(li).queryByRole('button')).toBeNull()
    }
  })

  it('değiştirme penceresi: yalnız alt sınır üstü kipler (push için "Onay gerekmez" yok); passkey ile kaydedince liste güncellenir', async () => {
    const set = vi.fn((_k: string, mode: string | null) => ok({ ...base(), items: base().items.map((i) => (i.kind === 'git_tag' ? { ...i, mode: mode as 'session', source: 'global' as const, globalMode: mode as 'session' } : i)) }))
    renderTab(fakeApi({ set }))
    fireEvent.click(await screen.findByRole('button', { name: 'Değiştir: git push' }))
    let dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('option', { name: /Onay gerekmez/ })).toBeNull()
    expect(within(dialog).getByRole('option', { name: /Oturum onayı/ })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Değiştir: git etiketi (tag)' }))
    dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Onay kipi'), { target: { value: 'session' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Passkey ile kaydet' }))
    await waitFor(() => expect(set).toHaveBeenCalledWith('git_tag', 'session', undefined))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const tag = within(screen.getByRole('list', { name: 'Onay politikaları' })).getByText('git etiketi (tag)').closest('li')!
    expect(within(tag).getByText('Oturum onayı')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/git etiketi \(tag\): Oturum onayı/)
  })

  it('proje kapsamı: listeyi proje için ister, "Genel ayarı devral" seçeneği var; sunucu hatası (passkey iptali) pencerede alert olarak kalır', async () => {
    const list = vi.fn((project?: string) => ok(project ? { ...base(), projectId: project } : base()))
    const set = vi.fn(() => Promise.resolve({ ok: false as const, code: 'webauthn_cancelled', reason: 'Passkey işlemi iptal edildi.', status: 0 }))
    renderTab(fakeApi({ list, set }))
    await screen.findByRole('list', { name: 'Onay politikaları' })
    fireEvent.change(screen.getByLabelText('Kapsam'), { target: { value: PID } })
    await waitFor(() => expect(list).toHaveBeenCalledWith(PID))
    fireEvent.click(await screen.findByRole('button', { name: 'Değiştir: git etiketi (tag)' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('option', { name: 'Genel ayarı devral' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Passkey ile kaydet' }))
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/iptal edildi/)
    expect(set).toHaveBeenCalledWith('git_tag', null, PID)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('mock modunda (api yok) açıklayıcı boş durum gösterir', () => {
    render(<MemoryRouter><PoliciesTab /></MemoryRouter>)
    expect(screen.getByText('Onay politikaları yalnız sunucu modunda')).toBeTruthy()
  })
})
