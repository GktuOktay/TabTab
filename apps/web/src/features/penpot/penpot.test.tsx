import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PenpotLinks, PenpotMessageCards } from './PenpotLinks'
import type { PenpotApi, PenpotLinkT } from './penpotApi'

const ULID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const FILE = '11111111-1111-4111-8111-111111111111'
const URL_OK = `http://127.0.0.1:8702/#/workspace?file-id=${FILE}`

const link = (over: Partial<PenpotLinkT> = {}): PenpotLinkT => ({
  id: ULID,
  recordType: 'issue',
  recordId: ULID,
  anchor: null,
  projectId: ULID,
  url: URL_OK,
  fileId: FILE,
  pageId: null,
  boardId: null,
  createdBy: 'ceo',
  createdAt: '2026-11-18T10:00:00.000Z',
  meta: { status: 'ok', fileName: 'Müşteri akışı', pageName: 'Sayfa 1', boardName: 'Giriş ekranı', hasThumbnail: true, fetchedAt: '2026-11-18T10:00:00.000Z', stale: false },
  thumbnailUrl: `/api/v1/penpot/links/${ULID}/thumbnail`,
  ...over,
})
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })
const fake = (over: Partial<PenpotApi> = {}): PenpotApi => ({
  config: () => ok({ configured: true, baseUrl: 'http://127.0.0.1:8702', tokenConfigured: false }),
  list: () => ok([link()]),
  add: () => ok(link()),
  remove: () => ok(null),
  ...over,
})

describe('PenpotLinks (WP-9)', () => {
  it('bağlantı bir kart olarak çizilir: ad, dosya, aynı origin küçük resim, "Tasarımda göster" yeni sekmede güvenli', async () => {
    render(<PenpotLinks recordType="issue" recordId={ULID} api={fake()} />)
    const card = await screen.findByRole('listitem', { name: 'Penpot: Giriş ekranı' })
    expect(within(card).getByText('Müşteri akışı · Sayfa 1')).toBeTruthy()
    expect(within(card).getByRole('img', { name: 'Giriş ekranı önizlemesi' }).getAttribute('src')).toBe(`/api/v1/penpot/links/${ULID}/thumbnail`)
    const a = within(card).getByRole('link', { name: /Tasarımda göster/ })
    expect(a.getAttribute('href')).toBe(URL_OK)
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('yapıştırılan adres sunucuya gider; sunucu reddederse (422) anlaşılır hata gösterilir', async () => {
    const add = vi.fn().mockResolvedValueOnce({ ok: false, code: 'validation_failed', reason: 'x', status: 422 }).mockResolvedValueOnce({ ok: true, data: link() })
    render(<PenpotLinks recordType="issue" recordId={ULID} api={fake({ list: () => ok([]), add })} />)
    const input = await screen.findByLabelText('Penpot adresi')
    fireEvent.change(input, { target: { value: 'http://evil.example/#/workspace?file-id=x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Bağla' }))
    expect((await screen.findByRole('alert')).textContent).toContain('kurulumdaki Penpot')
    expect(add).toHaveBeenCalledWith({ recordType: 'issue', recordId: ULID, url: 'http://evil.example/#/workspace?file-id=x' })
    fireEvent.change(input, { target: { value: URL_OK } })
    fireEvent.click(screen.getByRole('button', { name: 'Bağla' }))
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('önizleme alınamadıysa uyarı, küçük resim yoksa yer tutucu; müşteri görünümünde hiçbir şey çizilmez', async () => {
    const un = link({ meta: { status: 'unavailable', fileName: null, pageName: null, boardName: null, hasThumbnail: false, fetchedAt: null, stale: false }, thumbnailUrl: null })
    const { container, rerender } = render(<PenpotLinks recordType="issue" recordId={ULID} api={fake({ list: () => ok([un]) })} />)
    expect(await screen.findByText(/Önizleme alınamadı/)).toBeTruthy()
    expect(screen.getByRole('listitem', { name: 'Penpot: Penpot dosyası' })).toBeTruthy()
    rerender(<PenpotLinks recordType="issue" recordId={ULID} hidden api={fake()} />)
    expect(container.textContent).toBe('')
  })

  it('soru seçeneğine bağlanır: seçenek çıpası gönderilir ve kartta seçenek adı görünür ("tasarımda göster")', async () => {
    const add = vi.fn().mockResolvedValue({ ok: true, data: link() })
    const opt = 'opt1'
    render(<PenpotLinks recordType="question" recordId={ULID} options={[{ id: opt, label: 'Mavi tema' }]} api={fake({ list: () => ok([link({ recordType: 'question', anchor: `option:${opt}` })]), add })} />)
    expect(await screen.findByText('Seçenek: Mavi tema')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Seçenek (isteğe bağlı)'), { target: { value: opt } })
    fireEvent.change(screen.getByLabelText('Penpot adresi'), { target: { value: URL_OK } })
    fireEvent.click(screen.getByRole('button', { name: 'Bağla' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith({ recordType: 'question', recordId: ULID, url: URL_OK, anchor: `option:${opt}` }))
  })

  it('diyagram düğümü: yalnız o düğümün çıpasındaki bağlantılar görünür', async () => {
    const list = () => ok([link({ id: '01J9Z3K8M6Q4W2T7V5X1B0C8D1', recordType: 'diagram', anchor: 'node:n1' }), link({ id: '01J9Z3K8M6Q4W2T7V5X1B0C8D2', recordType: 'diagram', anchor: 'node:n2', meta: { ...link().meta, boardName: 'Başka' } })])
    render(<PenpotLinks recordType="diagram" recordId={ULID} anchor="node:n2" api={fake({ list })} />)
    expect(await screen.findByRole('listitem', { name: 'Penpot: Başka' })).toBeTruthy()
    expect(screen.queryByRole('listitem', { name: 'Penpot: Giriş ekranı' })).toBeNull()
  })

  it('sohbet mesajında Penpot adresi varsa bağlantı eklenir ve kart görünür; adres yoksa istek atılmaz', async () => {
    let stored: PenpotLinkT[] = []
    const add = vi.fn().mockImplementation(() => {
      stored = [link({ recordType: 'chat_message' })]
      return ok(stored[0])
    })
    const list = vi.fn().mockImplementation(() => ok(stored))
    render(<PenpotMessageCards messageId={ULID} text={`Bakar mısın ${URL_OK} güzel mi?`} api={fake({ list, add })} />)
    expect(await screen.findByRole('listitem', { name: 'Penpot: Giriş ekranı' })).toBeTruthy()
    expect(add).toHaveBeenCalledWith({ recordType: 'chat_message', recordId: ULID, url: URL_OK })
    const idle = vi.fn()
    render(<PenpotMessageCards messageId={ULID} text="sıradan mesaj" api={fake({ list: idle })} />)
    expect(idle).not.toHaveBeenCalled()
  })
})
