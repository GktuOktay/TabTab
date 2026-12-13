import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Question, QuestionKind } from '@tabtab/domain'
import { useStore } from '../../mocks/store'
import { usePreferences } from '../../app/preferences'
import { useFlagStore } from '../../ui/flags'
import { QuestionDetailPage } from './QuestionDetailPage'
import { QuestionRoundPage } from './QuestionRoundPage'

// spec-0019 CB-2, CB-3, CB-5, CB-6: soru metninden okunan şıklar ve her türde "Kendi cevabım". Tüm metinler uydurmadır.

const TABLE = ['Hangi renk teması açılışta kullanılsın?', '', '| Seçenek | Ne olur | Bedeli |', '|---|---|---|', '| **A (önerilen)** Açık tema | Gözü yormaz | |', '| B Koyu tema | | Gece rahat |', '| C Emin değil misiniz? | | |'].join('\n')

let n = 300
function add(over: Partial<Question> = {}): Question {
  const base = useStore.getState().questions.find((x) => x.id === 's-14')!
  const id = `b-${++n}`
  const q: Question = { ...base, id, key: `S-${n}`, title: `Gövde şıklı ${n}`, status: 'open', answer: null, comments: [], options: [], recommendedOptionId: null, recommendation: null, roundId: null, decisionId: null, draft: null, changeReports: undefined, recommendedValue: null, typeSpec: undefined, kind: 'single', body: TABLE, ...over }
  act(() => useStore.setState((s) => ({ questions: [...s.questions, q] })))
  return q
}
const get = (id: string) => useStore.getState().questions.find((x) => x.id === id)!
function open(id: string, path = `/sorular/${id}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/sorular/:id" element={<QuestionDetailPage />} />
        <Route path="/sorular/tur/:roundId" element={<QuestionRoundPage />} />
      </Routes>
    </MemoryRouter>,
  )
}
const own = () => screen.getByLabelText(/Kendi cevabım/) as HTMLTextAreaElement
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Cevapla' }))
const radios = () => screen.getAllByRole('radio') as HTMLInputElement[]

beforeEach(() => {
  act(() => useStore.getState().resetMock())
  useFlagStore.setState({ flags: [], ringTick: 0 })
  localStorage.clear()
  act(() => usePreferences.getState().setTab({ enabled: true, skipConfirm: true, tourSeen: true }))
})

describe('gövde şıkları (CB-2)', () => {
  it('şıklar radyo olarak çıkar, önerilen rozetli, hiçbiri ön seçili değil; boş artı/eksi çıplak işaret yazmaz', () => {
    const q = add()
    open(q.id)
    const group = screen.getByRole('group', { name: 'Seçenekler' })
    expect(within(group).getByRole('radio', { name: /A · Açık tema/ })).toBeTruthy()
    expect(within(group).getByText('Önerilen')).toBeTruthy()
    expect(radios().every((r) => !r.checked)).toBe(true)
    expect(screen.getByText('Şıklar soru metninden okundu.')).toBeTruthy()
    expect(screen.getByText('+ Gözü yormaz')).toBeTruthy()
    expect(screen.queryByText(/^[+−]\s*$/)).toBeNull()
  })

  it('seçilen şık etiketi custom olarak gider (optionId null)', async () => {
    const q = add()
    open(q.id)
    fireEvent.click(screen.getByRole('radio', { name: /B · Koyu tema/ }))
    send()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer).toMatchObject({ optionId: null, custom: 'B · Koyu tema', comment: '' })
  })

  it('"?" içeren etiketli şık netleştirme isteğine çevrilmez', async () => {
    const q = add()
    open(q.id)
    fireEvent.click(screen.getByRole('radio', { name: /C · Emin değil misiniz\?/ }))
    expect(screen.queryByRole('button', { name: 'Netleştirme iste' })).toBeNull()
    send()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer?.custom).toBe('C · Emin değil misiniz?')
  })

  it('yapısal şık varsa o kazanır ve ön seçim sürer; yazılan metin yorum olduğunu yardım metninden gösterir', async () => {
    const q = add({ options: [{ id: 'x1', label: 'Yapısal bir', pros: 'p', cons: 'c' }, { id: 'x2', label: 'Yapısal iki', pros: 'p', cons: 'c' }], recommendedOptionId: 'x1' })
    open(q.id)
    expect(screen.queryByText('Şıklar soru metninden okundu.')).toBeNull()
    expect(screen.queryByRole('radio', { name: /Açık tema/ })).toBeNull()
    expect((screen.getByRole('radio', { name: /Yapısal bir/ }) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByText('Seçtiğiniz cevapla birlikte yorum olarak gider.')).toBeTruthy()
    fireEvent.change(own(), { target: { value: 'not düştüm' } })
    send()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer).toMatchObject({ optionId: 'x1', comment: 'not düştüm' })
  })
})

describe('Kendi cevabım (CB-3)', () => {
  it('şıksız metin tek başına cevaptır (custom); yardım metni buna göre; bant metni bir kez yazar', async () => {
    const q = add()
    open(q.id)
    expect(screen.getByText('Yazdığınız metin cevabınız olarak gider.')).toBeTruthy()
    fireEvent.change(own(), { target: { value: 'Sistem temasını izlesin' } })
    send()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer).toMatchObject({ optionId: null, custom: 'Sistem temasını izlesin' })
    await screen.findByText(/Cevap verildi, panel kilitli/)
    const band = screen.getAllByRole('status').find((e) => e.textContent?.includes('Cevaplandı'))!
    expect(band.textContent!.split('Sistem temasını izlesin').length - 1).toBe(1)
    expect(band.textContent).not.toMatch(/Hiçbiri/)
  })

  it('şıkla birlikte yazılan metin yorum olur; yardım metni değişir; şık seçilince yazılan metin kaybolmaz', async () => {
    const q = add()
    open(q.id)
    fireEvent.change(own(), { target: { value: 'önce yazdım' } })
    fireEvent.click(screen.getByRole('radio', { name: /A · Açık tema/ }))
    expect(own().value).toBe('önce yazdım')
    expect(screen.getByText('Seçtiğiniz cevapla birlikte yorum olarak gider.')).toBeTruthy()
    send()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer).toMatchObject({ optionId: null, custom: 'A · Açık tema', comment: 'önce yazdım' })
  })

  it('"Hiçbiri, şöyle olsun" seçimden vazgeçer: metin cevabın kendisi, şık gitmez; boş metin reddedilir', async () => {
    const q = add()
    open(q.id)
    fireEvent.click(screen.getByRole('radio', { name: /A · Açık tema/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'Hiçbiri, şöyle olsun' }))
    expect(screen.getByText('Yazdığınız metin cevabınız olarak gider.')).toBeTruthy()
    send()
    expect(screen.getByRole('alert').textContent).toBe('Nasıl olmasını istediğinizi yazın.')
    expect(get(q.id).status).toBe('open')
    fireEvent.change(own(), { target: { value: 'Kendi temam olsun' } })
    send()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer).toMatchObject({ optionId: null, custom: 'Kendi temam olsun', comment: '' })
  })

  it('hiçbir şey yokken gönderim tek iletiyle reddedilir; alan 5000 karakterle sınırlı', () => {
    const q = add()
    open(q.id)
    send()
    expect(screen.getByRole('alert').textContent).toBe('Bir şık seçin, kendi cevabınızı yazın ya da netleştirme isteyin.')
    expect(own().maxLength).toBe(5000)
    expect(get(q.id).status).toBe('open')
  })

  it('tipli soruda değer yokken metin custom olarak gider; değer girilince "Seçimi kaldır" çıkar ve metin korunur', async () => {
    const q = add({ kind: 'yesno' as QuestionKind, body: 'Devam edelim mi?' })
    open(q.id)
    expect(screen.queryByRole('button', { name: 'Seçimi kaldır' })).toBeNull()
    send()
    expect(screen.getByRole('alert').textContent).toBe('Bir cevap girin ya da "Kendi cevabım" alanına yazın.')
    fireEvent.change(own(), { target: { value: 'Önce bir deneme yapalım' } })
    fireEvent.click(screen.getByRole('radio', { name: /Evet/ }))
    expect(screen.getByText('Seçtiğiniz cevapla birlikte yorum olarak gider.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Seçimi kaldır' }))
    expect((screen.getByRole('radio', { name: /Evet/ }) as HTMLInputElement).checked).toBe(false)
    expect(own().value).toBe('Önce bir deneme yapalım')
    expect(screen.getByText('Yazdığınız metin cevabınız olarak gider.')).toBeTruthy()
    send()
    await waitFor(() => expect(get(q.id).status).toBe('answered'))
    expect(get(q.id).answer).toMatchObject({ optionId: null, custom: 'Önce bir deneme yapalım' })
    expect(get(q.id).answer?.value).toBeUndefined()
  })
})

describe('soru turu ve erişilebilirlik (CB-2, CB-6)', () => {
  const round = (id: string) => open(id, '/sorular/tur/tur-gv')

  it('taslak gövde şıkkını ve metni korur; geri dönünce etiketle eşleşen şık seçilir; hazır olanlar gönderilir', async () => {
    const a = add({ roundId: 'tur-gv' })
    const b = add({ roundId: 'tur-gv', body: 'Kısa soru, yalnız metin.' })
    const first = round(a.id)
    const sec = (q: Question) => screen.getByRole('region', { name: new RegExp(q.key) })
    fireEvent.click(within(sec(a)).getByRole('radio', { name: /B · Koyu tema/ }))
    fireEvent.change(within(sec(a)).getByLabelText(/Kendi cevabım/), { target: { value: 'gece için' } })
    fireEvent.click(screen.getByRole('button', { name: 'Taslağı kaydet' }))
    await waitFor(() => expect(get(a.id).draft?.value).toEqual({ kind: 'single', optionId: 'none', custom: 'B · Koyu tema' }))
    expect(get(a.id).draft?.comment).toBe('gece için')
    first.unmount()
    round(a.id)
    expect((within(sec(a)).getByRole('radio', { name: /B · Koyu tema/ }) as HTMLInputElement).checked).toBe(true)
    expect((within(sec(a)).getByLabelText(/Kendi cevabım/) as HTMLTextAreaElement).value).toBe('gece için')
    fireEvent.change(within(sec(b)).getByLabelText(/Kendi cevabım/), { target: { value: 'Evet, olsun' } })
    expect(screen.getByText('2 gönderime hazır')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Hazır olanları gönder/ }))
    await waitFor(() => expect(get(b.id).status).toBe('answered'))
    expect(get(a.id).answer).toMatchObject({ optionId: null, custom: 'B · Koyu tema', comment: 'gece için' })
    expect(get(b.id).answer).toMatchObject({ optionId: null, custom: 'Evet, olsun' })
  })

  it('arşivli projede alan ve şıklar devre dışıdır', () => {
    const q = add()
    act(() => useStore.getState().updateProject(q.projectId, { status: 'archived' }))
    open(q.id)
    expect(own().matches(':disabled')).toBe(true)
    expect(radios().every((r) => r.matches(':disabled'))).toBe(true)
  })
})
