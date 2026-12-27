import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, P1, page, project, uid } from '../../test/fixtures'

vi.setConfig({ testTimeout: 30_000 })

// Ajanlar (http modu, WP-4): masa durumu, aldığı iş, CEO'yu bekleyenler, token durumu; duraklat, kilidi zorla bırak, ayar.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  vi.useRealTimers()
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const I1 = uid(81)
const C1 = uid(82)
const Q1 = uid(83)
let pauseCalls: string[] = []
let released: { id: string; body: unknown } | null = null
let patched: unknown = null
let desk: unknown[] = []

const claim = { id: C1, issueId: I1, issueKey: 'SR-7', projectId: P1, agentId: 'dev-a', claimedAt: AT, heartbeatAt: AT, expiresAt: '2026-11-02T10:15:00.000Z', ttlSeconds: 900, untrusted: { title: '<b>Giriş akışı</b>' } }
const agent = (id: string, over: Record<string, unknown> = {}) => ({ agentId: id, displayName: id, status: 'bekliyor', pausedAt: null, claims: [], waiting: [], lastActivityAt: AT, token: { state: 'gecerli', expiresAt: '2027-01-01T00:00:00.000Z', lastUsedAt: AT }, ...over })

beforeEach(() => {
  // Pin only Date (not timers) so fixture dates (AT, token expiries) are time-independent.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(AT) })
  pauseCalls = []
  released = null
  patched = null
  desk = [
    agent('dev-a', { status: 'aktif', claims: [claim] }),
    agent('dev-b', { status: 'bekliyor', waiting: [{ kind: 'question', id: Q1, key: 'SR-S1', projectId: P1, untrusted: { title: 'Hangi veritabanı?' } }], token: { state: 'bitiyor', expiresAt: '2026-11-05T00:00:00.000Z', lastUsedAt: null } }),
    agent('dev-c', { status: 'takildi', claims: [{ ...claim, id: uid(84), issueKey: 'SR-8', agentId: 'dev-c' }] }),
    agent('dev-d', { status: 'duraklatildi', pausedAt: AT, token: { state: 'iptal', expiresAt: null, lastUsedAt: null } }),
  ]
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([]))),
    ...['approvals', 'decisions', 'expectations', 'issues', 'questions', 'specs', 'audit'].map((r) => http.get(`${B}/${r}`, () => HttpResponse.json(page([])))),
    http.get(`${B}/agents`, () => HttpResponse.json([])),
    http.get(`${B}/projects/:id/:sub`, () => HttpResponse.json([])),
    http.get(`${B}/agent-work/desk`, () => HttpResponse.json(desk)),
    http.get(`${B}/agent-work/claims`, () => HttpResponse.json([claim])),
    http.get(`${B}/agent-work/settings`, () => HttpResponse.json({ maxActiveClaims: 1, defaultTtlSeconds: 900 })),
    http.patch(`${B}/agent-work/settings`, async ({ request }) => {
      patched = await request.json()
      return HttpResponse.json({ maxActiveClaims: 3, defaultTtlSeconds: 900 })
    }),
    http.post(`${B}/agents/:id\\:pause`, ({ params }) => {
      pauseCalls.push(`pause:${String(params.id)}`)
      return HttpResponse.json({ id: 'dev-a', displayName: 'dev-a', pausedAt: AT, tokens: [] })
    }),
    http.post(`${B}/agents/:id\\:resume`, ({ params }) => {
      pauseCalls.push(`resume:${String(params.id)}`)
      return HttpResponse.json({ id: 'dev-d', displayName: 'dev-d', pausedAt: null, tokens: [] })
    }),
    http.post(`${B}/agent-work/claims/:id\\:release`, async ({ params, request }) => {
      released = { id: String(params.id), body: await request.json() }
      desk = [agent('dev-a'), ...(desk as unknown[]).slice(1)]
      return new HttpResponse(null, { status: 204 })
    }),
  )
})

async function mount(path: string) {
  const { AppTree } = await import('../../app/App')
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppTree />
    </MemoryRouter>,
  )
}

describe('Ajanlar (http)', () => {
  it('her ajan için durum, aldığı iş, bekleyen, token durumu; iş başlığı düz metin', async () => {
    const { container } = await mount('/ajanlar')
    const a = await screen.findByRole('listitem', { name: 'Ajan dev-a' })
    expect(within(a).getByText('Aktif')).toBeTruthy()
    expect(within(a).getByRole('link', { name: /SR-7 · <b>Giriş akışı<\/b>/ })).toBeTruthy()
    expect(container.querySelector('.wk-agent b')).toBeNull()
    const b = screen.getByRole('listitem', { name: 'Ajan dev-b' })
    expect(within(b).getByText('Bekliyor')).toBeTruthy()
    expect(within(b).getByRole('link', { name: /SR-S1 · Hangi veritabanı\?/ }).getAttribute('href')).toBe(`/sorular/${Q1}`)
    expect(within(b).getByText('Yakında bitiyor')).toBeTruthy()
    expect(within(screen.getByRole('listitem', { name: 'Ajan dev-c' })).getByText('Takıldı')).toBeTruthy()
    const d = screen.getByRole('listitem', { name: 'Ajan dev-d' })
    expect(within(d).getByText('Duraklatıldı')).toBeTruthy()
    expect(within(d).getByText('İptal edildi')).toBeTruthy()
  })

  it('duraklat ve devam ağ çağrısı yapar; kilidi gerekçeyle zorla bırakır', async () => {
    await mount('/ajanlar')
    await screen.findByRole('listitem', { name: 'Ajan dev-a' })
    fireEvent.click(screen.getByRole('button', { name: 'dev-a duraklat' }))
    fireEvent.click(screen.getByRole('button', { name: 'dev-d devam ettir' }))
    await waitFor(() => expect(pauseCalls.sort()).toEqual(['pause:dev-a', 'resume:dev-d']))

    fireEvent.click(screen.getByRole('button', { name: 'SR-7 kilidini bırak' }))
    const dlg = await screen.findByRole('dialog')
    fireEvent.click(within(dlg).getByRole('button', { name: 'Kilidi bırak' }))
    expect(await within(dlg).findByText('Gerekçe gerekli.')).toBeTruthy()
    expect(released).toBeNull()
    fireEvent.change(within(dlg).getByLabelText(/Gerekçe/), { target: { value: 'takıldı' } })
    fireEvent.click(within(dlg).getByRole('button', { name: 'Kilidi bırak' }))
    await waitFor(() => expect(released).toEqual({ id: C1, body: { reason: 'takıldı' } }))
  })

  it('runner kartı yok: başlık çizilmez, runner ucuna istek gitmez (spec 0029)', async () => {
    const urls: string[] = []
    const seen = ({ request }: { request: Request }) => urls.push(request.url)
    server.events.on('request:start', seen)
    await mount('/ajanlar')
    await screen.findByLabelText('Ajan başına eşzamanlı iş')
    server.events.removeListener('request:start', seen)
    expect(screen.queryByRole('heading', { name: /runner/i })).toBeNull()
    expect(urls.filter((u) => u.includes('/runner'))).toEqual([])
  })

  it('ayar: ajan başına eşzamanlı iş sunucuya yazılır', async () => {
    await mount('/ajanlar')
    const input = await screen.findByLabelText('Ajan başına eşzamanlı iş')
    fireEvent.change(input, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    await waitFor(() => expect(patched).toEqual({ maxActiveClaims: 3 }))
  })
})
