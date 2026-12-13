import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Question, QuestionKind, QuestionTypeSpec, RecommendedValue } from '@tabtab/domain'
import { useStore } from '../../mocks/store'
import { CEO, mockAgent } from '../../mocks/principal'
import { usePreferences } from '../../app/preferences'
import { useFlagStore } from '../../ui/flags'
import { WaitingPage } from '../dashboard/WaitingPage'
import { resetTabConfirm } from '../dashboard/tabConfirm'
import { QuestionDetailPage } from './QuestionDetailPage'
import { QuestionRoundPage } from './QuestionRoundPage'

// WP-12 (F-61..F-63): tipli sorular, tab hayaleti, sıralama (klavye), taslak, soru turu, "cevabınla değiştirdim".

const opts = (labels: string[]) => labels.map((l, i) => ({ id: `o${i}`, label: l, pros: `${l} artı`, cons: `${l} eksi` }))
let n = 100
function add(over: Partial<Question> & { kind: QuestionKind }): Question {
  const base = useStore.getState().questions.find((x) => x.id === 's-14')!
  const id = `t-${++n}`
  const q: Question = { ...base, id, key: `S-${n}`, title: `Tipli ${over.kind} ${n}`, status: 'open', answer: null, comments: [], options: [], recommendedOptionId: null, recommendation: null, roundId: null, decisionId: null, draft: null, changeReports: undefined, recommendedValue: null, typeSpec: undefined, ...over }
  act(() => useStore.setState((s) => ({ questions: [...s.questions, q] })))
  return q
}
const get = (id: string) => useStore.getState().questions.find((x) => x.id === id)!

function open(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/sorular/${id}`]}>
      <Routes>
        <Route path="/sorular/:id" element={<QuestionDetailPage />} />
        <Route path="/sorular/tur/:roundId" element={<QuestionRoundPage />} />
      </Routes>
    </MemoryRouter>,
  )
}
const comment = () => screen.getByLabelText(/Kendi cevabım/) as HTMLTextAreaElement
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Cevapla' }))

beforeEach(() => {
  act(() => useStore.getState().resetMock())
  useFlagStore.setState({ flags: [], ringTick: 0 })
  localStorage.clear()
  act(() => usePreferences.getState().setTab({ enabled: true, skipConfirm: true, tourSeen: true }))
})

describe('çoklu seçim', () => {
  it('min/max sınırı: dolunca kalan şıklar kapanır; eksikse hata; geçerliyse cevap tipli değerle kaydolur', async () => {
    const q = add({ kind: 'multi', typeSpec: { min: 1, max: 2 } as QuestionTypeSpec, options: opts(['E-posta', 'SMS', 'Push']) })
    open(q.id)
    expect(screen.getByText(/En az 1, en fazla 2 şık seçin/)).toBeTruthy()
    submit()
    expect(screen.getByRole('alert').textContent).toMatch(/Bir cevap girin/)
    fireEvent.click(screen.getByRole('checkbox', { name: /E-posta/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Push/ }))
    expect((screen.getByRole('checkbox', { name: /SMS/ }) as HTMLInputElement).disabled).toBe(true)
    submit()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer?.value).toEqual({ kind: 'multi', optionIds: ['o0', 'o2'] })
    expect(get(q.id).answer?.custom).toBe('E-posta, Push')
    expect(await screen.findByText(/Cevap verildi, panel kilitli/)).toBeTruthy()
  })

  it('Tab hayaleti: önerilen şıklar seçilir, gerekçe yoruma yazılır', async () => {
    const rec: RecommendedValue = { kind: 'multi', optionIds: ['o1', 'o2'] }
    const q = add({ kind: 'multi', options: opts(['A', 'B', 'C']), recommendedValue: rec, recommendation: 'B ve C yeterli' })
    open(q.id)
    expect(comment().placeholder).toBe('B ve C yeterli')
    fireEvent.keyDown(comment(), { key: 'Tab' })
    expect(comment().value).toBe('B ve C yeterli')
    expect((screen.getByRole('checkbox', { name: /^B/ }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: /^C/ }) as HTMLInputElement).checked).toBe(true)
    expect(get(q.id).status).toBe('open') // otomatik gönderilmez
  })
})

describe('sıralama', () => {
  const ranking = () => add({ kind: 'ranking', options: opts(['Hız', 'Güvenlik', 'Maliyet']), recommendedValue: { kind: 'ranking', optionIds: ['o1', 'o0', 'o2'] } })
  const order = () => within(screen.getByRole('list', { name: 'Sıralama' })).getAllByRole('listitem').map((li) => li.getAttribute('data-rid'))

  it('klavye: Boşluk ile tut, ok ile taşı, Boşluk ile bırak; sıra cevapla kaydolur', async () => {
    const q = ranking()
    open(q.id)
    expect(order()).toEqual(['o0', 'o1', 'o2'])
    submit()
    expect(screen.getByRole('alert').textContent).toMatch(/Bir cevap girin ya da "Kendi cevabım"/)
    const first = within(screen.getByRole('list', { name: 'Sıralama' })).getAllByRole('listitem')[0]!
    first.focus()
    fireEvent.keyDown(first, { key: ' ' })
    expect(first.getAttribute('aria-label')).toMatch(/tutuldu/)
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    fireEvent.keyDown(first, { key: ' ' })
    expect(order()).toEqual(['o1', 'o2', 'o0'])
    submit()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer?.value).toEqual({ kind: 'ranking', optionIds: ['o1', 'o2', 'o0'] })
  })

  it('ok tuşları tutulmadan yalnız odağı gezdirir (sıra bozulmaz); Alt+ok taşır; düğmeler de taşır', () => {
    const q = ranking()
    open(q.id)
    const items = () => within(screen.getByRole('list', { name: 'Sıralama' })).getAllByRole('listitem')
    fireEvent.keyDown(items()[0]!, { key: 'ArrowDown' })
    expect(order()).toEqual(['o0', 'o1', 'o2'])
    fireEvent.keyDown(items()[0]!, { key: 'ArrowDown', altKey: true })
    expect(order()).toEqual(['o1', 'o0', 'o2'])
    fireEvent.click(screen.getByRole('button', { name: 'Maliyet yukarı taşı' }))
    expect(order()).toEqual(['o1', 'o2', 'o0'])
  })

  it('Tab hayaleti: önerilen sıra uygulanır', async () => {
    const q = ranking()
    open(q.id)
    fireEvent.keyDown(comment(), { key: 'Tab' })
    expect(order()).toEqual(['o1', 'o0', 'o2'])
    expect(comment().value).toBe('1. Güvenlik > 2. Hız > 3. Maliyet')
    submit()
    await waitFor(() => expect(get(q.id).answer?.value).toEqual({ kind: 'ranking', optionIds: ['o1', 'o0', 'o2'] }))
  })

  it('verilen sıralama numaralı listede gösterilir', async () => {
    const q = ranking()
    open(q.id)
    fireEvent.click(screen.getByRole('button', { name: 'Bu sırayı onayla' }))
    submit()
    const done = await screen.findByRole('list', { name: 'Verilen sıralama' })
    expect(within(done).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Hız', 'Güvenlik', 'Maliyet'])
  })
})

describe('sayı, tarih, evet/hayır, metin', () => {
  it('sayı: aralık dışı hata verir, birim cevapla görünür', async () => {
    const q = add({ kind: 'number', typeSpec: { min: 1, max: 30, unit: 'gün' }, recommendedValue: { kind: 'number', value: 14 } })
    open(q.id)
    const input = screen.getByLabelText('Sayı') as HTMLInputElement
    fireEvent.change(input, { target: { value: '45' } })
    submit()
    expect(screen.getByRole('alert').textContent).toMatch(/En fazla 30 gün/)
    fireEvent.change(input, { target: { value: '14' } })
    submit()
    await waitFor(() => expect(get(q.id).answer?.value).toEqual({ kind: 'number', value: 14 }))
    expect(await screen.findByText(/14 gün/)).toBeTruthy()
  })

  it('sayı: Tab hayaleti öneri sayıyı doldurur', () => {
    const q = add({ kind: 'number', typeSpec: { unit: 'sn' }, recommendedValue: { kind: 'number', value: 30 }, recommendation: 'Varsayılan 30 sn' })
    open(q.id)
    fireEvent.keyDown(comment(), { key: 'Tab' })
    expect((screen.getByLabelText('Sayı') as HTMLInputElement).value).toBe('30')
  })

  it('tarih ve evet/hayır', async () => {
    const d = add({ kind: 'date', typeSpec: { minDate: '2026-01-01' } })
    const { unmount } = open(d.id)
    fireEvent.change(screen.getByLabelText('Tarih'), { target: { value: '2025-12-31' } })
    submit()
    expect(screen.getByRole('alert').textContent).toMatch(/2026-01-01/)
    fireEvent.change(screen.getByLabelText('Tarih'), { target: { value: '2026-03-04' } })
    submit()
    await waitFor(() => expect(get(d.id).answer?.value).toEqual({ kind: 'date', value: '2026-03-04' }))
    unmount()
    const y = add({ kind: 'yesno', recommendedValue: { kind: 'yesno', value: true } })
    open(y.id)
    expect(screen.getByText('Önerilen')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Hayır/ }))
    submit()
    await waitFor(() => expect(get(y.id).answer?.value).toEqual({ kind: 'yesno', value: false }))
  })

  it('serbest metin: boş gönderilmez; öneri yok', async () => {
    const q = add({ kind: 'text', recommendedValue: { kind: 'text', value: 'x' } })
    open(q.id)
    expect(comment().placeholder).not.toBe('x')
    submit()
    expect(screen.getByRole('alert')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Cevabınız'), { target: { value: 'Pazartesi' } })
    submit()
    await waitFor(() => expect(get(q.id).answer?.value).toEqual({ kind: 'text', value: 'Pazartesi' }))
  })
})

describe('netleştirme döngüsü tipli soruda', () => {
  it('"Netleştirme istiyorum" anahtarı cevap yerine istek gönderir; soru açık kalır', async () => {
    const q = add({ kind: 'number' })
    open(q.id)
    fireEvent.click(screen.getByRole('switch', { name: 'Netleştirme istiyorum' }))
    fireEvent.change(screen.getByLabelText('Neyi netleştirelim?'), { target: { value: 'Hangi birim?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Netleştirme iste' }))
    await waitFor(() => expect(get(q.id).status).toBe('clarification_requested'))
    expect(get(q.id).answer).toBeNull()
    expect(get(q.id).comments.at(-1)?.text).toBe('Hangi birim?')
  })
})

describe('taslak ve soru turu', () => {
  it('taslak kaydedilir, sayfa yeniden açılınca kaldığı yerden döner', async () => {
    const q = add({ kind: 'multi', options: opts(['A', 'B', 'C']), typeSpec: { min: 2 } })
    const first = open(q.id)
    fireEvent.click(screen.getByRole('checkbox', { name: /^A/ }))
    fireEvent.change(comment(), { target: { value: 'bir bakayım' } })
    fireEvent.click(screen.getByRole('button', { name: 'Taslağı kaydet' }))
    await waitFor(() => expect(get(q.id).draft?.value).toEqual({ kind: 'multi', optionIds: ['o0'] }))
    expect(get(q.id).status).toBe('open')
    first.unmount()
    open(q.id)
    expect((screen.getByRole('checkbox', { name: /^A/ }) as HTMLInputElement).checked).toBe(true)
    expect(comment().value).toBe('bir bakayım')
  })

  it('soru turu: ilerleme, hazır olanları gönder (yarım tur), taslak; geçersiz cevap gönderimi durdurur', async () => {
    const roundId = 'tur-wp12'
    const a = add({ kind: 'multi', options: opts(['A', 'B']), roundId, roundTitle: 'Kurulum turu' })
    const b = add({ kind: 'ranking', options: opts(['X', 'Y']), roundId })
    const c = add({ kind: 'number', typeSpec: { max: 10 }, roundId })
    render(
      <MemoryRouter initialEntries={[`/sorular/tur/${roundId}`]}>
        <Routes>
          <Route path="/sorular/tur/:roundId" element={<QuestionRoundPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Kurulum turu' })).toBeTruthy()
    expect(screen.getByText('0/3')).toBeTruthy()
    // yalnız birini doldur: hazır sayısı 1
    const sec = (q: Question) => screen.getByRole('region', { name: new RegExp(q.key) })
    fireEvent.click(within(sec(a)).getByRole('checkbox', { name: /^A/ }))
    expect(screen.getByText('1 gönderime hazır')).toBeTruthy()
    // geçersiz sayı: gönderim durur
    fireEvent.change(within(sec(c)).getByLabelText('Sayı'), { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: /Hazır olanları gönder/ }))
    expect(within(sec(c)).getByRole('alert').textContent).toMatch(/En fazla 10/)
    expect(get(a.id).status).toBe('open')
    // sayıyı düzelt, sıralamayı boş bırak: yarım tur gider
    fireEvent.change(within(sec(c)).getByLabelText('Sayı'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: /Hazır olanları gönder \(2\)/ }))
    await waitFor(() => expect(get(c.id).status).toBe('answered'))
    expect(get(a.id).answer?.value).toEqual({ kind: 'multi', optionIds: ['o0'] })
    expect(get(b.id).status).toBe('open')
    expect(await screen.findByText('2/3')).toBeTruthy()
    // kalan sıralama taslağı
    fireEvent.click(within(sec(b)).getByRole('button', { name: 'Bu sırayı onayla' }))
    fireEvent.click(screen.getByRole('button', { name: 'Taslağı kaydet' }))
    await waitFor(() => expect(get(b.id).draft?.value).toEqual({ kind: 'ranking', optionIds: ['o0', 'o1'] }))
  })
})

describe('"diyagramda göster" ve "cevabınla değiştirdim"', () => {
  it('şık diyagram düğümlerine bağlanınca bağlantı tuvali odaklı açar', () => {
    const o = opts(['Doğrula', 'Atla'])
    o[0] = { ...o[0]!, diagram: { diagramId: 'DG1', nodeIds: ['karar', 'son'] } } as (typeof o)[number]
    const q = add({ kind: 'single', options: o })
    open(q.id)
    const links = screen.getAllByRole('link', { name: 'Doğrula için diyagramda göster' })
    expect(links.length).toBeGreaterThan(0)
    for (const l of links) expect(l.getAttribute('href')).toBe('/mimari?d=DG1&n=karar,son')
    expect(screen.queryByRole('link', { name: 'Atla için diyagramda göster' })).toBeNull()
  })

  it('cevaptan sonra ajan bildirir: özet ve fark cevabın altında görünür; cevaplanmadan reddedilir', async () => {
    const q = add({ kind: 'number', typeSpec: { unit: 'sn' } })
    expect(useStore.getState().reportQuestionChange(q.id, 'erken', [], mockAgent('business-analyst'))).toBe(false)
    expect(get(q.id).changeReports).toBeUndefined()
    open(q.id)
    fireEvent.change(screen.getByLabelText('Sayı'), { target: { value: '30' } })
    submit()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    act(() => {
      useStore.getState().reportQuestionChange(q.id, 'Zaman aşımını 30 sn yaptım', [{ type: 'issue', ref: 'SR-I1', summary: 'Kabul ölçütü', before: '10 sn', after: '30 sn' }], mockAgent('business-analyst'))
    })
    const box = await screen.findByRole('region', { name: 'Cevabınla değiştirdim' })
    expect(within(box).getByText('Zaman aşımını 30 sn yaptım')).toBeTruthy()
    expect(within(box).getByText('10 sn')).toBeTruthy()
    expect(within(box).getByText('30 sn')).toBeTruthy()
    expect(useStore.getState().notifications.some((x) => x.recordId === q.id && /cevabınla değiştirdim/.test(x.title))).toBe(true)
  })

  it('CEO değişiklik bildiremez', () => {
    const q = add({ kind: 'yesno', status: 'answered' })
    expect(useStore.getState().reportQuestionChange(q.id, 'x', [], CEO)).toBe(false)
  })
})

describe('Pano sırası ve Tab triyajı: yeni türler', () => {
  const wrap = () => render(<MemoryRouter initialEntries={['/']}><WaitingPage /></MemoryRouter>)
  const rows = () => within(screen.getByRole('list', { name: 'Sıradaki kararlar' })).getAllByRole('listitem')
  const rowOf = (id: string) => rows().find((r) => r.getAttribute('data-qid') === id)!

  it('Tab öneri sırasını tipli cevap olarak gönderir; öneri yoksa not düşer ve cevap gitmez', async () => {
    resetTabConfirm()
    const r = add({ kind: 'ranking', options: opts(['A', 'B', 'C']), recommendedValue: { kind: 'ranking', optionIds: ['o2', 'o0', 'o1'] }, createdAt: '2020-01-01T00:00:00.000Z' })
    const t = add({ kind: 'text', createdAt: '2020-01-02T00:00:00.000Z' })
    wrap()
    expect(rowOf(r.id).textContent).toContain('Sıralama')
    rowOf(r.id).focus()
    fireEvent.keyDown(rowOf(r.id), { key: 'Tab' })
    await waitFor(() => expect(get(r.id).answer?.value).toEqual({ kind: 'ranking', optionIds: ['o2', 'o0', 'o1'] }))
    fireEvent.keyDown(rowOf(t.id), { key: 'Tab' })
    expect(await screen.findByText(`${t.key} için öneri yok.`)).toBeTruthy()
    expect(get(t.id).answer).toBeNull()
  })

  it('"Öneriyi seç" düğmesi yalnız önerisi olan türlerde görünür', () => {
    const y = add({ kind: 'yesno', recommendedValue: { kind: 'yesno', value: false }, createdAt: '2020-01-01T00:00:00.000Z' })
    const t = add({ kind: 'text', createdAt: '2020-01-02T00:00:00.000Z' })
    wrap()
    expect(within(rowOf(y.id)).getByRole('button', { name: `${y.key} için öneriyi seç` })).toBeTruthy()
    expect(within(rowOf(t.id)).queryByRole('button', { name: `${t.key} için öneriyi seç` })).toBeNull()
  })
})
