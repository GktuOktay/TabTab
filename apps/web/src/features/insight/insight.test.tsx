import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { DecisionTimelinePage } from './TimelinePage'
import { AgentScorecardPage } from './ScorecardPage'
import type { InsightApi, ScorecardT, TimelineItemT } from './insightApi'
import { fmtHours, fmtPct, inRange } from './insightLib'

const U = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const item = (over: Partial<TimelineItemT> = {}): TimelineItemT => ({
  id: U,
  key: 'SR-D1',
  title: 'SQLite kullanılacak',
  projectId: U,
  status: 'accepted',
  decidedAt: '2026-11-10T09:00:00.000Z',
  reason: 'Tek yazıcı yeter <b>kalın</b>',
  chosenLabel: 'SQLite',
  question: { id: U, key: 'SR-S1' },
  supersededBy: null,
  supersededAt: null,
  supersededReason: null,
  supersedes: null,
  specs: [{ id: U, key: 'SR-P1' }],
  ...over,
})
const score = (over: Partial<ScorecardT> = {}): ScorecardT => ({
  agentId: 'ba-1',
  displayName: 'Analist',
  paused: false,
  completedIssues: 4,
  avgCycleHours: 2.5,
  claims: { total: 5, released: 4, expired: 1, forced: 0 },
  questions: { asked: 3, answered: 2, avgAnswerHours: 0.5 },
  gates: { passed: 3, failed: 1, passRate: 0.75 },
  rejections: 1,
  // shortcut: spread ile; sözleşmeden `tokens` kalkınca bu satır silinir.
  ...{ tokens: null },
  ...over,
})
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })
const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{ui}</MemoryRouter>
  </QueryClientProvider>
)

beforeEach(() => useStore.getState().resetMock())

describe('insightLib', () => {
  it('biçimleme ve tarih aralığı', () => {
    expect(fmtHours(null)).toBe('-')
    expect(fmtHours(0.5)).toBe('30 dk')
    expect(fmtPct(0.75)).toBe('%75')
    expect(inRange('2026-11-10T09:00:00.000Z', '2026-11-10', '2026-11-10')).toBe(true)
    expect(inRange('2026-11-10T09:00:00.000Z', '2026-11-11', '')).toBe(false)
  })
})

describe('karar zaman çizelgesi (F-74)', () => {
  it('http: neden düz metin, bağlantılar çizilir; tarih süzgeci istemciye geçer', async () => {
    const timeline = vi.fn(() => ok({ items: [item()], total: 1 }))
    const api: InsightApi = { timeline, scorecards: () => ok({ days: 30, items: [] }) }
    render(wrap(<DecisionTimelinePage api={api} />))
    const li = await screen.findByRole('listitem', { name: 'SR-D1: SQLite kullanılacak' })
    expect(within(li).getByText(/Tek yazıcı yeter <b>kalın<\/b>/)).toBeTruthy() // HTML yorumlanmaz
    expect(within(li).getByRole('link', { name: 'SR-S1' }).getAttribute('href')).toBe(`/sorular/${U}`)
    expect(within(li).getByRole('link', { name: 'SR-P1' }).getAttribute('href')).toBe(`/specler/${U}`)
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-11-01' } })
    await waitFor(() => expect(timeline).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-11-01' })))
  })

  it('mock: kayıtlardan türetilir', async () => {
    render(wrap(<DecisionTimelinePage />))
    expect(await screen.findByRole('list', { name: 'Kararlar' })).toBeTruthy()
  })
})

describe('ajan karnesi (F-106)', () => {
  it('http: sayılar gösterilir; token alanı dolu gelse de gösterilmez (spec-0029 REQ-11)', async () => {
    const tokens = { runs: 3, inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }
    const scorecards = vi.fn(() => ok({ days: 30, items: [{ ...score(), ...{ tokens } }] }))
    render(wrap(<AgentScorecardPage api={{ timeline: () => ok({ items: [], total: 0 }), scorecards }} />))
    const card = await screen.findByRole('listitem', { name: 'Analist karnesi' })
    expect(within(card).getByText('2,5 sa')).toBeTruthy()
    expect(within(card).getByText('%75 (3/4)')).toBeTruthy()
    expect(card.textContent).not.toMatch(/token|çalışma/i)
    fireEvent.click(screen.getByRole('button', { name: 'Son 7 gün' }))
    await waitFor(() => expect(scorecards).toHaveBeenLastCalledWith(7))
  })
})
