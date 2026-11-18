import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { QuestionDetailPage } from './QuestionDetailPage'
import { QuestionsListPage } from './QuestionsListPage'
import { DecisionDetailPage } from './DecisionDetailPage'
import { RequirementsPage } from './RequirementsPage'
import { DecisionsListPage } from './DecisionsListPage'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/sorular" element={<QuestionsListPage />} />
        <Route path="/sorular/:id" element={<QuestionDetailPage />} />
        <Route path="/kararlar" element={<DecisionsListPage />} />
        <Route path="/kararlar/:id" element={<DecisionDetailPage />} />
        <Route path="/isterler" element={<RequirementsPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  useStore.getState().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('soru detay', () => {
  it('şık ve yorum birlikte kaydedilir, panel kilitlenir', async () => {
    renderAt('/sorular/s-14')
    // önerilen şık hazır gelir; başka şık seç
    fireEvent.click(screen.getByRole('radio', { name: /Rootless Docker/ }))
    fireEvent.change(screen.getByLabelText(/Yorum \(isteğe bağlı\)/), {
      target: { value: 'Kök korunsun.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cevapla' }))
    expect(document.querySelector('button[aria-busy="true"]')).toBeTruthy()
    await waitFor(() => expect(useStore.getState().questions.find((q) => q.id === 's-14')?.status).toBe('answered'))
    const a = useStore.getState().questions.find((q) => q.id === 's-14')!.answer!
    expect(a.optionId).toBe('b')
    expect(a.comment).toBe('Kök korunsun.')
    expect(await screen.findByText(/Cevap verildi, panel kilitli/)).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Cevaplandı · Rootless Docker/)
    expect(screen.getByRole('status').textContent).toMatch(/Yorum: Kök korunsun\./)
    expect(screen.queryByRole('button', { name: 'Cevapla' })).toBeNull()
    expect(useFlagStore.getState().flags.length).toBe(1)
  })

  it('"Hiçbiri" seçilip metin yazılmazsa cevaplamaz', () => {
    renderAt('/sorular/s-14')
    fireEvent.click(screen.getByRole('radio', { name: 'Hiçbiri, şöyle olsun' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cevapla' }))
    expect(screen.getByRole('alert').textContent).toMatch(/yazın/)
    expect(useStore.getState().questions.find((q) => q.id === 's-14')?.status).toBe('open')
  })

  it('soru turu ilerlemesi ve önceki/sonraki gösterilir', () => {
    renderAt('/sorular/s-15')
    expect(screen.getByText('2/3')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Önceki/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Sonraki/ })).toBeTruthy()
  })

  it('cevaplanan soru karara dönüşür ve soruya bağlanır', async () => {
    renderAt('/sorular/s-11')
    fireEvent.click(screen.getByRole('button', { name: 'Karara dönüştür' }))
    const s = useStore.getState()
    const q = s.questions.find((x) => x.id === 's-11')!
    expect(q.status).toBe('decided')
    const d = s.decisions.find((x) => x.id === q.decisionId)!
    expect(d.sourceQuestionId).toBe('s-11')
    expect(d.status).toBe('proposed')
    expect(d.chosenOptionId).toBe('b')
    // karar detayına gider
    expect(await screen.findByRole('heading', { level: 1, name: q.title })).toBeTruthy()
  })

  it('müşteri görünümünde iç soru bulunamaz, eylem paneli yok', () => {
    useStore.getState().setCustomerView(true)
    renderAt('/sorular/s-14')
    expect(screen.getByText('Soru bulunamadı')).toBeTruthy()
    renderAt('/sorular/s-15')
    expect(screen.queryByRole('button', { name: 'Cevapla' })).toBeNull()
  })
})

describe('listeler', () => {
  it('sorular listesi açık soruyu gösterir, müşteri görünümünde iç satırı gizler', () => {
    renderAt('/sorular?p=sr')
    expect(screen.getByText('Yedekleme hedefi yerel disk mi, NAS mı?')).toBeTruthy()
    act(() => useStore.getState().setCustomerView(true))
    expect(screen.queryByText('Yedekleme hedefi yerel disk mi, NAS mı?')).toBeNull()
    expect(screen.getByText('Müşteri portalında giriş e-posta mı, telefon mu?')).toBeTruthy()
  })

  it('isterler listesi kabul ölçütlerini çekmecede açar', () => {
    renderAt('/isterler?p=sr')
    fireEvent.click(screen.getByText('Müşteri kendi siparişlerini görebilsin'))
    expect(screen.getByText('Sipariş durumu anlık görünür')).toBeTruthy()
  })
})

describe('karar detay', () => {
  it('önerilen karar kabul edilir', () => {
    renderAt('/kararlar/adr-6')
    fireEvent.click(screen.getByRole('button', { name: 'Kabul et' }))
    const d = useStore.getState().decisions.find((x) => x.id === 'adr-6')!
    expect(d.status).toBe('accepted')
    expect(d.chosenOptionId).toBe('a')
  })

  it('yerini al eskisini bağlar, silmez', () => {
    renderAt('/kararlar/adr-3')
    fireEvent.click(screen.getByRole('button', { name: 'Yerini al' }))
    fireEvent.change(screen.getByLabelText(/Yeni kararın başlığı/), {
      target: { value: 'Oturum 30 dakika' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Yeni karar öner' }))
    const s = useStore.getState()
    const old = s.decisions.find((x) => x.id === 'adr-3')!
    expect(old.status).toBe('superseded')
    expect(s.decisions.find((x) => x.id === old.supersededBy)?.links.from).toContain('adr-3')
  })
})

describe('v2: kapsam ve sıralama', () => {
  const rowTitles = () => [...document.querySelectorAll('tbody tr')].map((r) => r.querySelector('.qa-title')?.textContent ?? '')

  it('kapsam soruları süzer; birden çok projede Proje sütunu çıkar, tek projede çıkmaz', () => {
    const qs = useStore.getState().questions.filter((q) => q.visibility === 'customer' || true)
    const projects = [...new Set(qs.map((q) => q.projectId))]
    expect(projects.length).toBeGreaterThan(1)
    const first = projects[0]
    const other = qs.find((q) => q.projectId !== first)!
    renderAt('/sorular')
    expect(screen.getByRole('columnheader', { name: /Proje/ })).toBeTruthy()
    expect(screen.getByText(other.title)).toBeTruthy()
    act(() => useStore.getState().setScope([first]))
    expect(screen.queryByRole('columnheader', { name: /^Proje/ })).toBeNull()
    expect(screen.queryByText(other.title)).toBeNull()
  })

  it('varsayılan sıra Güncellenme ↓, ?s=created:asc tarihe göre artan sıralar', () => {
    const qs = useStore.getState().questions
    const byUpdated = [...qs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const { unmount } = renderAt('/sorular')
    expect(rowTitles()[0]).toBe(byUpdated[0].title)
    unmount()
    renderAt('/sorular?s=created:asc')
    const asc = [...qs].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    expect(rowTitles()[0]).toBe(asc[0].title)
  })

  it('kararlar listesi kapsam ve "Karar tarihi" sıralaması ile açılır', () => {
    const ds = useStore.getState().decisions
    act(() => useStore.getState().setScope(['sr']))
    renderAt('/kararlar?s=created:asc')
    const expected = ds.filter((d) => d.projectId === 'sr').sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    expect(rowTitles()[0]).toBe(expected[0].title)
    expect(screen.getByRole('button', { name: /Sırala: Karar tarihi/ })).toBeTruthy()
  })

  it('detayda proje rozeti, iz çubuğu ve yeni adresli bağlantılar', () => {
    renderAt('/sorular/s-14')
    expect(screen.getByRole('navigation', { name: 'İz çubuğu' }).textContent).toMatch(/Sorular.*S-14/)
    expect(document.querySelector('.pbadge')).toBeTruthy()
    for (const a of document.querySelectorAll('main a, .dl a')) expect(a.getAttribute('href') ?? '').not.toMatch(/^\/p\//)
  })
})
