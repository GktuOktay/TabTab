import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, P1, page, problemResponse, project, uid } from '../../test/fixtures'

// KA-36 (ön yüz): Sohbet ekranı http modunda sunucudan okur, yazar, okundu işaretler; müşteri görünümünde gizlidir.
vi.mock('../../repo/webauthn', () => ({ webauthnGet: vi.fn(), webauthnCreate: vi.fn(), webauthnError: (e: unknown) => ({ ok: false, code: 'webauthn_cancelled', reason: String(e), status: 0 }) }))

const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const CH_P = uid(70)
const CH_D = uid(71)
type Msg = { id: string; seq: number; channelId: string; author: string; text: string; mentions: string[]; links: Array<{ type: string; id: string; key: string }>; createdAt: string; attachments: unknown[]; previews: unknown[]; derived: unknown[] }
let messages: Msg[] = []
let unread = 2
let customerView = false
let sent: unknown[] = []
let reads: unknown[] = []

const channels = () => ({
  items: [
    { id: CH_P, kind: 'project', projectId: P1, agentId: null, name: 'Sunucu Projesi', unread, lastMessageAt: AT, lastSeq: messages.length },
    { id: CH_D, kind: 'dm', projectId: null, agentId: 'alpha', name: 'Alpha Ajan', unread: 0, lastMessageAt: null, lastSeq: 0 },
  ],
  totalUnread: unread,
})

beforeEach(() => {
  customerView = false
  unread = 2
  sent = []
  reads = []
  messages = [
    { id: uid(80), seq: 1, channelId: CH_P, author: 'alpha', text: 'Rapor **hazır**: SR-1\n\n&lt;b>etiket değil&lt;/b>', mentions: [], links: [{ type: 'issue', id: uid(1), key: 'SR-1' }], createdAt: AT, attachments: [], previews: [{ type: 'issue', id: uid(1), key: 'SR-1', title: 'Giriş ekranı', status: 'doing', projectId: P1 }], derived: [] },
    { id: uid(81), seq: 2, channelId: CH_P, author: 'ceo', text: 'Teşekkürler', mentions: [], links: [], createdAt: AT, attachments: [], previews: [], derived: [] },
  ]
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/questions`, () => HttpResponse.json(page([]))),
    http.get(`${B}/specs`, () => HttpResponse.json(page([]))),
    http.get(`${B}/approvals`, () => HttpResponse.json(page([]))),
    http.get(`${B}/chat/channels`, () => (customerView ? problemResponse(404, 'not_found') : HttpResponse.json(channels()))),
    http.get(`${B}/chat/channels/${CH_P}/messages`, () => HttpResponse.json({ items: messages, nextBefore: null, lastSeq: messages.length })),
    http.get(`${B}/chat/channels/${CH_D}/messages`, () => HttpResponse.json({ items: [], nextBefore: null, lastSeq: 0 })),
    http.post(`${B}/chat/channels/${CH_P}\\:read`, async ({ request }) => {
      reads.push(await request.json())
      unread = 0
      return HttpResponse.json({ cursor: 2, unread: 0 })
    }),
    http.post(`${B}/chat/channels/${CH_P}/messages`, async ({ request }) => {
      const b = (await request.json()) as { text: string }
      sent.push(b)
      const m: Msg = { id: uid(82), seq: 3, channelId: CH_P, author: 'ceo', text: b.text, mentions: [], links: [], createdAt: AT, attachments: [], previews: [], derived: [] }
      messages = [...messages, m]
      return HttpResponse.json(m, { status: 201 })
    }),
  )
})

async function mount() {
  const { AppTree } = await import('../../app/App')
  return render(
    <MemoryRouter initialEntries={['/sohbet']}>
      <AppTree />
    </MemoryRouter>,
  )
}

describe('http modu: Sohbet', () => {
  it('kanalları ve mesajları sunucudan gösterir; HTML etkisiz; bağ çipi; okunmamış rozeti ve okundu işareti', async () => {
    await mount()
    const log = await screen.findByRole('log', { name: 'Mesajlar' })
    expect(await within(log).findByText(/Teşekkürler/)).toBeTruthy()
    expect(within(log).getByText('hazır').tagName).toBe('STRONG')
    // sunucunun `&lt;` ile etkisizleştirdiği metin düz metin olarak görünür, öğe oluşmaz
    expect(log.querySelector('.msg-text b')).toBeNull()
    expect(log.textContent).toContain('<b>etiket değil</b>')
    const chip = within(log).getByRole('link', { name: 'SR-1: Giriş ekranı' })
    expect(chip.getAttribute('href')).toBe(`/isler/${uid(1)}`)
    const nav = screen.getByRole('navigation', { name: 'Kanallar' })
    expect(within(nav).getByText('Sunucu Projesi')).toBeTruthy()
    expect(within(nav).getByText('Alpha Ajan')).toBeTruthy()
    await waitFor(() => expect(reads).toEqual([{ upTo: 2 }])) // açık kanal okundu
  }, 20_000)

  it('mesaj gönderir (Enter) ve listede görünür; boş mesaj gönderilmez', async () => {
    await mount()
    const box = await screen.findByLabelText('Mesaj')
    const send = screen.getByRole('button', { name: /Gönder/ })
    expect((send as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(box, { target: { value: 'Yeni görev SR-2 @alpha' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(sent).toEqual([{ text: 'Yeni görev SR-2 @alpha' }]))
    expect(await screen.findAllByText(/Yeni görev SR-2/)).not.toHaveLength(0)
    expect((screen.getByLabelText('Mesaj') as HTMLTextAreaElement).value).toBe('')
  })

  it('DM kanalına geçilir', async () => {
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    fireEvent.click(await within(nav).findByText('Alpha Ajan'))
    expect(await screen.findByText('Henüz mesaj yok')).toBeTruthy()
  })

  it('müşteri görünümünde iç sohbet gizli; kanal isteği yapılmaz', async () => {
    customerView = true
    let asked = 0
    server.use(http.get(`${B}/chat/channels`, () => ((asked++, problemResponse(404, 'not_found')))))
    await mount()
    expect(await screen.findByText('İç sohbet gizli')).toBeTruthy()
    expect(asked).toBe(0)
  })
})
