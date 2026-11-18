import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { usePreferences } from '../../app/preferences'
import { QuestionDetailPage } from './QuestionDetailPage'

const open = () =>
  render(
    <MemoryRouter initialEntries={['/sorular/s-14']}>
      <Routes>
        <Route path="/sorular/:id" element={<QuestionDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
const box = () => screen.getByLabelText(/Yorum \(isteğe bağlı\)/) as HTMLTextAreaElement

describe('soru cevabı: hayalet öneri', () => {
  beforeEach(() => {
    act(() => useStore.getState().resetMock())
    act(() => usePreferences.getState().setTab({ enabled: true }))
  })

  it('önerilen şıkkın gerekçesi soluk görünür, Tab kabul eder, otomatik göndermez', () => {
    open()
    const q = useStore.getState().questions.find((x) => x.id === 's-14')!
    const rec = q.options.find((o) => o.id === q.recommendedOptionId)!
    const ghost = box().placeholder
    expect(ghost).toBe((q.recommendation ?? '').trim() || rec.pros)
    expect(screen.getByText('⇥ öneriyi kabul et')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Rootless Docker/ }))
    fireEvent.keyDown(box(), { key: 'Tab' })
    expect(box().value).toBe(ghost)
    expect((document.querySelector(`input[type=radio][value="${rec.id}"]`) as HTMLInputElement).checked).toBe(true)
    expect(useStore.getState().questions.find((x) => x.id === 's-14')!.status).toBe('open')
  })

  it('Tab kısayolları kapalıyken öneri görünmez', () => {
    act(() => usePreferences.getState().setTab({ enabled: false }))
    open()
    expect(screen.queryByText('⇥ öneriyi kabul et')).toBeNull()
  })
})
