import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, approvalRec, P1, page, problemResponse, project, question, uid } from '../../test/fixtures'

// WP-7 (ön yüz): genel kanal, soru/onay kartları satır içi, bağlantı önizleme, mesajdan kayıt, dosya ekleme, eski mesajları yükleme.
vi.mock('../../repo/webauthn', () => ({ webauthnGet: vi.fn(), webauthnCreate: vi.fn(), webauthnError: (e: unknown) => ({ ok: false, code: 'webauthn_cancelled', reason: String(e), status: 0 }) }))

const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

const CH_G = uid(60)
const CH_P = uid(61)
const QID = uid(90)
const AID = uid(91)
const M1 = uid(100)
const M2 = uid(101)
const M3 = uid(102)

type Ref = { type: string; id: string; key: string; title: string; status: string; projectId: string }
interface Msg {
  id: string
  seq: number
  channelId: string
  author: string
  text: string
  mentions: string[]
  links: Array<{ type: string; id: string; key: string }>
  createdAt: string
  attachments: unknown[]
  previews: Ref[]
  derived: Ref[]
}
const msg = (id: string, seq: number, over: Partial<Msg> = {}): Msg => ({ id, seq, channelId: CH_P, author: 'alpha', text: `mesaj ${seq}`, mentions: [], links: [], createdAt: AT, attachments: [], previews: [], derived: [], ...over })

let pageOne: Msg[] = []
let older: Msg[] = []
let answers: unknown[] = []
let converts: unknown[] = []
let uploads = 0
let sent: unknown[] = []
let beforeSeen: string[] = []

beforeEach(() => {
  answers = []
  converts = []
  uploads = 0
  sent = []
  beforeSeen = []
  older = []
  pageOne = [
    msg(M1, 10, { text: 'Hangi renk? SR-S1', derived: [{ type: 'question', id: QID, key: 'SR-S1', title: 'Hangi renk?', status: 'open', projectId: P1 }], previews: [{ type: 'question', id: QID, key: 'SR-S1', title: 'Hangi renk?', status: 'open', projectId: P1 }] }),
    msg(M2, 11, { text: 'Prod deploy SR-ONY1', derived: [{ type: 'approval', id: AID, key: 'SR-ONY1', title: 'deploy: Prod', status: 'pending', projectId: P1 }] }),
    msg(M3, 12, { text: 'Belge SR-DOK1 hazır', author: 'ceo', previews: [{ type: 'document', id: uid(92), key: 'SR-DOK1', title: 'Mimari özet', status: 'draft', projectId: P1 }] }),
  ]
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 1, approvals: 1, expectations: 0, notifications: 0 })),
    http.get(`${B}/questions`, () => HttpResponse.json(page([question(QID, { title: 'Hangi renk?', key: 'SR-S1', projectId: P1, options: [{ id: 'o1', label: 'Mavi', pros: '', cons: '' }, { id: 'o2', label: 'Kırmızı', pros: '', cons: '' }] })]))),
    http.get(`${B}/specs`, () => HttpResponse.json(page([]))),
    http.get(`${B}/issues`, () => HttpResponse.json(page([]))),
    http.get(`${B}/decisions`, () => HttpResponse.json(page([]))),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([]))),
    http.get(`${B}/agents`, () => HttpResponse.json({ items: [] })),
    http.get(`${B}/approvals`, () => HttpResponse.json(page([approvalRec(AID, { key: 'SR-ONY1', title: 'deploy: Prod', type: 'deploy', action: 'Prod ortamına dağıt', impact: 'Canlı sürüm değişir', projectId: P1 })]))),
    http.get(`${B}/chat/channels`, () =>
      HttpResponse.json({
        items: [
          { id: CH_G, kind: 'general', projectId: null, agentId: null, name: 'Genel', unread: 0, lastMessageAt: null, lastSeq: 0 },
          { id: CH_P, kind: 'project', projectId: P1, agentId: null, name: 'Sunucu Projesi', unread: 0, lastMessageAt: AT, lastSeq: 12 },
        ],
        totalUnread: 0,
      }),
    ),
    http.get(`${B}/chat/channels/${CH_G}/messages`, () => HttpResponse.json({ items: [], nextBefore: null, lastSeq: 0 })),
    http.get(`${B}/chat/channels/${CH_P}/messages`, ({ request }) => {
      const before = new URL(request.url).searchParams.get('before')
      if (before) {
        beforeSeen.push(before)
        return HttpResponse.json({ items: older, nextBefore: null, lastSeq: 12 })
      }
      return HttpResponse.json({ items: pageOne, nextBefore: older.length ? 10 : null, lastSeq: 12 })
    }),
    http.post(`${B}/chat/channels/${CH_P}\\:read`, () => HttpResponse.json({ cursor: 12, unread: 0 })),
    http.post(`${B}/chat/channels/${CH_P}/messages`, async ({ request }) => {
      const b = (await request.json()) as { text: string; attachmentIds?: string[] }
      sent.push(b)
      return HttpResponse.json(msg(uid(110), 13, { author: 'ceo', text: b.text || 'Ek: ekran.png' }), { status: 201 })
    }),
    http.post(`${B}/questions/${QID}/answer`, async ({ request }) => {
      answers.push(await request.json())
      return HttpResponse.json(question(QID, { status: 'answered', key: 'SR-S1', title: 'Hangi renk?', projectId: P1, answer: { optionId: 'o1', comment: '', at: AT } }), { headers: { ETag: 'W/"x:2"' } })
    }),
    http.get(`${B}/questions/${QID}`, () => HttpResponse.json(question(QID, { key: 'SR-S1', projectId: P1 }), { headers: { ETag: 'W/"x:1"' } })),
    http.post(`${B}/chat/messages/${M3}\\:convert`, async ({ request }) => {
      converts.push(await request.json())
      return HttpResponse.json({ message: msg(M3, 12, { author: 'ceo' }), record: { type: 'expectation', id: uid(93), key: 'SR-B1', title: 'Belge SR-DOK1 hazır', status: 'open', projectId: P1 } }, { status: 201 })
    }),
    http.post(`${B}/files`, () => {
      uploads++
      return HttpResponse.json({ id: uid(120), sha256: 'a'.repeat(64), name: 'ekran.png', mime: 'image/png', size: 8, kind: 'attachment', projectId: P1, visibility: 'internal', createdAt: AT, url: `/api/v1/files/${'a'.repeat(64)}`, sanitized: false }, { status: 201 })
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

describe('http modu: Sohbet kartları (WP-7)', () => {
  it('genel kanal listede ilk sırada; seçilince açılır', async () => {
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    const buttons = await within(nav).findAllByRole('button')
    expect(buttons[0]!.textContent).toContain('Genel')
    fireEvent.click(buttons[0]!)
    expect(await screen.findByText('Henüz mesaj yok')).toBeTruthy()
  })

  it('soru kartı satır içi: şık seçilip Cevapla ile sunucuya gider (soru ekranı gerekmez)', async () => {
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    fireEvent.click(await within(nav).findByText('Sunucu Projesi'))
    const card = await screen.findByRole('region', { name: 'Soru SR-S1' })
    const send = within(card).getByRole('button', { name: 'Cevapla' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.click(within(card).getByRole('radio', { name: /Mavi/ }))
    fireEvent.click(send)
    await waitFor(() => expect(answers).toEqual([{ optionId: 'o1', comment: '' }]))
  })

  it('onay kartı: Onayla yalnız passkey penceresini açar, kendiliğinden karar vermez', async () => {
    const decided: unknown[] = []
    server.use(http.post(`${B}/approvals/${AID}\\:decide`, async ({ request }) => (decided.push(await request.json()), problemResponse(403, 'webauthn_required'))))
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    fireEvent.click(await within(nav).findByText('Sunucu Projesi'))
    const card = await screen.findByRole('region', { name: 'Onay SR-ONY1' })
    expect(within(card).getByText(/Canlı sürüm değişir/)).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: /Onayla: deploy: Prod/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/passkey doğrulaması ister/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }))
    await new Promise((r) => setTimeout(r, 50))
    expect(decided).toEqual([])
  })

  it('iç bağlantı önizlemesi: belge anahtarı başlık ve durumla, belge sayfasına bağlanır', async () => {
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    fireEvent.click(await within(nav).findByText('Sunucu Projesi'))
    const log = await screen.findByRole('log', { name: 'Mesajlar' })
    const link = await within(log).findByRole('link', { name: 'SR-DOK1: Mimari özet' })
    expect(link.getAttribute('href')).toBe(`/belgeler/${uid(92)}`)
  })

  it('mesaj eylemleri: Beklenen ekle → pencere → sunucuya dönüştürme isteği', async () => {
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    fireEvent.click(await within(nav).findByText('Sunucu Projesi'))
    const log = await screen.findByRole('log', { name: 'Mesajlar' })
    const article = (await within(log).findByText(/Belge SR-DOK1 hazır/)).closest('article')!
    fireEvent.click(within(article).getByRole('button', { name: 'Mesaj eylemleri' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Beklenen ekle' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Beklenen ekle' }))
    await waitFor(() => expect(converts).toEqual([{ to: 'expectation', title: 'Belge SR-DOK1 hazır' }]))
  })

  it('dosya ekleme: yüklenir, çip görünür, gönderimde attachmentIds gider', async () => {
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    fireEvent.click(await within(nav).findByText('Sunucu Projesi'))
    const input = (await screen.findByLabelText('Dosya seç')) as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([1, 2, 3])], 'ekran.png', { type: 'image/png' })] } })
    expect(await screen.findByRole('button', { name: 'Eki kaldır: ekran.png' })).toBeTruthy()
    expect(uploads).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: /Gönder/ }))
    await waitFor(() => expect(sent).toEqual([{ text: '', attachmentIds: [uid(120)] }]))
  })

  it('eski mesajlar: kaydırma gözlemcisi tetiklenince before imleciyle sayfa gelir ve üstte görünür', async () => {
    older = [msg(uid(99), 9, { text: 'eski mesaj 9' })]
    let trigger: (() => void) | null = null
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          trigger = () => cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
        }
        observe() {}
        disconnect() {}
        unobserve() {}
        takeRecords() {
          return []
        }
      },
    )
    await mount()
    const nav = await screen.findByRole('navigation', { name: 'Kanallar' })
    fireEvent.click(await within(nav).findByText('Sunucu Projesi'))
    await screen.findByRole('button', { name: 'Daha eski mesajlar' })
    await waitFor(() => expect(trigger).not.toBeNull())
    trigger!()
    expect(await screen.findByText('eski mesaj 9')).toBeTruthy()
    expect(beforeSeen).toEqual(['10'])
  })
})
