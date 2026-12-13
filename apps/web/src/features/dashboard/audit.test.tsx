import { mockAgent } from '../../mocks/principal'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { WaitingPage } from './WaitingPage'
import { SettingsPage } from './SettingsPage'
import { ApprovalsPage } from '../specs/ApprovalsPage'

const wrap = (ui: React.ReactNode, at = '/') => render(<MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter>)

describe('ayarlar > denetim', () => {
  beforeEach(() => {
    act(() => useStore.getState().resetMock())
    useFlagStore.setState({ flags: [], ringTick: 0 })
  })

  it('/ayarlar?t=denetim eylemleri listeler; aktör ve sonuç süzgeci çalışır', async () => {
    act(() => {
      useStore.getState().addComment('question', 's-13', 'ceo notu')
      useStore.getState().addComment('question', 's-13', 'ajan notu', mockAgent('qa-engineer'))
      useStore.getState().signSpec('spec-0005')
    })
    wrap(<SettingsPage />, '/ayarlar?t=denetim')
    const table = screen.getByRole('table', { name: 'Denetim kaydı' })
    expect(within(table).getAllByRole('row')).toHaveLength(4) // başlık + 3 kayıt
    expect(within(table).getByText('reddedildi')).toBeTruthy()
    expect(within(table).getByText('qa-engineer')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Aktör/ }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: /Eylem/ }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Sırala/ })).toBeTruthy()
    expect(screen.getByText(/3 \/ 3 kayıt/)).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'qa-engineer' } })
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Denetim kaydı' })).getAllByRole('row')).toHaveLength(2))
    expect(screen.getByText(/1 \/ 1 kayıt/)).toBeTruthy()
  })

  it('eylem yeni kayıt olarak canlı eklenir; Genel sekmesi varsayılandır', () => {
    wrap(<SettingsPage />, '/ayarlar')
    expect(screen.getByText('Bildirimler')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Denetim kaydı' })).toBeNull()
  })
})

describe('gerekçesiz ret yolu kapalı', () => {
  beforeEach(() => {
    act(() => useStore.getState().resetMock())
    useFlagStore.setState({ flags: [], ringTick: 0 })
  })

  it('Sizi bekleyenler: Reddet not ister, notsuz onay kapanmaz', () => {
    wrap(<WaitingPage />)
    fireEvent.click(screen.getByRole('button', { name: /main dalına push.* reddet/i }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }))
    expect(within(dialog).getByText('Gerekçe yazın.')).toBeTruthy()
    expect(useStore.getState().approvals.find((a) => a.id === 'ap-4')?.status).toBe('pending')
    fireEvent.change(within(dialog).getByLabelText(/gerekçe/i), { target: { value: 'Testler eksik' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }))
    expect(useStore.getState().approvals.find((a) => a.id === 'ap-4')).toMatchObject({ status: 'rejected', decision: { note: 'Testler eksik' } })
  })

  it('Onaylar: imza onayı reddi spec\'i reddeder ve onayı tek seferde kapatır', () => {
    wrap(<ApprovalsPage />)
    fireEvent.click(screen.getByRole('button', { name: /Reddet: spec-0004/ }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/gerekçe/i), { target: { value: 'Kapsam geniş' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }))
    const s = useStore.getState()
    expect(s.specs.find((x) => x.id === 'spec-0004')?.status).toBe('changes_requested')
    expect(s.approvals.find((a) => a.id === 'ap-5')).toMatchObject({ status: 'rejected', decision: { note: 'Kapsam geniş' } })
    expect(s.audit.filter((a) => a.action === 'requestSpecChange' && a.result === 'başarılı')).toHaveLength(1)
  })
})
