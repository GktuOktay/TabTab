import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { P1, approvalRec, decision, issueSummary, page, project, question, specRec, uid } from '../test/fixtures'

/* ---------- A: envanter (statik) ---------- */

// Süzgeçsiz `useQuestions/useSpecs/useDecisions/useIssues/useNotifications()` ve `useRecords('<tür>')` çağıranları. http'de bunlar tüm
// listeyi (ardışık limit=200) çeker. Yalnız `*Mock*` adlı işlevler (DATA_SOURCE ile seçilen mock varyantları) ve `(!http)` ile kapatılanlar
// serbesttir; kalanı aşağıda yazılı gerekçeyle istisnadır. Yeni çağıran = ya düzelt ya gerekçeli istisna ekle.
const SOURCES = import.meta.glob<string>(['../**/*.ts', '../**/*.tsx', '!../**/*.test.*', '!../test/**'], { query: '?raw', import: 'default', eager: true })

const CALL = /\buse(?:Questions|Specs|Decisions|Issues|Notifications)\(([^)]*)\)|\buseRecords\(\s*'(?:questions|specs|decisions|issues|notifications)'\s*(?:,\s*([^)]*))?\)/g
const DEFN = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=\n]*)?=\s*(?:\([^)]*\)|\w+)?\s*=>/gm

function enclosing(src: string, at: number): string {
  let name = '(modül)'
  for (const m of src.slice(0, at).matchAll(DEFN)) name = m[1] ?? m[2] ?? name
  return name
}

function offenders(): string[] {
  const out = new Set<string>()
  for (const [path, src] of Object.entries(SOURCES)) {
    const file = path.replace('../', '')
    if (file === 'data/records.ts') continue // kanca tanımları
    for (const m of src.matchAll(CALL)) {
      const arg = (m[1] ?? m[2] ?? '').trim()
      if (arg.startsWith('!http') || arg === 'false') continue
      const fn = enclosing(src, m.index ?? 0)
      if (/Mock/.test(fn)) continue
      out.add(`${file}#${fn}`)
    }
  }
  return [...out].sort()
}

/** Gerekçeli istisnalar. T-5 dosya listesi dışındakiler "rapor" olarak işaretli: sahibi sonraki paket/spec. */
const EXCEPTIONS: Record<string, string> = {
  'features/dashboard/mocks.ts#useDashData': 'Yalnız usePanoMock, useMockOverview ve useMockNotificationData çağırır (mock veri kaynağı); http kancaları kullanmaz.',
  'features/dashboard/NotificationsPage.tsx#useHttpNotificationData': 'Bildirim sayfası bildirim listesinin kendisidir ve süzme/sıralama/sayfalama istemcide; bildirim için sunucu sayfa ucu (repo.notifications.page) yok, sunucu işi gerekir. 4.000 kayıt üstünde sayfa hata gösterir (nadir; okunmuşlar temizlenir). Açık madde.',
  'features/b3/DocsHttpPage.tsx#DocsHttpPage': 'Belge içi [[bağlantı]] çözücüsü (MarkdownView) eşzamanlı iş/spec listesi ister; anahtardan çözen sunucu ucu ve çözücü yeniden tasarımı gerekir. 4.000 iş/spec üstünde bu sayfa hata gösterir. Açık madde.',
  'app/NotificationHost.tsx#NotificationHost': 'Yalnız bildirim merkezi açıkken (enabled=ncOpen) bildirim/onay/spec listesi çeker; bildirim ve onay için sunucu sayfa ucu yok. 4.000 kayıt üstünde merkez hata gösterir. Açık madde.',
}

describe('süzgeçsiz tam liste kancası envanteri (AC-12)', () => {
  it('http kipinde tüm listeyi çeken her çağıran gerekçeli bir istisnadır; ListeCommandHost/browserNotify/Spec/Karar ayrıntısı yok', () => {
    const found = offenders()
    const unexplained = found.filter((k) => !(k in EXCEPTIONS))
    expect(unexplained).toEqual([])
    const stale = Object.keys(EXCEPTIONS).filter((k) => !found.includes(k))
    expect(stale).toEqual([])
    for (const reason of Object.values(EXCEPTIONS)) expect(reason.length).toBeGreaterThan(20)
  })
})

/* ---------- B: http kipinde ekranlar tam liste döngüsü başlatmaz ---------- */

const B = 'http://tabtab.test/api/v1'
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

const S1 = uid(31)
const D1 = uid(21)
const Q1 = uid(11)
const LISTS = ['questions', 'specs', 'decisions', 'issues', 'approvals', 'notifications', 'expectations']

beforeEach(() => {
  urls = []
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 1, approvals: 1, expectations: 1, notifications: 1 })),
    http.get(`${B}/specs/${S1}`, () => HttpResponse.json(specRec(S1), { headers: { ETag: `W/"${S1}:7"` } })),
    http.get(`${B}/specs/${S1}/versions/:n`, () => new HttpResponse(null, { status: 404 })),
    http.get(`${B}/decisions/${D1}`, () => HttpResponse.json(decision(D1, { sourceQuestionId: null }), { headers: { ETag: `W/"${D1}:1"` } })),
    http.get(`${B}/questions/${Q1}`, () => HttpResponse.json(question(Q1))),
    http.get(`${B}/questions`, () => HttpResponse.json(page([question(Q1)]))),
    http.get(`${B}/approvals`, () => HttpResponse.json(page([approvalRec(uid(41))]))),
    http.get(`${B}/issues`, () => HttpResponse.json(page([issueSummary(uid(1))]))),
    http.get(`${B}/*`, () => HttpResponse.json(page([]))),
  )
})

async function mount(path: string) {
  const { AppTree } = await import('../app/App')
  return render(createElement(MemoryRouter, { initialEntries: [path] }, createElement(AppTree)))
}

/** Liste uçlarına giden istekler (`/questions`, `/specs`...; tek kayıt `/specs/{id}` değil). */
const allCalls = (kind: string) => urls.filter((u) => u.pathname === `/api/v1/${kind}`)
/** Veri çeken liste istekleri; `limit=1` sayaç isteği (sol menü rozeti) sayılmaz. */
const listCalls = (kind: string) => allCalls(kind).filter((u) => Number(u.searchParams.get('limit') ?? '200') > 1)
const noLoop = () => {
  for (const k of LISTS) {
    expect(allCalls(k).filter((u) => u.searchParams.has('cursor'))).toEqual([])
    expect(listCalls(k).length).toBeLessThanOrEqual(1)
  }
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 300)) })

describe('http modu: ayrıntı sayfaları ve paletler tam liste çekmez (REQ-13)', () => {
  it('SpecDetailPage: soru/karar listesi hiç istenmez; iş adayları en çok tek sayfa', async () => {
    await mount(`/specler/${S1}`)
    await screen.findByText(/Açık bulgular/)
    await settle()
    expect(listCalls('questions')).toHaveLength(0)
    expect(listCalls('decisions')).toHaveLength(0)
    expect(listCalls('specs')).toHaveLength(0)
    noLoop()
  })

  it('DecisionDetailPage: spec/soru listesi hiç istenmez', async () => {
    await mount(`/kararlar/${D1}`)
    await screen.findByRole('heading', { name: 'Bağlam' })
    await settle()
    expect(listCalls('specs')).toHaveLength(0)
    expect(listCalls('questions')).toHaveLength(0)
    noLoop()
  })

  it('CommandHost: palet açılınca soru/spec/karar/iş listeleri çekilmez (arama sunucuya gider)', async () => {
    await mount('/')
    await screen.findByRole('main')
    await settle()
    const before = urls.length
    const { useOverlays } = await import('../app/overlays')
    act(() => useOverlays.getState().setPalette(true))
    await screen.findByRole('dialog')
    await settle()
    for (const k of ['questions', 'specs', 'decisions', 'issues']) expect(listCalls(k)).toHaveLength(0)
    expect(urls.length).toBeGreaterThanOrEqual(before)
    noLoop()
  })

  it('browserNotify: açıkken yalnız bekleyen (open/pending) tek sayfa ister, döngü yok', async () => {
    const { usePreferences } = await import('../app/preferences')
    usePreferences.getState().setBrowserNotify({ enabled: true })
    await mount('/')
    await waitFor(() => expect(listCalls('questions').length).toBeGreaterThan(0))
    await settle()
    const q = listCalls('questions')[0]
    expect(q?.searchParams.get('f.status')).toBe('open')
    expect(listCalls('approvals')[0]?.searchParams.get('f.status')).toBe('pending')
    noLoop()
  })
})
