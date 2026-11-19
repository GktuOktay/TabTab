import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, P1, page, problemResponse, project, uid } from '../../test/fixtures'
import { layoutBoxes } from './dockStore'

// Kayıt sohbeti kutuları (http modu): başlatıcı + rozet + liste, kutu açma, yazma, Esc ile küçültme, 3+ kutu → çip, kalıcılık, dar ekran sayfası.
vi.mock('../../repo/webauthn', () => ({ webauthnGet: vi.fn(), webauthnCreate: vi.fn(), webauthnError: (e: unknown) => ({ ok: false, code: 'webauthn_cancelled', reason: String(e), status: 0 }) }))

const B = 'http://tabtab.test/api/v1'
const KEY = 'tabtab.chatdock.v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())

type Msg = { id: string; seq: number; channelId: string; author: string; text: string; mentions: string[]; links: unknown[]; createdAt: string; attachments: unknown[]; previews: unknown[]; derived: unknown[] }
const CH = [0, 1, 2, 3].map((i) => uid(100 + i))
let sent: Array<{ ch: string; body: { text: string } }> = []
let created: unknown[] = []
let msgs: Record<string, Msg[]> = {}
let unread: Record<string, number> = {}

const channel = (i: number) => ({
  id: CH[i]!,
  kind: 'record',
  projectId: P1,
  agentId: null,
  name: `SR-${i + 1} · İş ${i + 1}`,
  record: { type: 'issue', id: uid(10 + i), key: `SR-${i + 1}`, title: `İş ${i + 1}`, status: 'doing' },
  unread: unread[CH[i]!] ?? 0,
  lastMessageAt: AT,
  lastSeq: msgs[CH[i]!]?.length ?? 0,
})

beforeEach(() => {
  sent = []
  created = []
  unread = { [CH[0]!]: 2, [CH[1]!]: 1 }
  msgs = Object.fromEntries(
    CH.map((id, i) => [id, [{ id: uid(200 + i), seq: 1, channelId: id, author: 'alpha', text: `Selam **CEO**, SR-${i + 1} hazır`, mentions: [], links: [], createdAt: AT, attachments: [], previews: [], derived: [] }]]),
  )
  localStorage.clear()
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/questions`, () => HttpResponse.json(page([]))),
    http.get(`${B}/specs`, () => HttpResponse.json(page([]))),
    http.get(`${B}/approvals`, () => HttpResponse.json(page([]))),
    http.get(`${B}/chat/channels`, () => HttpResponse.json({ items: CH.map((_, i) => channel(i)), totalUnread: 3 })),
    http.get(/\/chat\/channels\/[^/]+\/messages$/, ({ request }) => {
      const id = new URL(request.url).pathname.split('/').at(-2)!
      return HttpResponse.json({ items: msgs[id] ?? [], nextBefore: null, lastSeq: msgs[id]?.length ?? 0 })
    }),
    http.post(/\/chat\/channels\/[^/]+:read$/, ({ request }) => {
      const id = new URL(request.url).pathname.split('/').at(-1)!.replace(':read', '')
      unread[id] = 0
      return HttpResponse.json({ cursor: 1, unread: 0 })
    }),
    http.post(/\/chat\/channels\/[^/]+\/messages$/, async ({ request }) => {
      const id = new URL(request.url).pathname.split('/').at(-2)!
      const body = (await request.json()) as { text: string }
      sent.push({ ch: id, body })
      const m: Msg = { id: uid(300), seq: 2, channelId: id, author: 'ceo', text: body.text, mentions: [], links: [], createdAt: AT, attachments: [], previews: [], derived: [] }
      msgs[id] = [...(msgs[id] ?? []), m]
      return HttpResponse.json(m, { status: 201 })
    }),
    http.post(`${B}/chat/record-channels`, async ({ request }) => {
      created.push(await request.json())
      return HttpResponse.json(channel(0))
    }),
  )
})
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
  localStorage.clear()
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true, writable: true })
})

async function mount(path = '/') {
  const { AppTree } = await import('../../app/App')
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppTree />
    </MemoryRouter>,
  )
}
const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })

describe('layoutBoxes', () => {
  it('en yeni `max` açık kutu görünür, geri kalanlar ve küçültülmüşler çip olur', () => {
    const b = [
      { id: 'a', min: false },
      { id: 'b', min: false },
      { id: 'c', min: true },
      { id: 'd', min: false },
      { id: 'e', min: false },
    ]
    const r = layoutBoxes(b, 3)
    expect(r.shown.map((x) => x.id)).toEqual(['b', 'd', 'e'])
    expect(r.chips.map((x) => x.id)).toEqual(['a', 'c'])
    expect(layoutBoxes(b, 1).shown.map((x) => x.id)).toEqual(['e'])
  })
})

describe('Sohbet kutuları', () => {
  it('başlatıcı okunmamış rozetini gösterir; liste kayıt anahtarlarını sıralar; kutu açılır, yazılır, Esc küçültür', async () => {
    setWidth(1440)
    await mount()
    const launcher = await screen.findByRole('button', { name: /Kayıt sohbetleri, 3 okunmamış/ })
    fireEvent.click(launcher)
    const list = await screen.findByRole('dialog', { name: 'Kayıt sohbetleri listesi' })
    expect(within(list).getAllByRole('button')).toHaveLength(4)
    fireEvent.click(within(list).getByText('İş 1'))
    const box = await screen.findByRole('dialog', { name: 'SR-1 sohbeti' })
    expect(box.getAttribute('aria-modal')).toBe('false')
    expect(within(box).getByRole('link', { name: 'SR-1' }).getAttribute('href')).toBe(`/isler/${uid(10)}`)
    expect(await within(box).findByText('CEO')).toBeTruthy()
    const ta = within(box).getByLabelText('SR-1 sohbeti: mesaj yaz')
    await waitFor(() => expect(document.activeElement).toBe(ta))
    fireEvent.change(ta, { target: { value: 'Koyu temayı kontrol et' } })
    fireEvent.keyDown(ta, { key: 'Enter', shiftKey: true })
    expect(sent).toEqual([])
    fireEvent.keyDown(ta, { key: 'Enter' })
    await waitFor(() => expect(sent).toEqual([{ ch: CH[0], body: { text: 'Koyu temayı kontrol et' } }]))
    const mine = await within(box).findByText('Koyu temayı kontrol et')
    expect(mine.closest('.cd-m')?.classList.contains('mine')).toBe(true)
    // Esc küçültür: kutu kalkar, çip gelir; durum localStorage'a yazılır
    fireEvent.keyDown(ta, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'SR-1 sohbeti' })).toBeNull())
    expect(await screen.findByRole('button', { name: /Sohbeti aç: SR-1/ })).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ boxes: [{ id: CH[0], min: true }] })
  }, 30_000)

  it('4 kutu açılınca 3 kutu + 1 çip; çipe basınca kutu geri gelir', async () => {
    setWidth(1440)
    localStorage.setItem(KEY, JSON.stringify({ boxes: CH.map((id) => ({ id, min: false })) }))
    await mount()
    await waitFor(() => expect(screen.getAllByTestId('chat-box')).toHaveLength(3))
    expect(screen.getAllByTestId('chat-box').map((b) => b.getAttribute('data-record-key'))).toEqual(['SR-2', 'SR-3', 'SR-4'])
    const chip = screen.getByRole('button', { name: /Sohbeti aç: SR-1/ })
    fireEvent.click(chip)
    await waitFor(() => expect(screen.getAllByTestId('chat-box').map((b) => b.getAttribute('data-record-key'))).toEqual(['SR-3', 'SR-4', 'SR-1']))
    expect(screen.getByRole('button', { name: /Sohbeti aç: SR-2/ })).toBeTruthy()
  }, 30_000)

  it('dar ekranda tek tam ekran sayfa (modal)', async () => {
    setWidth(600)
    localStorage.setItem(KEY, JSON.stringify({ boxes: [{ id: CH[0], min: false }, { id: CH[1], min: false }] }))
    await mount()
    await waitFor(() => expect(screen.getAllByTestId('chat-box')).toHaveLength(1))
    const sheet = screen.getByTestId('chat-box')
    expect(sheet.getAttribute('aria-modal')).toBe('true')
    expect(sheet.classList.contains('sheet')).toBe(true)
    expect(sheet.getAttribute('data-record-key')).toBe('SR-2')
    expect(screen.getByRole('button', { name: /Sohbeti aç: SR-1/ })).toBeTruthy()
  }, 30_000)

  it('kapsam dışı kalan kanalın kutusu düşer; bozuk depolama sessizce yok sayılır', async () => {
    setWidth(1440)
    localStorage.setItem(KEY, '{bozuk')
    await mount()
    await screen.findByRole('button', { name: /Kayıt sohbetleri/ })
    expect(screen.queryByTestId('chat-box')).toBeNull()
  })

  it('"Claude yazıyor" göstergesi yalnız eşleşen kayıt kutusunda; olay bitince kalkar', async () => {
    setWidth(1440)
    localStorage.setItem(KEY, JSON.stringify({ boxes: [{ id: CH[0], min: false }, { id: CH[1], min: false }] }))
    await mount()
    await waitFor(() => expect(screen.getAllByTestId('chat-box')).toHaveLength(2))
    const { useTyping } = await import('../../data/typing')
    expect(screen.queryByTestId('chat-typing')).toBeNull()
    act(() => useTyping.getState().start('issue', uid(10)))
    const indicator = await screen.findByTestId('chat-typing')
    expect(indicator.textContent).toContain('Claude yazıyor')
    expect(screen.getByRole('dialog', { name: 'SR-1 sohbeti' }).contains(indicator)).toBe(true)
    expect(screen.getByRole('dialog', { name: 'SR-2 sohbeti' }).contains(indicator)).toBe(false)
    act(() => useTyping.getState().finish('issue', uid(10)))
    await waitFor(() => expect(screen.queryByTestId('chat-typing')).toBeNull())
  }, 30_000)

  it('müşteri görünümünde çizilmez', async () => {
    server.use(http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: true, csrfToken: 'csrf-token-0123456789' })), http.get(`${B}/chat/channels`, () => problemResponse(404, 'not_found')))
    await mount()
    await waitFor(() => expect(screen.queryByTestId('chat-dock')).toBeNull())
    expect(created).toEqual([])
  })
})
