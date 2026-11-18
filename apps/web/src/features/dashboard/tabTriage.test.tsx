import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { usePreferences } from '../../app/preferences'
import { WaitingPage } from './WaitingPage'
import { resetTabConfirm } from './DashboardPanels'

const wrap = (ui: React.ReactNode) => render(<MemoryRouter initialEntries={['/']}>{ui}</MemoryRouter>)
const recQuestion = () => {
  const ids = rowsOf().map((r) => r.getAttribute('data-qid'))
  return useStore.getState().questions.find((x) => x.status === 'open' && x.recommendedOptionId && ids.includes(x.id))!
}
const rowsOf = () => within(screen.getByRole('list', { name: 'Sıradaki kararlar' })).getAllByRole('listitem')

describe('Sıradaki kararlar: Tab triyajı', () => {
  beforeEach(() => {
    act(() => useStore.getState().resetMock())
    localStorage.clear()
    resetTabConfirm()
    act(() => usePreferences.getState().setTab({ enabled: true, skipConfirm: true, tourSeen: true }))
  })

  it('ipucu çubuğu görünür; Tab kapalıyken satır odaklanamaz', () => {
    wrap(<WaitingPage />)
    expect(screen.getByText(/öneriyi kabul et · /).textContent).toContain('geri')
    expect(rowsOf()[0]!.getAttribute('tabindex')).toBe('0')
    act(() => usePreferences.getState().setTab({ enabled: false }))
    expect(rowsOf()[0]!.getAttribute('tabindex')).toBeNull()
    expect(screen.queryByText(/öneriyi kabul et · /)).toBeNull()
  })

  it('Tab önerili soruyu önerilen şıkla cevaplar ve sonraki satıra odaklanır', async () => {
    wrap(<WaitingPage />)
    const q = recQuestion()
    const rows = rowsOf()
    const i = rows.findIndex((r) => r.getAttribute('data-qid') === q.id)
    expect(i).toBeGreaterThanOrEqual(0)
    const nextId = rows[i + 1]?.getAttribute('data-qid')
    rows[i]!.focus()
    fireEvent.keyDown(rows[i]!, { key: 'Tab' })
    await waitFor(() => expect(useStore.getState().questions.find((x) => x.id === q.id)!.answer?.optionId).toBe(q.recommendedOptionId))
    if (nextId) await waitFor(() => expect(document.activeElement?.getAttribute('data-qid')).toBe(nextId))
  })

  it('ilk kullanımda onay sorar; onay verilmeden cevap gitmez', async () => {
    act(() => usePreferences.getState().setTab({ skipConfirm: false }))
    wrap(<WaitingPage />)
    const q = recQuestion()
    const row = rowsOf().find((r) => r.getAttribute('data-qid') === q.id)!
    fireEvent.keyDown(row, { key: 'Tab' })
    expect(await screen.findByText('Tab ile cevap gönderilecek')).toBeTruthy()
    expect(useStore.getState().questions.find((x) => x.id === q.id)!.answer).toBeNull()
  })

  it('imzasız onay Tab ile onaylanmaz', () => {
    wrap(<WaitingPage />)
    const a = useStore.getState().approvals.find((x) => x.status === 'pending' && !(x.type === 'imza' && x.specId))
    if (!a) return
    const row = rowsOf().find((r) => r.textContent?.includes(a.key))!
    fireEvent.keyDown(row, { key: 'Tab' })
    expect(useStore.getState().approvals.find((x) => x.id === a.id)!.status).toBe('pending')
  })
})
