import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { emptyFilter } from '../../ui'
import { ReportsPage } from '../specs/ReportsPage'
import { reportParams } from '../specs/reportParams'
import { DigestCard } from './DigestCard'
import { DigestPage } from './DigestPage'
import { GenerateDigestButton } from './GenerateDigestButton'
import type { DigestApi, DigestDataT, DigestViewT, ThisWeekT } from './digestApi'

const U = (n: number): string => `01J9Z3K8M6Q4W2T7V5X1B0C8D${'0123456789ABCDEFGHJKMNPQRSTVWXYZ'[n]}`
const P = U(1)
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })
const wrap = (ui: React.ReactNode, path = '/') => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
  </QueryClientProvider>
)

const thisWeek = (over: Partial<ThisWeekT> = {}): ThisWeekT => ({
  week: '2026-W47',
  from: '2026-11-15T21:00:00.000Z',
  to: '2026-11-22T21:00:00.000Z',
  counts: { completed: 7, decisions: 2, signedSpecs: 1, deliveries: 1, waiting: 4 },
  latest: { id: U(9), key: 'HO-2026-W46', week: '2026-W46', createdAt: '2026-11-16T05:00:00.000Z' },
  ...over,
})

const data = (over: Partial<DigestDataT> = {}): DigestDataT => ({
  version: 1,
  week: '2026-W47',
  timezone: 'Europe/Istanbul',
  from: '2026-11-15T21:00:00.000Z',
  to: '2026-11-22T21:00:00.000Z',
  generatedAt: '2026-11-23T05:00:00.000Z',
  partial: false,
  projects: [{ id: P, code: 'SR', title: 'Sosyal' }],
  completed: { total: 2, groups: [{ projectId: P, count: 2, items: [{ id: U(2), key: 'SR-1', title: 'Giriş ekranı', doneAt: '2026-11-17T09:00:00.000Z' }, { id: U(3), key: 'SR-2', title: 'Çıkış', doneAt: '2026-11-18T09:00:00.000Z' }] }] },
  deliveries: [{ id: U(4), key: 'SR-DL1', title: 'Sürüm 1', projectId: P, version: '1.0.0', deliveredAt: '2026-11-19T09:00:00.000Z' }],
  decisions: [{ id: U(5), key: 'SR-D1', title: 'SQLite', projectId: P, decidedAt: '2026-11-17T09:00:00.000Z' }],
  signedSpecs: [{ id: U(6), key: 'SR-P1', title: 'Giriş spec', projectId: P, signedAt: '2026-11-17T10:00:00.000Z' }],
  waiting: { questions: { count: 3, oldest: { id: U(7), key: 'SR-S1', title: 'Hangi DB?', projectId: P, createdAt: '2026-11-10T09:00:00.000Z' } }, approvals: { count: 1, signatures: 1, oldest: null } },
  stuck: [{ id: U(8), key: 'SR-3', title: 'Engelli iş', projectId: P, reason: 'blocked', since: '2026-11-12T09:00:00.000Z', days: 6 }],
  risks: [{ id: U(10), key: 'SR-R1', title: 'Takvim riski', projectId: P, change: 'new', status: 'open', score: 20, level: 'high' }],
  agents: [{ agentId: 'ba-1', displayName: 'Analist', completed: 2, questionsAsked: 1, tokens: { runs: 3, inputTokens: 1000, outputTokens: 500 } }],
  nextWeek: { from: '2026-11-22T21:00:00.000Z', to: '2026-11-29T21:00:00.000Z', overdue: 2, issues: [{ id: U(11), key: 'SR-4', title: 'Gelecek iş', projectId: P, due: '2026-11-25' }] },
  ...over,
})

const view = (d: DigestDataT = data(), status: 'read' | 'unread' = 'unread'): DigestViewT => ({
  report: { id: U(9), key: 'HO-2026-W47', title: 'Haftalık özet 2026-W47', projectId: P, phaseId: null, visibility: 'internal', createdAt: d.generatedAt, updatedAt: d.generatedAt, rowVersion: 1, status, authorId: 'system:digest', body: '# x', attachments: [], kind: 'haftalik_ozet', period: '2026-W47' } as unknown as DigestViewT['report'],
  data: d,
})

const api = (over: Partial<DigestApi> = {}): DigestApi => ({
  thisWeek: () => ok(thisWeek()),
  get: () => ok(view()),
  generate: () => ok({ created: true, refreshed: false, report: view().report }),
  ...over,
})

beforeEach(() => useStore.getState().resetMock())

describe('Pano kartı "Bu hafta"', () => {
  it('canlı sayılar ve son özete bağlantı', async () => {
    render(wrap(<DigestCard api={api()} />))
    const dl = await screen.findByLabelText('Bu haftanın sayıları')
    expect(within(dl).getByText('Biten iş').nextSibling?.textContent).toBe('7')
    expect(within(dl).getByText('Verilen karar').nextSibling?.textContent).toBe('2')
    expect(within(dl).getByText('Bekleyen').nextSibling?.textContent).toBe('4')
    expect(screen.getByRole('heading', { name: 'Bu hafta' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Son haftalık özet: 2026-W46/ }).getAttribute('href')).toBe(`/raporlar/haftalik/${U(9)}`)
  })

  it('özet yoksa Raporlar süzgecine bağlanır; hata Panoyu bozmaz (kart çizilmez)', async () => {
    const { unmount } = render(wrap(<DigestCard api={api({ thisWeek: () => ok(thisWeek({ latest: null })) })} />))
    expect((await screen.findByRole('link', { name: 'Haftalık özetler' })).getAttribute('href')).toBe('/raporlar?k=haftalik')
    unmount()
    const fail = vi.fn(() => Promise.resolve({ ok: false as const, code: 'x', reason: 'bozuk', status: 500 }))
    const { container } = render(wrap(<DigestCard api={api({ thisWeek: fail as never })} />))
    await waitFor(() => expect(fail).toHaveBeenCalled())
    await waitFor(() => expect(container.querySelector('.dg-card')).toBeNull())
  })
})

describe('haftalık özet sayfası', () => {
  const renderPage = (a: DigestApi) =>
    render(wrap(<Routes><Route path="/raporlar/haftalik/:id" element={<DigestPage api={a} />} /></Routes>, `/raporlar/haftalik/${U(9)}`))

  it('bölümler, sayılar ve kayıt bağlantıları', async () => {
    renderPage(api())
    expect(await screen.findByRole('heading', { name: /Tamamlanan işler/ })).toBeTruthy()
    for (const h of ['Teslimler', 'Verilen kararlar', "İmzalanan spec'ler", 'Bekleyen sorular ve onaylar', 'Takılan ve engelli işler', 'Risk değişimleri', 'Ajan özeti', 'Gelecek hafta']) {
      expect(screen.getByRole('heading', { name: new RegExp(h) })).toBeTruthy()
    }
    const done = screen.getByRole('region', { name: /Tamamlanan işler/ })
    expect(within(done).getByRole('link', { name: 'SR-1' }).getAttribute('href')).toBe(`/isler/${U(2)}`)
    expect(within(done).getByText('Giriş ekranı')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'SR-D1' }).getAttribute('href')).toBe(`/kararlar/${U(5)}`)
    expect(screen.getByRole('link', { name: 'SR-P1' }).getAttribute('href')).toBe(`/specler/${U(6)}`)
    expect(screen.getByRole('link', { name: 'SR-S1' }).getAttribute('href')).toBe(`/sorular/${U(7)}`)
    expect(screen.getByText(/engelli 6 gün/)).toBeTruthy()
    expect(screen.getByText(/1500 token \(3 çalışma\)/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Vadesi geçmiş açık iş: 2' })).toBeTruthy()
    expect(screen.getByText(/2026-W47, Europe\/Istanbul/)).toBeTruthy()
  })

  it('token bilgisi olmayan özet token satırı olmadan açılır (spec-0029 REQ-11)', async () => {
    const d = data()
    renderPage(api({ get: () => ok(view({ ...d, agents: d.agents.map((a) => ({ ...a, tokens: undefined })) })) }))
    const agents = await screen.findByRole('region', { name: /Ajan özeti/ })
    expect(within(agents).getByText('Analist')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/token/i)
  })

  it('boş hafta: bölüm başına boş durum metni; kısmi özet etiketi', async () => {
    const empty = data({ partial: true, completed: { total: 0, groups: [] }, deliveries: [], decisions: [], signedSpecs: [], stuck: [], risks: [], agents: [], nextWeek: { from: '', to: '', overdue: 0, issues: [] } } as Partial<DigestDataT>)
    renderPage(api({ get: () => ok(view(empty)) }))
    expect(await screen.findByText('Bu hafta biten iş yok.')).toBeTruthy()
    expect(screen.getByText('Bu hafta karar verilmedi.')).toBeTruthy()
    expect(screen.getByText(/hafta bitmeden üretildi/)).toBeTruthy()
  })

  it('hata: uyarı gösterilir', async () => {
    renderPage(api({ get: () => Promise.resolve({ ok: false as const, code: 'not_found', reason: 'Özet yok', status: 404 }) as never }))
    expect((await screen.findByRole('alert')).textContent).toContain('Özet yok')
  })
})

describe('Raporlar sayfası: Haftalık özet süzgeci', () => {
  it('sunucu parametresi f.kind; adres ?k=haftalik yalnız özet kayıtlarını (mock) bırakır ve satır özet sayfasına gider', async () => {
    expect(reportParams(emptyFilter(), null, [], false, true)).toMatchObject({ 'f.kind': 'haftalik_ozet' })
    expect(reportParams(emptyFilter(), null, [], false)['f.kind']).toBeUndefined()

    const base = useStore.getState().reports[0]!
    useStore.setState((s) => ({ reports: [...s.reports, { ...base, id: 'rp-digest', key: 'HO-2026-W47', title: 'Haftalık özet 2026-W47', kind: 'haftalik_ozet', period: '2026-W47', status: 'unread' }] }))
    render(
      <MemoryRouter initialEntries={['/raporlar?k=haftalik']}>
        <Routes>
          <Route path="/raporlar" element={<ReportsPage />} />
          <Route path="/raporlar/haftalik/:id" element={<div>ÖZET SAYFASI</div>} />
        </Routes>
      </MemoryRouter>,
    )
    const toggle = screen.getByRole('button', { name: 'Haftalık özet' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Haftalık özet 2026-W47')).toBeTruthy()
    expect(screen.queryByText('SRI-42 QA raporu')).toBeNull()
    // Mock modda "Şimdi oluştur" yoktur (özet sunucuda üretilir).
    expect(screen.queryByRole('button', { name: /Şimdi oluştur/ })).toBeNull()
    fireEvent.click(screen.getByText('Haftalık özet 2026-W47'))
    expect(await screen.findByText('ÖZET SAYFASI')).toBeTruthy()
  })
})

describe('Şimdi oluştur', () => {
  it('haftayı yenileyerek üretir ve özet sayfasına gider', async () => {
    const generate = vi.fn(() => ok({ created: true, refreshed: false, report: view().report }))
    render(
      wrap(
        <Routes>
          <Route path="/raporlar" element={<GenerateDigestButton api={api({ generate })} />} />
          <Route path="/raporlar/haftalik/:id" element={<div>ÖZET SAYFASI</div>} />
        </Routes>,
        '/raporlar',
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: /Şimdi oluştur/ }))
    expect(await screen.findByText('ÖZET SAYFASI')).toBeTruthy()
    expect(generate).toHaveBeenCalledWith({ refresh: true })
  })
})
