import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { A11Y, t } from '../dashboard/copy'
import { PoliciesTab } from './PoliciesTab'
import type { PolicyApi, PolicyListT, PolicyT } from './policyApi'

const PID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })

const row = (over: Partial<PolicyT> & Pick<PolicyT, 'kind'>): PolicyT => ({ mode: 'session', source: 'default', defaultMode: 'session', floor: 'auto', immutable: false, globalMode: null, projectMode: null, updatedAt: null, ...over })
const base = (): PolicyListT => ({
  projectId: null,
  items: [
    row({ kind: 'git_push', floor: 'session' }),
    row({ kind: 'git_tag' }),
    row({ kind: 'spec_sign', floor: 'session' }),
    row({ kind: 'money', floor: 'session' }),
  ],
})

function fakeApi(over: Partial<PolicyApi> = {}): PolicyApi {
  return { list: () => ok(base()), set: () => ok(base()), ...over }
}
const renderTab = (api: PolicyApi) => render(<MemoryRouter><PoliciesTab api={api} projects={[{ id: PID, code: 'SR', title: 'Sahra' }]} /></MemoryRouter>)

describe('Ayarlar > Onay politikaları (WP-14)', () => {
  it('tablo: etkin kip ve kaynak (varsayılan oturum onayı); spec imzası ve para da değiştirilebilir (en az oturum onayı)', async () => {
    renderTab(fakeApi())
    const list = await screen.findByRole('list', { name: 'Onay politikaları' })
    const tag = within(list).getByText('git etiketi (tag)').closest('li')!
    expect(within(tag).getByText('Oturum onayı')).toBeTruthy()
    expect(within(tag).getByRole('button', { name: 'Değiştir: git etiketi (tag)' })).toBeTruthy()
    for (const name of ['Spec imzası', 'Para ve ödeme']) {
      const li = within(list).getByText(name).closest('li')!
      expect(within(li).getByText(/en gevşek izinli: Oturum onayı/)).toBeTruthy()
      expect(within(li).getByRole('button')).toBeTruthy()
    }
  })

  it('değiştirme penceresi: yalnız alt sınır üstü kipler (push için "Onay gerekmez" yok); kaydedince liste güncellenir', async () => {
    const set = vi.fn((_k: string, mode: string | null) => ok({ ...base(), items: base().items.map((i) => (i.kind === 'git_tag' ? { ...i, mode: mode as 'auto', source: 'global' as const, globalMode: mode as 'auto' } : i)) }))
    renderTab(fakeApi({ set }))
    fireEvent.click(await screen.findByRole('button', { name: 'Değiştir: git push' }))
    let dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('option', { name: /Onay gerekmez/ })).toBeNull()
    expect(within(dialog).getByRole('option', { name: /Oturum onayı/ })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Değiştir: git etiketi (tag)' }))
    dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Onay kipi'), { target: { value: 'auto' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }))
    await waitFor(() => expect(set).toHaveBeenCalledWith('git_tag', 'auto', undefined))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const tag = within(screen.getByRole('list', { name: 'Onay politikaları' })).getByText('git etiketi (tag)').closest('li')!
    expect(within(tag).getByText('Onay gerekmez')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/git etiketi \(tag\): Onay gerekmez/)
  })

  it('proje kapsamı: listeyi proje için ister, "Genel ayarı devral" seçeneği var; sunucu hatası (ör. passkey iptali) pencerede alert olarak kalır', async () => {
    const list = vi.fn((project?: string) => ok(project ? { ...base(), projectId: project } : base()))
    const set = vi.fn(() => Promise.resolve({ ok: false as const, code: 'webauthn_cancelled', reason: 'Passkey işlemi iptal edildi.', status: 0 }))
    renderTab(fakeApi({ list, set }))
    await screen.findByRole('list', { name: 'Onay politikaları' })
    fireEvent.change(screen.getByLabelText('Kapsam'), { target: { value: PID } })
    await waitFor(() => expect(list).toHaveBeenCalledWith(PID))
    fireEvent.click(await screen.findByRole('button', { name: 'Değiştir: git etiketi (tag)' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('option', { name: 'Genel ayarı devral' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }))
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/iptal edildi/)
    expect(set).toHaveBeenCalledWith('git_tag', null, PID)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('mock modunda (api yok) açıklayıcı boş durum gösterir', () => {
    render(<MemoryRouter><PoliciesTab /></MemoryRouter>)
    expect(screen.getByText('Onay politikaları yalnız sunucu modunda')).toBeTruthy()
  })
})

describe('spec-0011 AC-14 (web): ajanın doğrudan proje açması satırı', () => {
  const dc = (mode: 'auto' | 'session' | 'webauthn'): PolicyListT => ({ ...base(), items: [...base().items, row({ kind: 'agent_project_create', mode, defaultMode: 'auto', floor: 'auto' })] })
  const li = async () => (await screen.findByText(t('policies.directCreate.row.label'))).closest('li')!

  it('auto -> "Açık"; session ve webauthn -> "Kapalı (ajan yalnız istek açar)"', async () => {
    const { unmount } = renderTab(fakeApi({ list: () => ok(dc('auto')) }))
    expect(within(await li()).getByText(t('policies.directCreate.mode.auto'))).toBeTruthy()
    unmount()
    renderTab(fakeApi({ list: () => ok(dc('webauthn')) }))
    expect(within(await li()).getByText(t('policies.directCreate.mode.gated'))).toBeTruthy()
  })

  it('mod göstergesinin erişilebilir adı tam cümledir (görünen metin ekran okuyucudan gizli, sr-only metin okunur)', async () => {
    const { unmount } = renderTab(fakeApi({ list: () => ok(dc('auto')) }))
    const el = within(await li()).getByText(A11Y['policies.directCreate.mode.auto'])
    expect(el.className).toContain('sr-only')
    expect(within(await li()).getByText(t('policies.directCreate.mode.auto')).getAttribute('aria-hidden')).toBe('true')
    expect(within(await li()).queryByLabelText(A11Y['policies.directCreate.mode.auto'])).toBeNull()
    unmount()
    renderTab(fakeApi({ list: () => ok(dc('session')) }))
    expect(within(await li()).getByText(A11Y['policies.directCreate.mode.gated'])).toBeTruthy()
  })

  it('genel kapsamda düzenlenir', async () => {
    renderTab(fakeApi({ list: () => ok(dc('auto')) }))
    const b = within(await li()).getByRole('button', { name: new RegExp(t('policies.directCreate.row.label')) })
    expect((b as HTMLButtonElement).disabled).toBe(false)
  })

  it('proje kapsamında salt okunur: devre dışı denetim + not', async () => {
    renderTab(fakeApi({ list: () => ok(dc('auto')) }))
    await li()
    fireEvent.change(screen.getByLabelText('Kapsam'), { target: { value: PID } })
    await waitFor(() => expect(screen.getByText(t('policies.directCreate.scope.readonly'))).toBeTruthy())
    const b = within(await li()).getByRole('button', { name: new RegExp(t('policies.directCreate.row.label')) }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
  })

  it('kaydetme hatası: mevcut durum korunur, hata gösterilir', async () => {
    const set = vi.fn(() => Promise.resolve({ ok: false as const, code: 'x', reason: 'Kaydedilemedi.', status: 500 }))
    renderTab(fakeApi({ list: () => ok(dc('auto')), set }))
    fireEvent.click(within(await li()).getByRole('button'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Kaydedilemedi.')
    expect(within(await li()).getByText(t('policies.directCreate.mode.auto'))).toBeTruthy()
  })
})
