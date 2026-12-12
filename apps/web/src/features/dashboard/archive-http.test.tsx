import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, P1, P2, notificationRec, page, problemResponse, project, uid } from '../../test/fixtures'
import { COPY } from './copy'

const B = 'http://tabtab.test/api/v1'
const CUR = 'WyIyMDI2LTExLTAyVDEwOjAwOjAwLjAwMFoiLCAiMDFKOVozSzhNNlE0VzJUN1Y1WDFCMEM4RkoiXQ'
const P3 = '01J9Z3K8M6Q4W2T7V5X1B0C8DH'
const server = setupServer()
let urls: URL[] = []
beforeAll(() => {
  server.listen({ onUnhandledFrame: 'bypass' })
  server.events.on('request:start', ({ request }) => urls.push(new URL(request.url)))
})
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
  localStorage.clear()
})
beforeEach(() => {
  urls = []
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/*`, () => HttpResponse.json(page([]))),
  )
})
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 300)) })
async function mount(path: string) {
  const { AppTree } = await import('../../app/App')
  return render(createElement(MemoryRouter, { initialEntries: [path] }, createElement(AppTree)))
}
const calls = (path: string) => urls.filter((u) => u.pathname === `/api/v1${path}`)

describe('useProject http (AC-9, REQ-4)', () => {
  it('varsayılan listede olmayan arşivli proje id ile tek GET ile bulunur: afiş görünür', async () => {
    server.use(http.get(`${B}/projects/${P2}`, () => HttpResponse.json(project(P2, { title: 'Arşivdeki', status: 'archived', archivedAt: AT, links: [] }))))
    await mount(`/projeler/${P2}?t=ayarlar`)
    await waitFor(() => expect(screen.getAllByRole('status').some((s) => s.textContent?.includes(COPY['archive.banner']))).toBe(true))
    expect(screen.queryByRole('button', { name: COPY['archive.action.archive'] })).toBeNull()
    await settle()
    expect(calls(`/projects/${P2}`)).toHaveLength(1)
  })

  it('bilinmeyen proje 404: tek istek, döngü yok, bulunamadı sayfası', async () => {
    server.use(http.get(`${B}/projects/${P3}`, () => problemResponse(404, 'not_found')))
    await mount(`/projeler/${P3}`)
    await screen.findByRole('heading', { name: /bulunamadı/i })
    await settle()
    expect(calls(`/projects/${P3}`)).toHaveLength(1)
  })
})

describe('arşivli kayda bağlantı (AC-9, D-5)', () => {
  it('GET /refs archived:true: düz metin + archive.link.label, bağlantı yok', async () => {
    const Q = uid(11)
    const S = uid(12)
    server.use(http.get(`${B}/refs`, () => HttpResponse.json({ items: [
      { id: Q, key: 'Q-1', title: 'Arşivdeki soru', kind: 'question', projectId: P2, visibility: 'customer', archived: true },
      { id: S, key: 'Q-2', title: 'Açık soru', kind: 'question', projectId: P1, visibility: 'customer' },
    ] })))
    const { DataProvider } = await import('../../data')
    const { CauseChain } = await import('../questions/Panels')
    render(createElement(MemoryRouter, null, createElement(DataProvider, null, createElement(CauseChain, { from: [Q, S], to: [] }))))
    expect(await screen.findByText('Arşivdeki soru')).toBeTruthy()
    expect(screen.getByText(COPY['archive.link.label'])).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Q-1' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Q-2' })).toBeTruthy()
  })
})

describe('arama kesilmesi (REQ-13, K-5)', () => {
  const hit = { type: 'question', id: uid(11), key: 'Q-1', projectId: P1, title: 'Deneme', titleMarked: '[[Deneme]]', snippet: 'x', rank: 1, status: 'open', date: AT, parentId: null }
  it('capped:true iken search.capped ve "2000+" sayısı gösterilir', async () => {
    server.use(http.get(`${B}/search`, () => HttpResponse.json({ items: [hit], total: 2000, counts: { question: 2000 }, capped: true })))
    await mount('/ara?q=deneme')
    expect(await screen.findByText(COPY['search.capped'].replace('{n}', '2000'))).toBeTruthy()
    expect(screen.getByText(/2000\+ sonuç/)).toBeTruthy()
  })
  it('capped:false iken uyarı yok', async () => {
    server.use(http.get(`${B}/search`, () => HttpResponse.json({ items: [hit], total: 1, counts: { question: 1 }, capped: false })))
    await mount('/ara?q=deneme')
    await screen.findByText(/1 sonuç/)
    expect(screen.queryByText(/Çok sayıda eşleşme/)).toBeNull()
  })
})

describe('bildirim sayfası tek sayfa + "Daha fazla yükle" (REQ-13)', () => {
  it('ilk istek limit=100 ve imleçsiz; devamı imleçle istenir; limit=200 döngüsü yok', async () => {
    server.use(
      http.get(`${B}/notifications`, ({ request }) => {
        const u = new URL(request.url)
        return u.searchParams.get('cursor') === CUR
          ? HttpResponse.json({ items: [notificationRec(uid(52), { title: 'İkinci sayfa' })], nextCursor: null, total: 2 })
          : HttpResponse.json({ items: [notificationRec(uid(51), { title: 'Birinci sayfa' })], nextCursor: CUR, total: 2 })
      }),
    )
    await mount('/bildirimler')
    expect(await screen.findByText('Birinci sayfa')).toBeTruthy()
    const first = calls('/notifications')
    expect(first).toHaveLength(1)
    expect(first[0]!.searchParams.get('limit')).toBe('100')
    expect(first[0]!.searchParams.has('cursor')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla yükle' }))
    expect(await screen.findByText('İkinci sayfa')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Daha fazla yükle' })).toBeNull())
    expect(calls('/notifications').filter((u) => u.searchParams.get('limit') === '200')).toEqual([])
  })
})
