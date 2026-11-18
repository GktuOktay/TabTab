import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { mockAgent } from '../../mocks/principal'
import { useFlagStore } from '../../ui/flags'
import { QuestionDetailPage } from './QuestionDetailPage'

// spec-0005: netleştirme döngüsü (CEO tarafı). "?" içeren şıksız serbest metin netleştirme sayılır; CEO geçersiz kılabilir.
const q = (id = 's-14') => useStore.getState().questions.find((x) => x.id === id)!

function renderAt(path = '/sorular/s-14') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/sorular/:id" element={<QuestionDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  useStore.getState().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('netleştirme istegi (CEO)', () => {
  it('"Netleştirme istiyorum" seçeneği: metinle gönderilir, soru açık kalır, iç yorum diziye girer', async () => {
    renderAt()
    fireEvent.click(screen.getByRole('radio', { name: 'Netleştirme istiyorum' }))
    fireEvent.change(screen.getByLabelText('Neyi netleştirelim?'), { target: { value: 'Hangi sürüm kastediliyor' } })
    expect(screen.getByRole('button', { name: 'Netleştirme iste' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Netleştirme iste' }))
    await waitFor(() => expect(q().status).toBe('clarification_requested'))
    expect(q().answer).toBeNull()
    expect(q().comments.at(-1)).toMatchObject({ author: 'ceo', text: 'Hangi sürüm kastediliyor', visibility: 'internal' })
    // soru kilitlenmez: durum rozeti ve bekleme bandı
    expect(await screen.findByText(/Netleştirme istediniz/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cevapla' })).toBeTruthy()
  })

  it('metin boşsa gönderilmez', () => {
    renderAt()
    fireEvent.click(screen.getByRole('radio', { name: 'Netleştirme istiyorum' }))
    fireEvent.click(screen.getByRole('button', { name: 'Netleştirme iste' }))
    expect(screen.getByRole('alert').textContent).toMatch(/netleştirmemizi/)
    expect(q().status).toBe('open')
  })

  it('şıksız serbest metinde "?" varsa otomatik netleştirme: not görünür, düğme değişir', async () => {
    renderAt()
    fireEvent.click(screen.getByRole('radio', { name: 'Hiçbiri, şöyle olsun' }))
    fireEvent.change(screen.getByLabelText('Nasıl olsun?'), { target: { value: 'Bu ne demek?' } })
    expect(screen.getByText('Netleştirme isteği olarak gönderilecek')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Netleştirme iste' }))
    await waitFor(() => expect(q().status).toBe('clarification_requested'))
    expect(q().answer).toBeNull()
  })

  it('geçersiz kılma: anahtar kapatılınca "?" içeren metin cevap olarak gider', async () => {
    renderAt()
    fireEvent.click(screen.getByRole('radio', { name: 'Hiçbiri, şöyle olsun' }))
    fireEvent.change(screen.getByLabelText('Nasıl olsun?'), { target: { value: 'Neden olmasın?' } })
    fireEvent.click(screen.getByRole('switch', { name: 'Netleştirme isteği olarak gönder' }))
    expect(screen.getByText('Cevap olarak gönderilecek')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cevapla' }))
    await waitFor(() => expect(q().status).toBe('answered'))
    expect(q().answer?.custom).toBe('Neden olmasın?')
  })

  it('şık seçiliyken yorumdaki "?" netleştirme sayılmaz; "?" yoksa not çıkmaz', () => {
    renderAt()
    fireEvent.click(screen.getByRole('radio', { name: /Rootless Docker/ }))
    fireEvent.change(screen.getByLabelText(/Yorum \(isteğe bağlı\)/), { target: { value: 'emin misin?' } })
    expect(screen.queryByText(/Netleştirme isteği olarak gönderilecek/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Cevapla' })).toBeTruthy()
  })
})

describe('konuşma dizisi ve ajan yanıtı', () => {
  it('ajan yanıtı soruyu yeniden "cevap bekliyor" yapar; CEO + ajan yorumları sırayla görünür; CEO kesin cevapla kapatır', async () => {
    const s = useStore.getState()
    expect(s.requestClarification('s-14', 'Hangi ortam?')).toBe(true)
    expect(s.replyToQuestion('s-14', 'Üretim ortamı.', { recommendation: 'Üretim' }, mockAgent('business-analyst'))).toBe(true)
    expect(q().status).toBe('open')
    expect(q().recommendation).toBe('Üretim')
    // yanıt bildirimi (soru kutusuna yeniden düşer)
    expect(useStore.getState().notifications.some((n) => n.recordId === 's-14' && n.kind === 'soru' && !n.read && /netleştirme yanıtı/.test(n.title))).toBe(true)
    renderAt()
    const thread = screen.getByRole('list', { name: 'Konuşma' })
    expect(thread.textContent).toMatch(/Hangi ortam\?[\s\S]*Üretim ortamı\./)
    fireEvent.click(screen.getByRole('radio', { name: /Rootless Docker/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cevapla' }))
    await waitFor(() => expect(q().status).toBe('answered'))
  })

  it('yetki: ajan netleştirme isteyemez; CEO ajan yanıtı yazamaz; bekleme dışında yanıt reddedilir', () => {
    const s = useStore.getState()
    expect(s.requestClarification('s-14', 'ben?', mockAgent('business-analyst'))).toBe(false)
    expect(q().status).toBe('open')
    expect(s.replyToQuestion('s-14', 'erken', undefined, mockAgent('business-analyst'))).toBe(false) // henüz istek yok
    s.requestClarification('s-14', 'şu?')
    expect(s.replyToQuestion('s-14', 'ben CEO', undefined, { kind: 'ceo' })).toBe(false)
    expect(q().status).toBe('clarification_requested')
    // ajan soruyu cevaplayamaz
    s.answerQuestion('s-14', { optionId: 'a' }, mockAgent('business-analyst'))
    expect(q().answer).toBeNull()
  })

  it('müşteri görünümü: iç netleştirme yorumları gizlenir', async () => {
    useStore.getState().requestClarification('s-14', 'iç not?')
    useStore.getState().setCustomerView(true)
    renderAt()
    expect(screen.queryByText('iç not?')).toBeNull()
  })
})
