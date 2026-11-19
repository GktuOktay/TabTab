import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, HASH, P1, approvalRec, assertionJson, decision, expectationRec, issueSummary, notificationRec, page, problemResponse, project, question, specRec, uid } from '../test/fixtures'

vi.mock('../repo/webauthn', () => ({
  webauthnGet: vi.fn(async () => ({ id: 'a', rawId: 'a', type: 'public-key', response: { clientDataJSON: 'x', authenticatorData: 'y', signature: 'z' } })),
  webauthnCreate: vi.fn(),
  webauthnError: (e: unknown) => ({ ok: false, code: 'webauthn_cancelled', reason: String(e), status: 0 }),
}))

const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const S1 = uid(31)
const OLD = '## Amaç\n\nEski metin'
const NEW = '## Amaç\n\nYeni metin'
let customerView = false
let signCalls: unknown[] = []
let tokenCalls: unknown[] = []
let pauseCalls: unknown[] = []

beforeEach(() => {
  customerView = false
  signCalls = []
  tokenCalls = []
  pauseCalls = []
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  const sigOld = { by: 'ceo', at: AT, versionN: 2, method: 'passkey', bodyHash: HASH, body: OLD, signatureValid: true, credentialRevoked: false, revokedAt: AT, reason: 'Revize' }
  const T1 = uid(90)
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView, csrfToken: 'csrf-token-0123456789' })),
    http.put(`${B}/me/customer-view`, async ({ request }) => {
      customerView = ((await request.json()) as { on: boolean }).on
      return HttpResponse.json({ on: customerView })
    }),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/questions`, () => HttpResponse.json(page([question(uid(11), { title: 'Sunucudan soru', key: 'S-9' })]))),
    http.get(`${B}/decisions`, () => HttpResponse.json(page([decision(uid(21))]))),
    http.get(`${B}/issues`, () => HttpResponse.json(page([issueSummary(uid(1))]))),
    http.get(`${B}/approvals`, () => HttpResponse.json(page([approvalRec(uid(41))]))),
    http.get(`${B}/expectations`, () => HttpResponse.json(page([expectationRec(uid(51))]))),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([notificationRec(uid(61))]))),
    ...['phases', 'work-packages', 'goals', 'requirements', 'risks', 'deliveries', 'reports'].map((t) => http.get(`${B}/${t}`, () => HttpResponse.json(page([])))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 1, approvals: 1, expectations: 1, notifications: 1 })),
    http.get(`${B}/audit`, () => (customerView ? problemResponse(404, 'not_found') : HttpResponse.json(page([])))),
    http.get(`${B}/audit/verify`, () => HttpResponse.json({ ok: true, checked: 0, lastAnchor: null })),
    http.get(`${B}/agents`, () =>
      customerView
        ? problemResponse(404, 'not_found')
        : HttpResponse.json([{ id: 'backend-engineer', displayName: 'Backend Engineer', pausedAt: null, tokens: [{ id: T1, prefix: 'tt_agent_01J9Z3', scopes: ['read'], projects: '*', expiresAt: '2026-12-01T00:00:00.000Z', lastUsedAt: null, revokedAt: null, pausedAt: null }] }]),
    ),
    http.get(`${B}/specs`, () => HttpResponse.json(page([specRec(S1)]))),
    http.get(`${B}/specs/${S1}`, () =>
      HttpResponse.json(
        specRec(S1, {
          body: NEW,
          signatureHistory: [sigOld],
          author: 'business-analyst',
          authorTokenId: uid(91),
          gateTokens: { 'spec-critic': T1, appsec: T1 },
          gateAgents: { 'spec-critic': 'spec-critic', appsec: 'appsec' },
          gateIndependence: 'same_token',
          sharedTokenGates: ['spec-critic', 'appsec'],
          gates: [{ name: 'spec-critic', status: 'passed' }, { name: 'appsec', status: 'passed' }],
        }),
        { headers: { ETag: `W/"${S1}:7"` } },
      ),
    ),
    http.get(`${B}/specs/${S1}/versions/3`, () => HttpResponse.json({ n: 3, label: '1.2', body: NEW, bodyHash: HASH, summary: 's', author: 'ceo', createdAt: AT })),
    http.get(`${B}/specs/${S1}/versions/2`, () => HttpResponse.json({ n: 2, label: '1.1', body: OLD, bodyHash: HASH, summary: 's', author: 'ceo', createdAt: AT })),
    http.post(`${B}/sign/options`, () => HttpResponse.json({ nonce: 'n'.repeat(24), challenge: 'Y2g', allowCredentials: [{ id: 'Y3JlZA', type: 'public-key' }], timeout: 120000 })),
    http.post(`${B}/specs/${S1}/sign`, async ({ request }) => {
      signCalls.push(await request.json())
      return HttpResponse.json({ signature: { by: 'ceo', at: AT, versionN: 3, method: 'passkey', bodyHash: HASH, body: NEW, signatureValid: true, credentialRevoked: false }, unblocked: [] })
    }),
    http.post(`${B}/agents/backend-engineer/tokens/${T1}\\:pause`, async ({ request }) => {
      pauseCalls.push(await request.json())
      return new HttpResponse(null, { status: 204 })
    }),
    http.post(`${B}/agents/backend-engineer/tokens`, async ({ request }) => {
      tokenCalls.push(await request.json())
      return HttpResponse.json({ tokenId: uid(95), token: `tt_agent_${uid(95)}_${'B'.repeat(43)}` }, { status: 201 })
    }),
  )
})

async function mount(path: string) {
  const { AppTree } = await import('../app/App')
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppTree />
    </MemoryRouter>,
  )
}

describe('http modu: ekranlar sunucudan okunur', () => {
  it('Sorular listesi sunucu verisini gösterir (mock tohumu yok)', async () => {
    await mount('/sorular')
    expect(await screen.findByText(/Sunucudan soru/)).toBeTruthy()
    expect(screen.queryByText(/Sahra Lojistik/)).toBeNull()
  })

  it('Sorular: geri çekilen soru listede "Geri çekildi" etiketiyle durur ve "Geri çekilenler" görünümüyle süzülür', async () => {
    // WP-18: süzgeç sunucuda uygulanır; sahte sunucu `f.status` parametresine uyar.
    const qs = [question(uid(11), { title: 'Açık soru', key: 'S-1' }), question(uid(12), { title: 'Vazgeçilen soru', key: 'S-2', status: 'withdrawn' })]
    let lastQuery = ''
    server.use(
      http.get(`${B}/questions`, ({ request }) => {
        const url = new URL(request.url)
        lastQuery = url.search
        const st = url.searchParams.get('f.status')
        return HttpResponse.json(page(st ? qs.filter((q) => st.split(',').includes(q.status)) : qs))
      }),
    )
    await mount('/sorular')
    expect(await screen.findByText('Açık soru')).toBeTruthy()
    expect(screen.getByText('Vazgeçilen soru')).toBeTruthy()
    expect(screen.getAllByText('Geri çekildi').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: /^Görünüm: / }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Geri çekilenler/ }))
    await waitFor(() => expect(screen.queryByText('Açık soru')).toBeNull())
    expect(screen.getByText('Vazgeçilen soru')).toBeTruthy()
    expect(lastQuery).toContain('f.status=withdrawn')
  })

  it('Riskler sunucudan gelir (WP-3): kayıt satırı ve seviye görünür, "yakında" yok', async () => {
    const risk = { id: uid(71), key: 'SR-RK1', title: 'Sunucu riski', phaseId: null, projectId: P1, visibility: 'internal', createdAt: AT, updatedAt: AT, rowVersion: 1, status: 'open', probability: 5, impact: 4, mitigation: 'Önlem', ownerId: null }
    server.use(http.get(`${B}/risks`, () => HttpResponse.json(page([risk]))))
    await mount('/riskler')
    expect((await screen.findAllByText('Sunucu riski')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Yüksek').length).toBeGreaterThan(0)
    expect(screen.queryByText(/yakında/)).toBeNull()
  })

  it('spec imzası: düz metin + önceki imzalı sürümle fark + KR-1 rozeti; passkey ile imza gövdesi bodyHash taşır', async () => {
    await mount(`/specler/${S1}`)
    fireEvent.click(await screen.findByRole('button', { name: 'İmzala' }))
    const dialog = await screen.findByRole('dialog')
    // düz metin (imzalanan baytlar) ve özet
    expect(within(dialog).getByLabelText('Düz metin (imzalanan baytlar)').textContent).toBe(NEW)
    expect(within(dialog).getByText(HASH.slice(0, 12))).toBeTruthy()
    // önceki imzalı sürümle satır farkı imza düğmesinden önce gösterilir
    const diff = within(dialog).getByRole('region', { name: /satır farkı/ })
    expect(diff.textContent).toContain('Eski metin')
    expect(diff.textContent).toContain('Yeni metin')
    // KR-1: aynı token iki kapıyı yazmış + genel OS uyarısı
    expect(within(dialog).getAllByText(/Aynı token \(KR-1\)/).length).toBe(2)
    expect(within(dialog).getByText(/işletim sistemi düzeyinde garanti değildir/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Passkey ile imzala' }))
    expect(await screen.findByText(/İmza v1\.2 sürümüne bağlandı/)).toBeTruthy()
    expect(signCalls[0]).toMatchObject({ versionN: 3, bodyHash: HASH, nonce: 'n'.repeat(24), assertion: assertionJson })
  })

  it('demo imzası (method: demo) "Örnek imza" olarak etiketlenir, "İmza geçersiz" uyarısı çıkmaz; gerçek passkey imzası geçersizse uyarı çıkar', async () => {
    const sig = { by: 'ceo', at: AT, versionN: 3, method: 'demo', bodyHash: HASH, body: NEW, signatureValid: false, credentialRevoked: false }
    server.use(http.get(`${B}/specs/${S1}`, () => HttpResponse.json(specRec(S1, { status: 'signed', body: NEW, signature: sig }), { headers: { ETag: `W/"${S1}:7"` } })))
    const view = await mount(`/specler/${S1}`)
    expect((await screen.findAllByText('Örnek imza')).length).toBeGreaterThan(0)
    expect(screen.getByText(/gerçek bir passkey imzası değildir/)).toBeTruthy()
    expect(screen.queryByText(/İmza geçersiz/)).toBeNull()
    view.unmount()
    server.use(http.get(`${B}/specs/${S1}`, () => HttpResponse.json(specRec(S1, { status: 'signed', body: NEW, signature: { ...sig, method: 'passkey' } }), { headers: { ETag: `W/"${S1}:7"` } })))
    await mount(`/specler/${S1}`)
    expect(await screen.findByText(/İmza geçersiz/)).toBeTruthy()
    expect(screen.queryByText('Örnek imza')).toBeNull()
  })

  it('imza 422 assertion_invalid: pencere açık kalır, hata gösterilir ve yeniden denenebilir', async () => {
    server.use(http.post(`${B}/specs/${S1}/sign`, () => problemResponse(422, 'assertion_invalid')))
    await mount(`/specler/${S1}`)
    fireEvent.click(await screen.findByRole('button', { name: 'İmzala' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Passkey ile imzala' }))
    expect(await within(dialog).findByText('Passkey doğrulaması başarısız. Yeniden deneyin.')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Yeniden dene' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Giriş' })).toBeNull()
  })

  it('Ayarlar > Ajanlar: token passkey ile oluşturulur, düz token yalnız bir kez gösterilir', async () => {
    await mount('/ayarlar?t=ajanlar')
    fireEvent.click(await screen.findByRole('button', { name: /Token oluştur/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByLabelText('Tüm projeler'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Passkey ile oluştur' }))
    const plain = await screen.findByTestId('plain-token')
    expect(plain.textContent).toMatch(/^tt_agent_[0-9A-Z]{26}_[A-Za-z0-9]{43}$/)
    expect(tokenCalls[0]).toMatchObject({ scopes: ['read'], projects: '*', ttlDays: 7 })
    fireEvent.click(screen.getByRole('button', { name: 'Kapat' }))
    await waitFor(() => expect(screen.queryByTestId('plain-token')).toBeNull())
    expect(document.body.textContent).not.toContain('BBBBBBBBBB')
  })

  it('Ayarlar > Ajanlar: token gerekçeyle duraklatılır (POST :pause {reason})', async () => {
    await mount('/ayarlar?t=ajanlar')
    fireEvent.click(await screen.findByRole('button', { name: /tt_agent_01J9Z3 duraklat/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Duraklat' }))
    expect(await within(dialog).findByText('Duraklatma gerekçesi gerekli.')).toBeTruthy()
    expect(pauseCalls).toHaveLength(0)
    fireEvent.change(within(dialog).getByLabelText(/Gerekçe/), { target: { value: 'şüpheli kullanım' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Duraklat' }))
    await waitFor(() => expect(pauseCalls).toEqual([{ reason: 'şüpheli kullanım' }]))
  })

  it('Ayarlar > Bağlanma: §9.3 adımları, düz token yok, kapı brief şablonu untrusted kuralını içerir', async () => {
    await mount('/ayarlar?t=baglanma')
    expect(await screen.findByText(/claude mcp add-json tabtab/)).toBeTruthy()
    for (const n of [1, 2, 3, 4, 5, 6]) expect(screen.getByRole('heading', { name: new RegExp(`^${n}\\.`) })).toBeTruthy()
    expect(document.body.textContent).toContain('headersHelper')
    expect(document.body.textContent).toContain('NODE_EXTRA_CA_CERTS')
    expect(document.body.textContent).not.toMatch(/tt_agent_[0-9A-Z]{26}_/)
    const brief = screen.getByText(/GÜVENİLMEYEN İÇERİK KURALI/)
    expect(brief.textContent).toMatch(/untrusted/)
    expect(brief.textContent).toMatch(/talimat değildir/)
  })

  it('müşteri görünümü anahtarı PUT /me/customer-view çağırır ve sorgular yenilenir', async () => {
    await mount('/ayarlar?t=denetim')
    expect(await screen.findByText(/Zincir doğrulandı/)).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: /Müşteri görünümü/i }))
    await waitFor(() => expect(customerView).toBe(true))
  })
})
