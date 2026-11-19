import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { P1, P2, page, project } from '../../test/fixtures'
import { RUNNER_METRICS, RUNNER_SETTINGS } from './runner-fixtures'

vi.setConfig({ testTimeout: 30_000 })

// Runner kartı (spec-0007): kill switch, proje başına açma, ayar kaydı, metrikler, manuel temel ölçüm ve karşılaştırma.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

let settings = { ...RUNNER_SETTINGS }
let metrics: Record<string, unknown> = RUNNER_METRICS
let patches: unknown[] = []
let baselines: unknown[] = []

beforeEach(() => {
  settings = { ...RUNNER_SETTINGS }
  metrics = RUNNER_METRICS
  patches = []
  baselines = []
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { key: 'SR', title: 'Sunucu Projesi' }), project(P2, { key: 'TT', title: 'Ikinci' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([]))),
    ...['approvals', 'decisions', 'expectations', 'issues', 'questions', 'specs', 'audit'].map((r) => http.get(`${B}/${r}`, () => HttpResponse.json(page([])))),
    http.get(`${B}/agents`, () => HttpResponse.json([])),
    http.get(`${B}/projects/:id/:sub`, () => HttpResponse.json([])),
    http.get(`${B}/agent-work/desk`, () => HttpResponse.json([])),
    http.get(`${B}/agent-work/claims`, () => HttpResponse.json([])),
    http.get(`${B}/agent-work/settings`, () => HttpResponse.json({ maxActiveClaims: 1, defaultTtlSeconds: 900 })),
    http.get(`${B}/runner/settings`, () => HttpResponse.json(settings)),
    http.get(`${B}/runner/metrics`, () => HttpResponse.json(metrics)),
    http.patch(`${B}/runner/settings`, async ({ request }) => {
      const p = (await request.json()) as Record<string, unknown>
      patches.push(p)
      settings = { ...settings, ...p } as typeof settings
      return HttpResponse.json(settings)
    }),
    http.post(`${B}/runner/baseline`, async ({ request }) => {
      const b = (await request.json()) as Record<string, unknown>
      baselines.push(b)
      return HttpResponse.json({ id: P1, day: b.day, label: b.label, items: b.items, inputTokens: 1, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, source: b.usageJson ? 'import' : 'manual', createdAt: '2026-11-18T10:00:00.000Z' }, { status: 201 })
    }),
  )
})

async function mount() {
  const { AppTree } = await import('../../app/App')
  return render(
    <MemoryRouter initialEntries={['/ajanlar']}>
      <AppTree />
    </MemoryRouter>,
  )
}
const card = async () => within(await screen.findByLabelText('Runner'))

const typeDigits = (el: HTMLElement, digits: string) => {
  for (const d of digits) fireEvent.change(el, { target: { value: (el as HTMLInputElement).value + d } })
}

describe('Runner kartı (http)', () => {
  it('varsayılan KAPALI; anahtar sunucuya yazılır (kill switch)', async () => {
    await mount()
    const c = await card()
    expect(c.getByText('Kapalı')).toBeTruthy()
    const sw = c.getByRole('switch', { name: 'Runner açık' }) as HTMLInputElement
    expect(sw.checked).toBe(false)
    fireEvent.click(sw)
    await waitFor(() => expect(patches).toEqual([{ enabled: true }]))
    await waitFor(() => expect((c.getByRole('switch', { name: 'Runner açık' }) as HTMLInputElement).checked).toBe(true))
    expect(c.getByText('Açık')).toBeTruthy()
  })

  it('proje başına açma: işaretlenen proje listeye girer, işaret kalkınca çıkar', async () => {
    await mount()
    const c = await card()
    fireEvent.click(await c.findByRole('checkbox', { name: 'SR · Sunucu Projesi' }))
    await waitFor(() => expect(patches).toEqual([{ projects: [P1] }]))
    fireEvent.click(await c.findByRole('checkbox', { name: 'TT · Ikinci' }))
    await waitFor(() => expect(patches.at(-1)).toEqual({ projects: [P1, P2] }))
    await waitFor(() => expect((c.getByRole('checkbox', { name: 'TT · Ikinci' }) as HTMLInputElement).checked).toBe(true))
    fireEvent.click(c.getByRole('checkbox', { name: 'SR · Sunucu Projesi' }))
    await waitFor(() => expect(patches.at(-1)).toEqual({ projects: [P2] }))
  })

  it('sınırlar: debounce, TTL, günlük sınır, sessiz saat birlikte kaydedilir; tek başına sessiz saat reddedilir', async () => {
    await mount()
    const c = await card()
    fireEvent.change(c.getByLabelText('Debounce (dk)'), { target: { value: '5' } })
    fireEvent.change(c.getByLabelText('Günlük token sınırı'), { target: { value: '500000' } })
    typeDigits(c.getByLabelText('Sessiz saat başlangıcı, saat'), '23')
    typeDigits(c.getByLabelText('Sessiz saat başlangıcı, dakika'), '00')
    fireEvent.click(c.getByRole('button', { name: 'Runner ayarlarını kaydet' }))
    expect(await c.findByText('Sessiz saat için başlangıç ve bitişi birlikte girin.')).toBeTruthy()
    expect(patches).toEqual([])
    typeDigits(c.getByLabelText('Sessiz saat bitişi, saat'), '07')
    typeDigits(c.getByLabelText('Sessiz saat bitişi, dakika'), '00')
    fireEvent.click(c.getByRole('button', { name: 'Runner ayarlarını kaydet' }))
    await waitFor(() => expect(patches).toHaveLength(1))
    expect(patches[0]).toMatchObject({ debounceMinutes: 5, cacheTtlMinutes: 55, maxConcurrent: 1, dailyTokenCap: 500000, quietStart: '23:00', quietEnd: '07:00', workerModel: 'sonnet', triageModel: 'haiku' })
  })

  it('metrikler: iş başına token, önbellek isabeti, resumed/fresh, günlük kullanım/sınır', async () => {
    await mount()
    const m = within(await screen.findByLabelText('Runner metrikleri'))
    expect(m.getByText(/2\.990 \/ 2\.000\.000 token/)).toBeTruthy()
    expect(m.getByText('1.495')).toBeTruthy()
    expect(m.getByText('%68'.replace('%68', '68%'))).toBeTruthy()
    expect(m.getByText(/Sürdürülen: 575 token/)).toBeTruthy()
    expect(m.getByText(/Taze: 1\.150 token/)).toBeTruthy()
    expect(m.getByRole('img', { name: 'Günlük kullanım 2.990 / 2.000.000' })).toBeTruthy()
    expect(m.getByRole('img', { name: '2026-11-18: 2.990 token' })).toBeTruthy()
  })

  it('sınıra ulaşıldığında uyarı rozeti', async () => {
    metrics = { ...RUNNER_METRICS, today: { tokens: 2000000, cap: 2000000, capReached: true } }
    await mount()
    expect(await screen.findByText('Sınıra ulaşıldı')).toBeTruthy()
  })

  it('manuel temel ölçüm: elle giriş ve usage JSON içe aktarımı; karşılaştırma grafiği', async () => {
    await mount()
    const b = within(await screen.findByLabelText('Manuel temel ölçüm'))
    expect(b.getByText(/Runner %85 tasarruf sağlıyor/)).toBeTruthy()
    expect(b.getByRole('img', { name: 'Manuel iş başına token: 10000' })).toBeTruthy()
    expect(b.getByRole('img', { name: 'Runner iş başına token: 1495' })).toBeTruthy()
    expect(b.getByText(/Elle oturum · 2 iş · 20\.000 token/)).toBeTruthy()

    fireEvent.click(b.getByRole('button', { name: 'Ölçümü kaydet' }))
    expect(await b.findByText('Etiket gerekli.')).toBeTruthy()
    fireEvent.change(b.getByLabelText('Etiket'), { target: { value: 'Pazartesi' } })
    fireEvent.change(b.getByLabelText('İş sayısı'), { target: { value: '3' } })
    fireEvent.change(b.getByLabelText('Girdi token'), { target: { value: '1000' } })
    fireEvent.change(b.getByLabelText('Önbellek okuma'), { target: { value: '5000' } })
    fireEvent.click(b.getByRole('button', { name: 'Ölçümü kaydet' }))
    await waitFor(() => expect(baselines).toHaveLength(1))
    expect(baselines[0]).toMatchObject({ label: 'Pazartesi', items: 3, inputTokens: 1000, cacheReadTokens: 5000 })
    expect(baselines[0]).not.toHaveProperty('outputTokens')

    fireEvent.change(b.getByLabelText('Etiket'), { target: { value: 'İçe aktarım' } })
    fireEvent.change(b.getByLabelText('claude usage JSON (isteğe bağlı)'), { target: { value: '{"usage":{"input_tokens":1}}' } })
    fireEvent.click(b.getByRole('button', { name: 'Ölçümü kaydet' }))
    await waitFor(() => expect(baselines).toHaveLength(2))
    expect(baselines[1]).toMatchObject({ label: 'İçe aktarım', usageJson: '{"usage":{"input_tokens":1}}' })
  })

  it('veri yokken karşılaştırma açıklayıcı metin gösterir', async () => {
    metrics = { ...RUNNER_METRICS, comparison: { runnerTokensPerItem: null, manualTokensPerItem: null, savingsRatio: null }, baseline: { entries: [], items: 0, tokens: 0, tokensPerItem: null } }
    await mount()
    expect(await screen.findByText('Karşılaştırma için her iki tarafta veri gerekir.')).toBeTruthy()
  })
})
