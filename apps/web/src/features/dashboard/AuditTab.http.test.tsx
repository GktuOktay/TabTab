import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { QueryClient } from '@tanstack/react-query'
import { decodeCursor, encodeCursor } from '@tabtab/api-contract'
import { page, problemResponse, uid } from '../../test/fixtures'

const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

interface Row {
  seq: number
  at: string
  actor: string
  action: string
  recordType: string
  recordId: string
  summary: string
  result: 'ok' | 'denied'
  reason: string | null
  queuedAt?: string
}
const ACTIONS = ['signSpec', 'passGate', 'moveIssue']
const mk = (n: number): Row => ({
  seq: n,
  at: new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString(),
  actor: n % 2 ? 'ceo' : 'qa-engineer',
  action: ACTIONS[n % 3] ?? 'signSpec',
  recordType: 'issue',
  recordId: `rec-${n}`,
  summary: `Ozet ${n}`,
  result: n % 10 === 0 ? 'denied' : 'ok',
  reason: null,
})
const ALL: Row[] = Array.from({ length: 250 }, (_, i) => mk(i + 1)).reverse()

let data: Row[] = ALL
let calls: URL[] = []
let verifyCalls = 0
let delayMs = 0
let listFail = false
let page2Fail = false
let facetsFail = false
let verifyBody: () => Response = () => HttpResponse.json({ ok: true, checked: 250, lastAnchor: null, acceptedLosses: [] })

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  data = ALL
  calls = []
  verifyCalls = 0
  delayMs = 0
  listFail = false
  page2Fail = false
  facetsFail = false
  verifyBody = () => HttpResponse.json({ ok: true, checked: 250, lastAnchor: null, acceptedLosses: [] })
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/audit/verify`, async () => {
      verifyCalls++
      return verifyBody()
    }),
    http.get(`${B}/audit/facets`, () => (facetsFail ? problemResponse(500, 'internal') : HttpResponse.json({ actors: ['ceo', 'qa-engineer', ...Array.from({ length: 23 }, (_, i) => `ajan-${i + 1}`)], actions: ACTIONS }))),
    http.get(`${B}/audit`, async ({ request }) => {
      const url = new URL(request.url)
      calls.push(url)
      if (delayMs) await wait(delayMs)
      if (listFail) return problemResponse(500, 'internal')
      const sp = url.searchParams
      const cursor = sp.get('cursor')
      if (cursor && page2Fail) return problemResponse(500, 'internal')
      let rows = data
      const act = sp.get('action')
      if (act) rows = rows.filter((r) => act.split(',').includes(r.action))
      const q = sp.get('q')
      if (q) rows = rows.filter((r) => r.summary.includes(q))
      const limit = Number(sp.get('limit') ?? 100)
      const dec = cursor ? decodeCursor(cursor) : null
      const start = dec && dec.ok ? Number(dec.values[0]) : 0
      const items = rows.slice(start, start + limit)
      const next = start + limit < rows.length ? encodeCursor([start + limit], uid(1)) : null
      return HttpResponse.json({ items, nextCursor: next, total: rows.length })
    }),
  )
})

let qc: QueryClient
async function mount(path = '/ayarlar?t=denetim') {
  const { AuditTab } = await import('./AuditTab')
  const { createQueryClient } = await import('../../data/queryClient')
  const { QueryClientProvider } = await import('@tanstack/react-query')
  qc = createQueryClient()
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AuditTab />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const rowsOf = () => within(screen.getByRole('table', { name: 'Denetim kaydı' })).getAllByRole('row').length - 1

describe('denetim sekmesi (http): sunucu sayfaları', () => {
  it('ilk sayfa 100 satır, "Daha fazla yükle" imleçle ikinci sayfayı ekler; sayaç süzgeçli toplamı yazar', async () => {
    await mount()
    await screen.findByText(/Zincir doğrulandı \(250 kayıt\)/)
    await waitFor(() => expect(rowsOf()).toBe(100))
    expect(screen.getByText(/100 \/ 250 kayıt/)).toBeTruthy()
    expect(calls[0]?.searchParams.get('cursor')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla yükle' }))
    await waitFor(() => expect(rowsOf()).toBe(200))
    const sent = decodeCursor(calls.at(-1)?.searchParams.get('cursor') ?? '')
    expect(sent.ok && sent.values[0]).toBe(100)
    expect(calls.every((u) => u.pathname.endsWith('/audit'))).toBe(true)
  })

  it('5.000 kayıtta çalışır: ilk açılışta tek sayfa istenir, "Kayıt yok." çıkmaz, ikinci sayfa eklenir', async () => {
    data = Array.from({ length: 5000 }, (_, i) => mk(i + 1)).reverse()
    await mount()
    await waitFor(() => expect(rowsOf()).toBe(100))
    expect(screen.getByText(/100 \/ 5\.000 kayıt/)).toBeTruthy()
    expect(screen.queryByText('Kayıt yok.')).toBeNull()
    expect(calls).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla yükle' }))
    await waitFor(() => expect(rowsOf()).toBe(200))
  })

  it('süzgeç sunucuya gider, ilk sayfadan başlar; yeni sonuç gelene dek önceki satırlar kalır ("Kayıt yok." çıkmaz)', async () => {
    await mount('/ayarlar?t=denetim')
    await waitFor(() => expect(rowsOf()).toBe(100))
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla yükle' }))
    await waitFor(() => expect(rowsOf()).toBe(200))
    delayMs = 300
    fireEvent.click(screen.getByRole('button', { name: /^Eylem/ }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /signSpec/ }))
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('action')).toBe('signSpec'))
    expect(calls.at(-1)?.searchParams.get('cursor')).toBeNull()
    expect(rowsOf()).toBe(200)
    expect(screen.queryByText('Kayıt yok.')).toBeNull()
    const n = ALL.filter((r) => r.action === 'signSpec').length
    await waitFor(() => expect(screen.getByText(new RegExp(`${n} / ${n} kayıt`))).toBeTruthy())
    expect(rowsOf()).toBe(n)
  })

  it('arama: kırpılır, gecikmeli gider (tuş başına istek yok); 100 karakterden uzunsa kesilir ve söylenir; pencere notu yalnız aramada', async () => {
    await mount()
    await waitFor(() => expect(rowsOf()).toBe(100))
    expect(screen.queryByText(/son 50\.000/)).toBeNull()
    const n = calls.length
    const box = screen.getByRole('searchbox', { name: 'Denetim kaydında ara' })
    fireEvent.change(box, { target: { value: '  Ozet 2' } })
    fireEvent.change(box, { target: { value: '  Ozet 25  ' } })
    expect(calls.length).toBe(n)
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('q')).toBe('Ozet 25'))
    expect(calls.filter((u) => u.searchParams.has('q'))).toHaveLength(1)
    expect(screen.getByText(/son 50\.000/)).toBeTruthy()
    fireEvent.change(box, { target: { value: 'x'.repeat(130) } })
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('q')).toHaveLength(100))
    expect(screen.getByText(/en çok 100 karakter/i)).toBeTruthy()
    fireEvent.change(box, { target: { value: '   ' } })
    await waitFor(() => expect(screen.queryByText(/son 50\.000/)).toBeNull())
    await waitFor(() => expect(rowsOf()).toBe(100)) // süzgeçsiz sorgu önbellekten gelir
  })

  it('tarih süzgeci: bitiş günü yerel gün sonu (23:59:59.999), başlangıç yerel gün başı', async () => {
    await mount('/ayarlar?t=denetim&from=2026-11-02&to=2026-11-03')
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    const u = calls[0]!.searchParams
    expect(u.get('from')).toBe(new Date('2026-11-02T00:00:00').toISOString())
    expect(u.get('to')).toBe(new Date('2026-11-03T23:59:59.999').toISOString())
  })

  it('20\'den fazla aktör seçilemez: görünür gerekçe, istek 20 ile sınırlı', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => (i === 0 ? 'ceo' : `ajan-${i}`)).join(',')
    await mount(`/ayarlar?t=denetim&f.actor=${twenty}`)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    fireEvent.click(screen.getByRole('button', { name: /^Aktör \(/ }))
    const box = await screen.findByRole('checkbox', { name: /ajan-20/ })
    const n = calls.length
    fireEvent.click(box)
    expect(await screen.findByText(/En çok 20 aktör seçilebilir/)).toBeTruthy()
    await wait(50)
    expect(calls.length).toBe(n)
    expect(calls.at(-1)?.searchParams.get('actor')?.split(',')).toHaveLength(20)
  })
})

describe('denetim sekmesi (http): durumlar ayrı', () => {
  it('ilk yükleme: yükleniyor (status), "Kayıt yok." yok', async () => {
    delayMs = 300
    await mount()
    expect(screen.getByRole('status', { name: 'Denetim kaydı yükleniyor' })).toBeTruthy()
    expect(screen.queryByText('Kayıt yok.')).toBeNull()
    await waitFor(() => expect(rowsOf()).toBe(100))
  })

  it('500: "Denetim kaydı okunamadı." + Yeniden dene; asla "Kayıt yok."; yeniden denemek satırları getirir', async () => {
    listFail = true
    await mount()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Denetim kaydı okunamadı.')
    expect(alert.textContent).not.toContain('iç ayrıntı')
    expect(screen.queryByText('Kayıt yok.')).toBeNull()
    listFail = false
    fireEvent.click(within(alert).getByRole('button', { name: 'Yeniden dene' }))
    await waitFor(() => expect(rowsOf()).toBe(100))
    expect(screen.queryByText('Denetim kaydı okunamadı.')).toBeNull()
  })

  it('200 ve total 0: "Kayıt yok."', async () => {
    server.use(http.get(`${B}/audit`, () => HttpResponse.json(page([]))))
    await mount()
    expect(await screen.findByText('Kayıt yok.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sonraki sayfa hatası: yüklenen satırlar kalır, ayrı uyarı + Yeniden dene; düzelince ikinci sayfa gelir', async () => {
    page2Fail = true
    await mount()
    await waitFor(() => expect(rowsOf()).toBe(100))
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla yükle' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Sonraki kayıtlar yüklenemedi.')
    expect(alert.textContent).not.toContain('Denetim kaydı okunamadı.')
    expect(rowsOf()).toBe(100)
    page2Fail = false
    fireEvent.click(within(alert).getByRole('button', { name: 'Yeniden dene' }))
    await waitFor(() => expect(rowsOf()).toBe(200))
  })

  it('canlı yenileme yüklenen sayfaları daraltmaz', async () => {
    await mount()
    await waitFor(() => expect(rowsOf()).toBe(100))
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla yükle' }))
    await waitFor(() => expect(rowsOf()).toBe(200))
    const { invalidateData } = await import('../../data/live')
    await act(async () => {
      await invalidateData(qc)
    })
    await wait(100)
    expect(rowsOf()).toBe(200)
  })

  it('seçenekler gelmezse liste yine yüklenir', async () => {
    facetsFail = true
    await mount()
    await waitFor(() => expect(rowsOf()).toBe(100))
    expect(screen.getByRole('button', { name: /^Aktör/ })).toBeTruthy()
  })
})

describe('denetim sekmesi (http): zincir doğrulama satırı', () => {
  it('bekleyen -> tamam; süzgeç değişince doğrulama yeniden çalışmaz', async () => {
    await mount()
    expect(screen.getByText('Zincir doğrulanıyor…')).toBeTruthy()
    await screen.findByText(/Zincir doğrulandı \(250 kayıt\)/)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ozet 5' } })
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('q')).toBe('Ozet 5'))
    window.dispatchEvent(new Event('focus'))
    await wait(100)
    expect(verifyCalls).toBe(1)
  })

  it('kabul edilmiş kayıp: kapatılamaz not, Kanıtsız etiketi, etkisiz kabul; boşsa satır yok', async () => {
    const first = await mount()
    await screen.findByText(/Zincir doğrulandı/)
    expect(screen.queryByText(/Kabul edilmiş kayıp/)).toBeNull()
    first.unmount()
    verifyBody = () => HttpResponse.json({ ok: true, checked: 250, lastAnchor: null, acceptedLosses: [
      { at: '2026-12-10T10:00:00.000Z', fromSeq: 12, toSeq: 15, state: 'accepted', unproven: true },
      { at: '2026-12-11T10:00:00.000Z', fromSeq: 20, toSeq: 21, state: 'inactive', unproven: true },
      { at: '2026-12-12T10:00:00.000Z', fromSeq: 30, toSeq: 31, state: 'inactive', unproven: false },
      { at: '2026-12-13T10:00:00.000Z', fromSeq: 1, toSeq: 0, state: 'accepted', unproven: true },
    ] })
    await mount()
    const note = await screen.findByText('Kabul edilmiş kayıp: 10 Aralık 2026, #12–#15. Bunu siz yapmadıysanız inceleyin.')
    expect(screen.getByRole('list', { name: 'Kabul edilmiş kayıp' }).contains(note)).toBe(true)
    expect(screen.getAllByText('Kanıtsız')).toHaveLength(3)
    expect(screen.getByText('Kabul edilmiş kayıp: 13 Aralık 2026, #1 ve sonrası, kayıt sayısı bilinmiyor. Bunu siz yapmadıysanız inceleyin.')).toBeTruthy()
    expect(screen.getByText('Tamamlanmamış ya da geride kalmış kabul: 11 Aralık 2026 (etkisiz)')).toBeTruthy()
    expect(screen.getByText('Tamamlanmamış ya da geride kalmış kabul: 12 Aralık 2026 (etkisiz)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /kapat/i })).toBeNull()
  })

  it('yinelenen etkisiz kabuller tek satırda: sayı ve son tarih; kabul edilmiş ve kanıtsız olanlar ayrı kalır', async () => {
    const l = (day: number, state: string, unproven: boolean) => ({ at: `2026-12-${day}T10:00:00.000Z`, fromSeq: day, toSeq: day + 1, state, unproven })
    verifyBody = () => HttpResponse.json({ ok: true, checked: 250, lastAnchor: null, acceptedLosses: [l(10, 'inactive', false), l(12, 'inactive', false), l(11, 'inactive', false), l(13, 'inactive', true), l(14, 'inactive', true), l(15, 'accepted', false), l(16, 'accepted', true)] })
    await mount()
    expect(await screen.findByText('Tamamlanmamış ya da geride kalmış 3 kabul, sonuncusu 12 Aralık 2026 (etkisiz)')).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Kabul edilmiş kayıp' }).querySelectorAll('li')).toHaveLength(5)
    expect(screen.getAllByText('Kanıtsız')).toHaveLength(3)
    expect(screen.getAllByText(/^Kabul edilmiş kayıp: /)).toHaveLength(2)
  })

  it('bozuk zincir uyarısı ile "doğrulanamadı" (503) ayrıdır', async () => {
    verifyBody = () => HttpResponse.json({ ok: false, checked: 250, brokenAtSeq: 17, lastAnchor: null, acceptedLosses: [] })
    const first = await mount()
    expect((await screen.findByText(/Zincir uyuşmazlığı: #17 kaydında/)).closest('[role="alert"]')).toBeTruthy()
    first.unmount()
    verifyBody = () => problemResponse(503, 'verify_unavailable')
    await mount()
    expect(await screen.findByText('Doğrulama yapılamadı.')).toBeTruthy()
    expect(screen.queryByText(/uyuşmazlığı/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Doğrulamayı yeniden dene' })).toBeTruthy()
  })
})

describe('denetim sekmesi (http): kuyruk işareti (spec-0044 AC-13)', () => {
  it('işaretli satır "Eylem" hücresinde etiketi ve beyan zamanını gösterir; "Zaman" sunucu zamanıdır; işaretsiz satırda ikisi de yok', async () => {
    const at = '2026-12-20T09:30:00.000Z'
    const queuedAt = '2026-12-18T07:05:00.000Z'
    data = [{ ...mk(2), at, queuedAt }, mk(1)]
    await mount()
    await waitFor(() => expect(rowsOf()).toBe(2))
    const [, marked, plain] = within(screen.getByRole('table', { name: 'Denetim kaydı' })).getAllByRole('row')
    const { fullDate, timeOfDay } = await import('../../mocks/format')
    const when = `${fullDate(queuedAt)} ${timeOfDay(queuedAt)}`
    const cell = (row: HTMLElement, label: string) => row.querySelector<HTMLElement>(`td[data-label="${label}"]`)!

    const action = cell(marked!, 'Eylem')
    expect(action.textContent).toContain(mk(2).action)
    expect(within(action).getByText('Kuyruktan').getAttribute('aria-hidden')).toBe('true')
    expect(within(action).getByText('Kuyruktan gelen satır').className).toBe('sr-only')
    expect(within(action).getByText(`Ajanın beyanı: ${when}`).getAttribute('aria-hidden')).toBe('true')
    expect(within(action).getByText(`Ajanın beyan ettiği zaman: ${when}. Bu sunucu saati değildir.`).className).toBe('sr-only')
    expect(action.closest('.hide-sm')).toBeNull()
    expect(cell(marked!, 'Zaman').textContent).toBe(`${fullDate(at)} ${timeOfDay(at)}`)

    expect(cell(plain!, 'Eylem').textContent).toBe(mk(1).action)
    expect(plain!.textContent).not.toMatch(/Kuyruktan|Ajanın beyan/)
  })
})
