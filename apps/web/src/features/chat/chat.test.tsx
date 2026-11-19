import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { ArchitecturePage } from './ArchitecturePage'
import { ChatPage } from './ChatPage'
import { cancelAgentReplies } from '../../mocks/store'
import { effectiveGraph } from './diagrams'

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  cancelAgentReplies()
  useStore.getState().resetMock()
  useStore.getState().setScope(['sr'])
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

const click = (el: Element) => fireEvent.click(el)
const typeIn = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
const key = (el: Element, k: string, init: object = {}) => fireEvent.keyDown(el, { key: k, ...init })

const at = (page: React.ReactNode, path: string, route: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={page} />
      </Routes>
    </MemoryRouter>,
  )

describe('ChatPage', () => {
  it('mesaj gönderir ve 1-2 sn sonra ajan cevabı gelir', async () => {
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    const before = useStore.getState().chat.length
    typeIn(screen.getByLabelText('Mesaj'), 'Yedekleme durumu nedir?')
    key(screen.getByLabelText('Mesaj'), 'Enter')
    expect(useStore.getState().chat.length).toBe(before + 1)
    expect(screen.getByText('Yedekleme durumu nedir?')).toBeTruthy()
    expect(await screen.findByText(/Ajan yazıyor/)).toBeTruthy()
    await waitFor(() => expect(useStore.getState().chat.length).toBe(before + 2), { timeout: 3000 })
    expect(useStore.getState().chat.at(-1)?.author).not.toBe('ceo')
    expect(screen.queryByText(/Ajan yazıyor/)).toBeNull()
  })

  it('Shift+Enter satır ekler, göndermez', async () => {
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    const before = useStore.getState().chat.length
    typeIn(screen.getByLabelText('Mesaj'), 'a')
    key(screen.getByLabelText('Mesaj'), 'Enter', { shiftKey: true })
    typeIn(screen.getByLabelText('Mesaj'), 'a\nb')
    expect(useStore.getState().chat.length).toBe(before)
    expect((screen.getByLabelText('Mesaj') as HTMLTextAreaElement).value).toBe('a\nb')
  })

  it('sohbetteki soru kartından cevaplar', async () => {
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    const card = screen.getByRole('region', { name: 'Soru S-14' })
    click(within(card).getByLabelText(/Socket proxy/))
    typeIn(within(card).getByLabelText('S-14 yorumu'), 'Proxy olsun')
    click(within(card).getByRole('button', { name: 'Cevapla' }))
    const q = useStore.getState().questions.find((x) => x.id === 's-14')!
    expect(q.status).toBe('answered')
    expect(q.answer?.optionId).toBe('a')
    expect(q.answer?.comment).toBe('Proxy olsun')
    expect(within(screen.getByRole('region', { name: 'Soru S-14' })).getByText('Cevaplandı')).toBeTruthy()
  })

  it('@ ile ajan önerir', async () => {
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    typeIn(screen.getByLabelText('Mesaj'), '@appsec')
    key(screen.getByLabelText('Mesaj'), 'Enter')
    expect((screen.getByLabelText('Mesaj') as HTMLTextAreaElement).value).toBe('@appsec ')
  })

  it('mesajı işe dönüştürür: Issue oluşur, rozet /isler/:id adresine gider', async () => {
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    click(screen.getAllByRole('button', { name: 'Mesaj eylemleri' })[0])
    click(await screen.findByRole('menuitem', { name: /İşe dönüştür/ }))
    expect(Object.keys(useStore.getState().messageLinks)).toHaveLength(1)
    const link = Object.values(useStore.getState().messageLinks)[0]
    expect(link.kind).toBe('gorev')
    const issue = useStore.getState().issues.find((t) => t.id === link.recordId)
    expect(issue).toBeTruthy()
    expect(issue!.projectId).toBe('sr')
    expect(issue!.key).toMatch(/^SRI-\d+$/)
    const badge = (await screen.findAllByText(/oluşturuldu/))[0].closest('a')!
    expect(badge.getAttribute('href')).toBe(`/isler/${issue!.id}`)
  })

  it('kapsam tek projeyse o kanal açık gelir, kanal listesi kapsamla süzülür', () => {
    useStore.getState().setScope(['ia'])
    at(<ChatPage />, '/sohbet', '/sohbet')
    const nav = screen.getByRole('navigation', { name: 'Kanallar' })
    const names = within(nav).getAllByRole('button').map((b) => b.querySelector('.chat-ch-name')!.textContent)
    const ia = useStore.getState().projects.find((p) => p.id === 'ia')!.title
    expect(names).toEqual([ia, 'Genel'])
    expect(within(nav).getByRole('button', { name: new RegExp(ia) }).getAttribute('aria-current')).toBe('true')
  })

  it('çoklu kapsamda kanallar proje rozetiyle listelenir', () => {
    useStore.getState().setScope(['sr', 'ia'])
    at(<ChatPage />, '/sohbet', '/sohbet')
    const nav = screen.getByRole('navigation', { name: 'Kanallar' })
    expect(within(nav).getAllByRole('button')).toHaveLength(3)
    expect(nav.querySelectorAll('.pbadge, [class*="project-badge"], [class*="pbadge"]').length).toBeGreaterThanOrEqual(2)
  })

  it('arama sonuçları tarihe göre en yeni / en eski sıralanır', async () => {
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    typeIn(screen.getByLabelText('Mesajlarda ara'), 'e')
    const res = screen.getByRole('region', { name: 'Arama sonuçları' })
    const times = () => within(res).getAllByRole('button').map((b) => b.querySelector('time')!.getAttribute('datetime')!)
    const desc = times()
    expect(desc.length).toBeGreaterThan(2)
    expect([...desc].sort().reverse()).toEqual(desc)
    click(screen.getByRole('radio', { name: 'En eski' }))
    const asc = times()
    expect([...asc].sort()).toEqual(asc)
  })
})

describe('ArchitecturePage', () => {
  it('kapsam dışı projenin diyagramı listelenmez, düğüm durumu bağlı işe gider', async () => {
    at(<ArchitecturePage />, '/mimari?d=sr-giris', '/mimari')
    const nav = screen.getByRole('navigation', { name: 'Diyagramlar' })
    expect(within(nav).queryByText('Kota aşımı')).toBeNull()
    expect(within(nav).getByText('Giriş akışı')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('a.an-issue[title="Bağlı iş: SRI-51"]')).toBeTruthy())
    const link = document.querySelector('a.an-issue[title="Bağlı iş: SRI-51"]')!
    expect(link.getAttribute('href')).toBe('/isler/sri-51')
  })

  it('anlatım modu adım adım ilerler', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-giris', '/mimari')
    click(screen.getByRole('button', { name: /Anlatım modu/ }))
    expect(screen.getByText(/Adım 1 \/ 5/)).toBeTruthy()
    expect(screen.getByText(/e-posta ve kodunu/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Önceki/ }) as HTMLButtonElement).disabled).toBe(true)
    click(screen.getByRole('button', { name: /Sonraki/ }))
    expect(screen.getByText(/Adım 2 \/ 5/)).toBeTruthy()
    expect(screen.getByText(/Form sunucuya gider/)).toBeTruthy()
  })

  it('iğnelenmiş soruyu popover içinden cevaplar', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-dagitim', '/mimari')
    click(screen.getByLabelText(/Soru S-14: cevap bekliyor/))
    const dlg = screen.getByRole('dialog', { name: 'Soru S-14' })
    click(within(dlg).getByLabelText(/Rootless/))
    click(within(dlg).getByRole('button', { name: 'Cevapla' }))
    expect(useStore.getState().questions.find((x) => x.id === 's-14')?.answer?.optionId).toBe('b')
  })

  it('mermaid sekmesi kodu gösterir, canvas\'ta aç görsele döner', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-giris', '/mimari')
    click(screen.getByRole('tab', { name: 'Mermaid kodu' }))
    expect((screen.getByLabelText('Mermaid kodu', { selector: 'textarea' }) as HTMLTextAreaElement).value).toContain('flowchart LR')
    click(screen.getByRole('button', { name: /Canvas'a uygula/ }))
    expect(screen.getByRole('tab', { name: 'Görsel', selected: true })).toBeTruthy()
    expect(useStore.getState().diagrams.find((d) => d.id === 'sr-giris')?.version).toBe(1)
  })

  it('öneriyi kabul edince graf değişir; düğüm notu istek olarak işaretlenir', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-giris', '/mimari')
    click(screen.getByRole('button', { name: 'Kabul' }))
    expect(screen.getByText('Kabul edildi')).toBeTruthy()
    expect(screen.getByText('Kod yeniden gönder')).toBeTruthy()
    fireEvent.keyDown(screen.getByText('Hata iletisi').closest('.react-flow__node')!, { key: 'Enter' })
    await waitFor(() => expect(screen.getByLabelText('Düğüm notu')).toBeTruthy())
    typeIn(screen.getByLabelText('Düğüm notu'), 'Burada log eksik')
    click(screen.getByRole('button', { name: 'Değişiklik isteği gönder' }))
    expect(screen.getByText('Değişiklik isteği gönderildi.')).toBeTruthy()
    const req = useStore.getState().diagramRequests.at(-1)!
    expect(req).toMatchObject({ diagramId: 'sr-giris', nodeId: 'hata', text: 'Burada log eksik', status: 'open' })
    expect(useStore.getState().audit.at(-1)).toMatchObject({ action: 'createDiagramRequest', result: 'başarılı' })
    await act(async () => {})
  })

  it('kod sekmesindeki metin gerçek grafa çevrilir; desteklenmeyen sözdiziminde anlaşılır hata gösterir', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-yedek', '/mimari')
    click(screen.getByRole('tab', { name: 'Mermaid kodu' }))
    const box = screen.getByLabelText('Mermaid kodu', { selector: 'textarea' })
    typeIn(box, 'flowchart LR\n  a[Başla] --> b[Bitir]\n  subgraph x\n  end')
    click(screen.getByRole('button', { name: /Canvas'a uygula/ }))
    expect(screen.getByText(/Satır 4|Satır 3/)).toBeTruthy()
    expect(screen.getAllByText(/subgraph/).length).toBeGreaterThan(0)
    expect(useStore.getState().diagrams.find((d) => d.id === 'sr-yedek')!.nodes.map((n) => n.id)).toEqual(['veri', 'betik', 'hedef'])
    typeIn(box, 'flowchart LR\n  a[Başla] --> b[Bitir]')
    click(screen.getByRole('button', { name: /Canvas'a uygula/ }))
    const d = useStore.getState().diagrams.find((x) => x.id === 'sr-yedek')!
    expect(d.nodes.map((n) => n.label)).toEqual(['Başla', 'Bitir'])
    expect(d.version).toBe(2)
    expect(screen.getByRole('tab', { name: 'Görsel', selected: true })).toBeTruthy()
  })

  it('düğüme soru iğneler: gerçek Question açılır, pin ona bağlanır', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-giris', '/mimari')
    fireEvent.keyDown(screen.getByText('Hata iletisi').closest('.react-flow__node')!, { key: 'Enter' })
    await waitFor(() => expect(screen.getByLabelText('İğneli soru başlığı')).toBeTruthy())
    typeIn(screen.getByLabelText('İğneli soru başlığı'), 'Hata iletisi kaç dilde?')
    click(screen.getByRole('button', { name: 'Soru aç ve iğnele' }))
    const pin = useStore.getState().diagramPins.find((p) => p.diagramId === 'sr-giris')!
    expect(pin.nodeId).toBe('hata')
    expect(useStore.getState().questions.find((q) => q.id === pin.questionId)).toMatchObject({ title: 'Hata iletisi kaç dilde?', status: 'open', projectId: 'sr' })
    await act(async () => {})
  })

  it('effectiveGraph: bekleyen öneri eklenen/silineni işaretler, ret orijinali verir', () => {
    const s = useStore.getState()
    const d = s.diagrams.find((x) => x.id === 'sr-dagitim')!
    const prop = s.diagramProposals.find((x) => x.diagramId === 'sr-dagitim')!
    expect(effectiveGraph(d, prop, true).edges.find((e) => e.id === 'ajan-sock')?.mark).toBe('removed')
    expect(effectiveGraph(d, prop, false).edges.find((e) => e.id === 'ajan-sock')?.mark).toBeUndefined()
    expect(effectiveGraph(d, { ...prop, status: 'rejected' }, true).edges.find((e) => e.id === 'ajan-sock')?.mark).toBeUndefined()
    useStore.getState().acceptProposal(prop.id)
    const after = useStore.getState().diagrams.find((x) => x.id === 'sr-dagitim')!
    expect(after.edges.some((e) => e.id === 'ajan-sock')).toBe(false)
  })
})

/** matchMedia taklidi: verilen görünüm genişliğine göre (max-width:N) eşleşir. */
function viewport(width: number) {
  window.matchMedia = ((q: string) => {
    const max = Number(/max-width:(\d+)px/.exec(q)?.[1] ?? Infinity)
    return { matches: width <= max, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }
  }) as unknown as typeof window.matchMedia
}

describe('ChatPage yerleşimi', () => {
  afterEach(() => {
    delete (window as { matchMedia?: unknown }).matchMedia
  })

  it('geniş görünümde kanallar ve bağlam sütunu açık, düğmelerle kapanır', () => {
    viewport(1600)
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    expect(screen.getByRole('navigation', { name: 'Kanallar' })).toBeTruthy()
    expect(screen.getByLabelText('Bağlam paneli')).toBeTruthy()
    expect(document.querySelector('.chat-pane.cdrawer')).toBeNull()
    click(screen.getByRole('button', { name: 'Bağlam' }))
    expect(screen.queryByLabelText('Bağlam paneli')).toBeNull()
    click(screen.getByRole('button', { name: 'Kanallar' }))
    expect(screen.queryByRole('navigation', { name: 'Kanallar' })).toBeNull()
    expect(screen.getByLabelText('Mesaj')).toBeTruthy()
  })

  it('1200 px altında bağlam çekmeceye döner; Esc ve kapat düğmesiyle kapanır', () => {
    viewport(1024)
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    expect(screen.queryByLabelText('Bağlam paneli')).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Kanallar' })).toBeTruthy()
    click(screen.getByRole('button', { name: 'Bağlam' }))
    expect(screen.getByLabelText('Bağlam paneli')).toBeTruthy()
    expect(document.querySelector('.chat-pane-ctx.cdrawer')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByLabelText('Bağlam paneli')).toBeNull()
    click(screen.getByRole('button', { name: 'Bağlam' }))
    click(screen.getByRole('button', { name: 'Bağlamı kapat' }))
    expect(screen.queryByLabelText('Bağlam paneli')).toBeNull()
  })

  it('860 px altında kanallar çekmece olur ve kanal seçince kapanır', () => {
    viewport(375)
    at(<ChatPage />, '/sohbet?p=sr', '/sohbet')
    expect(screen.queryByRole('navigation', { name: 'Kanallar' })).toBeNull()
    click(screen.getByRole('button', { name: 'Kanallar' }))
    const nav = screen.getByRole('navigation', { name: 'Kanallar' })
    expect(document.querySelector('.chat-pane-ch.cdrawer')).toBeTruthy()
    click(within(nav).getByRole('button', { name: /Genel/ }))
    expect(screen.queryByRole('navigation', { name: 'Kanallar' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Genel kanalı' })).toBeTruthy()
  })
})
