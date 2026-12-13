import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
    server.use(http.get(`${B}/search`, () => HttpResponse.json({ items: [hit], total: 2000, counts: { question: 2000 }, capped: true, cappedTypes: ['question'] })))
    await mount('/ara?q=deneme')
    expect(await screen.findByText(COPY['search.capped'].replace('{n}', '2000'))).toBeTruthy()
    expect(screen.getByText(/2000\+ sonuç/)).toBeTruthy()
  })
  it('capped:false ama başka türde kesilme: toplam düz sayı, yalnız kesilen tür sekmesi "2000+"', async () => {
    const h2 = { ...hit, type: 'document', id: uid(13), key: 'D-1' }
    server.use(http.get(`${B}/search`, () => HttpResponse.json({ items: [hit, h2], total: 2, counts: { question: 2000, document: 1 }, capped: false, cappedTypes: ['question'] })))
    await mount('/ara?q=deneme&type=document')
    await screen.findByText(/2 sonuç/)
    expect(screen.queryByText(/2000\+ sonuç/)).toBeNull()
    const group = screen.getByRole('group', { name: 'Tür' })
    expect(within(group).getByText('2000+')).toBeTruthy()
    expect(within(group).getByText('1')).toBeTruthy()
  })
  it('capped:false iken uyarı yok', async () => {
    server.use(http.get(`${B}/search`, () => HttpResponse.json({ items: [hit], total: 1, counts: { question: 1 }, capped: false, cappedTypes: [] })))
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

describe('arşivle / arşivden çıkar sonrası önbellek (aynı sekme)', () => {
  it('sayfa yenilenmeden: proje listesi, ayrıntı ve sayaçlar yeniden okunur; afiş çıkar ve kalkar', async () => {
    let archived = false
    const rec = () => project(P1, { title: 'Sunucu Projesi', ...(archived ? { status: 'archived', archivedAt: AT } : {}) })
    const cur = () => ({ ...rec(), links: [] })
    server.use(
      http.get(`${B}/projects`, () => HttpResponse.json(page(archived ? [] : [cur()]))),
      http.get(`${B}/projects/${P1}`, () => HttpResponse.json(cur(), { headers: { ETag: `W/"${P1}:3"` } })),
      http.get(`${B}/projects/${P1}/archive-preview`, () => HttpResponse.json({ openQuestions: 0, pendingApprovals: 0, pendingSignatures: 0, activeClaims: 0 })),
      http.patch(`${B}/projects/${P1}`, async ({ request }) => {
        archived = ((await request.json()) as { status: string }).status === 'archived'
        return HttpResponse.json({ ...rec(), ...(archived ? { archiveCounts: { openQuestions: 0, pendingApprovals: 0, pendingSignatures: 0, activeClaims: 0 } } : {}) }, { headers: { ETag: `W/"${P1}:4"` } })
      }),
    )
    await mount(`/projeler/${P1}?t=ayarlar`)
    fireEvent.click(await screen.findByRole('button', { name: COPY['archive.action.archive'] }))
    const dialog = await screen.findByRole('dialog', { name: COPY['archive.confirm.title'] })
    const submit = within(dialog).getByRole('button', { name: COPY['archive.confirm.submit'] })
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false))
    const before = { list: calls('/projects').length, counters: calls('/counters').length }
    fireEvent.click(submit)
    const undo = await screen.findByRole('button', { name: COPY['archive.action.unarchive'] })
    await waitFor(() => expect(screen.queryByRole('button', { name: COPY['archive.action.archive'] })).toBeNull())
    expect(calls('/projects').length).toBeGreaterThan(before.list)
    expect(calls('/counters').length).toBeGreaterThan(before.counters)
    await waitFor(() => expect(document.activeElement).toBe(undo))
    fireEvent.click(undo)
    expect(await screen.findByRole('button', { name: COPY['archive.action.archive'] })).toBeTruthy()
    expect(screen.queryByRole('button', { name: COPY['archive.action.unarchive'] })).toBeNull()
  })
})

describe('arşivli proje, sunucu özeti yokken (kart ve liste)', () => {
  it('sayaçlar 0 diye çizilmez; etkin projenin sayaçları kalır', async () => {
    const SUM = { projectId: P1, phase: null, openIssues: 5, questions: 4, signatures: 0, approvals: 0, riskCount: 0, maxRisk: 0 }
    server.use(
      http.get(`${B}/projects`, ({ request }) =>
        HttpResponse.json(page(new URL(request.url).searchParams.get('includeArchived') === 'true' ? [project(P1, { title: 'Etkin Proje' }), project(P2, { title: 'Arşivdeki', key: 'AR', short: 'AR', status: 'archived', archivedAt: AT })] : [project(P1, { title: 'Etkin Proje' })])),
      ),
      http.get(`${B}/projects/summary`, () => HttpResponse.json({ items: [SUM] })),
    )
    await mount('/projeler?qk=archived')
    expect(await screen.findByText('Arşivdeki')).toBeTruthy()
    await waitFor(() => expect(screen.getAllByRole('group', { name: 'Sayaçlar' })).toHaveLength(1))
    expect(screen.getAllByText('Aktif faz yok')).toHaveLength(1)
    fireEvent.click(screen.getByRole('radio', { name: 'Liste' }))
    const row = (await screen.findByRole('link', { name: 'Arşivdeki' })).closest('tr')!
    expect(row.textContent).not.toMatch(/%0/)
    expect(row.textContent).toContain(COPY['archive.badge'])
    expect([...row.querySelectorAll('.loz')].map((e) => e.textContent)).toEqual([COPY['archive.badge']])
  })
})

describe('bildirim sekmesi sayacı', () => {
  it('okunmamış sayısı sunucu sayacından gelir, yüklenen sayfadan değil', async () => {
    server.use(
      http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 37 })),
      http.get(`${B}/notifications`, () => HttpResponse.json({ items: [notificationRec(uid(51), { title: 'Birinci sayfa' })], nextCursor: CUR, total: 200 })),
    )
    await mount('/bildirimler')
    await screen.findByText('Birinci sayfa')
    await waitFor(() => expect(screen.getByRole('tab', { name: /Liste/ }).textContent).toContain('37'))
  })
})
