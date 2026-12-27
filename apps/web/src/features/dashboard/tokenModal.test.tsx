import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from './copy'

const createToken = vi.fn()
vi.mock('../../data', () => ({
  useActions: () => ({ createToken }),
  useAllProjects: () => ({ data: [{ id: 'P1', short: 'SR', title: 'Sahra' }] }),
  useAgentAccounts: () => ({ data: [], status: 'success', error: null }),
  useCustomerView: () => false,
}))
import { AgentsTab, TokenModal } from './AgentsTab'
import { ConnectTab } from './ConnectTab'

const agent = { id: 'claude-code', displayName: 'Claude', pausedAt: null, tokens: [] }
const box = () => screen.getByRole('checkbox', { name: t('agents.token.scope.projects.label') }) as HTMLInputElement
const open = () => render(<TokenModal agent={agent} onClose={() => undefined} />)
const fail422 = (fields: string[]) => ({ ok: false, code: 'validation_failed', reason: 'ham sunucu metni', status: 422, fields })

describe('spec-0011 AC-14 (web): token formu, Proje açma', () => {
  beforeEach(() => createToken.mockReset())

  it('varsayılan işaretsiz; yardım metni aria-describedby ile bağlı', () => {
    open()
    expect(box().checked).toBe(false)
    expect(box().getAttribute('aria-describedby')).toBeTruthy()
    expect(document.getElementById(box().getAttribute('aria-describedby')!)?.textContent).toBe(t('agents.token.scope.projects.help'))
  })

  it('işaretli + proje listesi -> 422 scopes: allProjects hatası alanın altında (alert), ham metin yok', async () => {
    createToken.mockResolvedValue(fail422(['scopes']))
    open()
    fireEvent.click(box())
    fireEvent.click(screen.getByRole('checkbox', { name: /SR · Sahra/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Oluştur' }))
    const alert = await screen.findByText(t('agents.token.scope.projects.error.allProjects'))
    expect(alert.getAttribute('role')).toBe('alert')
    expect(box().getAttribute('aria-describedby')).toContain(alert.id)
    expect(screen.queryByText('ham sunucu metni')).toBeNull()
  })

  it('422 ttlDays: ttl hatası süre alanının altında', async () => {
    createToken.mockResolvedValue(fail422(['ttlDays']))
    open()
    fireEvent.click(box())
    fireEvent.click(screen.getByRole('radio', { name: 'Tüm projeler' }))
    fireEvent.change(screen.getByLabelText(/Süre/), { target: { value: '180' } })
    fireEvent.click(screen.getByRole('button', { name: 'Oluştur' }))
    expect(await screen.findByText(t('agents.token.scope.projects.error.ttl'))).toBeTruthy()
    expect((screen.getByLabelText(/Süre/) as HTMLSelectElement).getAttribute('aria-invalid')).toBe('true')
  })

  it('başarı: istek write:projects içerir; işaretsizken içermez', async () => {
    createToken.mockResolvedValue({ ok: true, data: { tokenId: 'T', token: 'tt_x' } })
    open()
    fireEvent.click(box())
    fireEvent.click(screen.getByRole('radio', { name: 'Tüm projeler' }))
    fireEvent.click(screen.getByRole('button', { name: 'Oluştur' }))
    await waitFor(() => expect(createToken).toHaveBeenCalled())
    expect(createToken.mock.calls[0]![1].scopes).toContain('write:projects')
  })
})

describe('spec 0029: ajan kiti kartı yok', () => {
  it.each([['Ajanlar', AgentsTab], ['Bağlanma', ConnectTab]])('%s sekmesinde ajan kiti başlığı ve indirme bağlantısı yok', (_name, Tab) => {
    render(<MemoryRouter><Tab /></MemoryRouter>)
    expect(screen.queryByRole('heading', { name: /ajan kiti/i })).toBeNull()
    expect(screen.queryByRole('link', { name: /ajan kitini indir/i })).toBeNull()
  })
})
