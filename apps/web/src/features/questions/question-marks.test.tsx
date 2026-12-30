import { act, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Question } from '@tabtab/domain'
import { useStore } from '../../mocks/store'
import { QuestionDetailPage } from './QuestionDetailPage'
import { QuestionRoundPage } from './QuestionRoundPage'

// spec-0042 AC-12: kural işaretleri ve geri dönüş maliyeti.

const MARKS = /^(Öneri yok|Kaynak yok|Geri dönüş maliyeti yok|Birden çok soru|8 satırdan uzun|Şık yok)$/
const ALL = ['Öneri yok', 'Kaynak yok', 'Geri dönüş maliyeti yok', 'Birden çok soru', '8 satırdan uzun']
const lines = (n: number) => Array.from({ length: n }, (_, i) => `satır ${i + 1}`).join('\n')
const BROKEN: Partial<Question> = { title: 'Örnek soru? İkinci soru?', body: lines(9), recommendation: '  ', source: null, rollbackCost: null }
const CLEAN: Partial<Question> = { title: 'Örnek soru?', body: lines(8), recommendation: 'Evet', source: 'spec', rollbackCost: 'Bir gün' }

function add(over: Partial<Question>): Question {
  const base = useStore.getState().questions.find((x) => x.id === 's-14')!
  const q: Question = {
    ...base, id: 't-1', key: 'S-901', askedBy: 'agent-a', status: 'open', answer: null, comments: [], options: [], recommendedOptionId: null,
    recommendedValue: null, roundId: 'r-test', decisionId: null, draft: null, visibility: 'customer', ...BROKEN, ...over,
  }
  act(() => useStore.setState((s) => ({ questions: [...s.questions, q] })))
  return q
}
const PAGES = [['ayrıntı', '/sorular/t-1'], ['tur', '/sorular/tur/r-test']] as const
function show(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/sorular/:id" element={<QuestionDetailPage />} />
        <Route path="/sorular/tur/:roundId" element={<QuestionRoundPage />} />
      </Routes>
    </MemoryRouter>,
  )
}
const marks = () => screen.queryAllByText(MARKS).map((e) => e.textContent)
const cost = () => screen.queryByText(/^Geri dönüş maliyeti:/)

beforeEach(() => {
  act(() => useStore.getState().resetMock())
  localStorage.clear()
})

describe.each(PAGES)('spec-0042 AC-12: %s ekranı', (_name, path) => {
  it('ihlallerin her biri sırayla metinli etiket olur; "Şık yok" ve maliyet satırı yok', () => {
    add({ kind: 'single' })
    show(path)
    expect(marks()).toEqual(ALL)
    expect(cost()).toBeNull()
  })

  it('ihlal yoksa işaret yok; maliyet düz metin olarak görünür', () => {
    add({ ...CLEAN, rollbackCost: '<b>Bir gün</b> **geri**' })
    show(path)
    expect(marks()).toEqual([])
    expect(cost()?.textContent).toBe('Geri dönüş maliyeti: <b>Bir gün</b> **geri**')
  })

  it('hiç şık seçmeyen önerilen değer öneri sayılmaz', () => {
    add({ ...CLEAN, recommendation: null, recommendedValue: { kind: 'multi', optionIds: [] } })
    show(path)
    expect(marks()).toEqual(['Öneri yok'])
  })

  it('netleştirme bekleyen ajan sorusu işaretlenir', () => {
    add({ status: 'clarification_requested' })
    show(path)
    expect(marks()).toEqual(ALL)
  })

  it.each([['ceo'], ['system:import']])('%s sorusunda işaret yok, maliyet görünür', (askedBy) => {
    add({ askedBy, rollbackCost: 'Bir gün' })
    show(path)
    expect(marks()).toEqual([])
    expect(cost()).toBeTruthy()
  })

  it.each([['answered'], ['decided'], ['withdrawn']] as const)('%s durumunda işaret yok', (status) => {
    add({ status })
    show(path)
    expect(screen.getAllByText('Örnek soru? İkinci soru?', { exact: false }).length).toBeGreaterThan(0)
    expect(marks()).toEqual([])
  })

  it('müşteri görünümünde ne işaret ne maliyet', () => {
    act(() => useStore.getState().setCustomerView(true))
    add({ rollbackCost: 'Bir gün' })
    show(path)
    expect(screen.getAllByText('Örnek soru? İkinci soru?', { exact: false }).length).toBeGreaterThan(0)
    expect(marks()).toEqual([])
    expect(cost()).toBeNull()
  })
})

describe('spec-0042 AC-12: öneri', () => {
  it.each([
    ['önerilen şık', { options: [{ id: 'a', label: 'A', pros: '', cons: '' }], recommendedOptionId: 'a' }],
    ['önerilen değer', { kind: 'yesno', recommendedValue: { value: true } }],
  ] as const)('%s öneri sayılır', (_name, over) => {
    add({ ...CLEAN, recommendation: null, ...(over as Partial<Question>) })
    show('/sorular/t-1')
    expect(marks()).toEqual([])
  })

  it('turda işaretler ait olduğu sorunun kartında çizilir', () => {
    add({})
    add({ ...CLEAN, id: 't-2', key: 'S-902', title: 'Temiz soru?' })
    show('/sorular/tur/r-test')
    expect(within(screen.getByRole('region', { name: /S-901/ })).getAllByText(MARKS)).toHaveLength(5)
    expect(within(screen.getByRole('region', { name: /S-902/ })).queryByText(MARKS)).toBeNull()
  })
})
