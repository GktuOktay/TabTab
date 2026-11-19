import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, HASH, P1, page, project, uid } from '../../test/fixtures'

// Soğuk başlangıçta (lazy sayfa + MSW) 5 sn yetmeyebilir.
vi.setConfig({ testTimeout: 30_000 })

// B3 http modu ekranları (spec-0003 S-10): Belgeler (liste, düz metin, sürüm farkı, öneri kabulü), Mimari, genel arama.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const D1 = uid(71)
const G1 = uid(72)
const PR1 = uid(73)
const XSS = '# Başlık\n<script>window.__pwned = 1</script>\n<img src=x onerror="window.__pwned = 2">'
let acceptHeaders: Headers | undefined
let acceptCalls = 0
let patched: { headers: Headers; body: Record<string, unknown> } | undefined
let created: Record<string, unknown> | undefined

const doc = (over: Record<string, unknown> = {}) => ({ id: D1, key: 'SR-DOK1', title: 'Mimari notu', projectId: P1, visibility: 'internal', createdAt: AT, updatedAt: AT, rowVersion: 2, status: 'draft', kind: 'belge', book: '', parentId: null, format: 'markdown', versionN: 2, sourcePath: null, syncState: 'none', pendingProposals: 1, ...over })
const ver = (n: number, summary = '') => ({ n, format: 'markdown', bodyHash: HASH, summary, author: 'ceo', source: 'ui', createdAt: AT })
const prop = (recordType: string, recordId: string) => ({ id: PR1, recordType, recordId, baseVersion: 2, summary: 'şunu düzelt', status: 'pending', source: 'agent', by: 'writer-agent', at: AT, decidedAt: null, decidedVersion: null, stale: false, body: '<b>ajan metni</b>' })

beforeEach(() => {
  acceptHeaders = undefined
  acceptCalls = 0
  patched = undefined
  created = undefined
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([]))),
    // Kabuk diğer listeleri de ister (boş): bu testlerin konusu değil.
    ...['approvals', 'decisions', 'expectations', 'issues', 'questions', 'specs', 'audit'].map((r) => http.get(`${B}/${r}`, () => HttpResponse.json(page([])))),
    http.get(`${B}/agents`, () => HttpResponse.json([])),
    http.get(`${B}/projects/:id/:sub`, () => HttpResponse.json([])),
    http.get(`${B}/documents`, () => HttpResponse.json(page([doc()]))),
    http.get(`${B}/documents/${D1}`, () => HttpResponse.json({ ...doc(), body: XSS, bodyHash: HASH }, { headers: { ETag: `W/"${D1}:2"` } })),
    http.patch(`${B}/documents/${D1}`, async ({ request }) => {
      patched = { headers: request.headers, body: (await request.json()) as Record<string, unknown> }
      return HttpResponse.json({ ...doc({ rowVersion: 3, versionN: 3 }), body: String(patched.body.body), bodyHash: HASH }, { headers: { ETag: `W/"${D1}:3"` } })
    }),
    http.post(`${B}/documents`, async ({ request }) => {
      created = (await request.json()) as Record<string, unknown>
      return HttpResponse.json({ ...doc({ id: G1, key: 'SR-DOK9', title: String(created.title), rowVersion: 1, versionN: 1, kind: created.kind }), body: String(created.body), bodyHash: HASH }, { status: 201, headers: { ETag: `W/"${G1}:1"` } })
    }),
    http.get(`${B}/document-templates`, () => HttpResponse.json([{ id: 'adr', name: 'ADR (mimari karar)', kind: 'adr', description: 'd', title: 'ADR: karar başlığı', body: '# ADR: karar başlığı\n\n## Bağlam\n' }])),
    http.get(`${B}/documents/${D1}/backlinks`, () => HttpResponse.json([{ id: G1, key: 'SR-DOK7', title: 'Bağlanan belge', kind: 'plan', projectId: P1, label: 'SR-DOK1' }])),
    http.get(`${B}/documents/${D1}/versions`, () => HttpResponse.json([ver(1), ver(2, 'düzeltme')])),
    http.get(`${B}/documents/${D1}/diff`, () => HttpResponse.json({ from: 1, to: 2, lines: [{ op: 'eq', text: 'ortak' }, { op: 'del', text: 'eski satır' }, { op: 'add', text: 'yeni satır' }], added: 1, removed: 1 })),
    http.get(`${B}/documents/${D1}/proposals`, () => HttpResponse.json([prop('document', D1)])),
    http.post(`${B}/documents/${D1}/proposals/${PR1}\\:accept`, ({ request }) => {
      acceptHeaders = request.headers
      acceptCalls++
      return HttpResponse.json({ ...doc({ rowVersion: 3, versionN: 3, pendingProposals: 0 }), body: 'kabul', bodyHash: HASH }, { headers: { ETag: `W/"${D1}:3"` } })
    }),
    http.get(`${B}/diagrams`, () => HttpResponse.json(page([{ id: G1, key: 'SR-DGM1', title: 'Akış', projectId: P1, visibility: 'internal', createdAt: AT, updatedAt: AT, rowVersion: 1, versionN: 2, nodeCount: 2, pendingProposals: 1 }]))),
    http.get(`${B}/diagrams/${G1}`, () =>
      HttpResponse.json({
        id: G1,
        key: 'SR-DGM1',
        title: 'Akış',
        projectId: P1,
        visibility: 'internal',
        createdAt: AT,
        updatedAt: AT,
        rowVersion: 1,
        versionN: 2,
        nodeCount: 2,
        pendingProposals: 1,
        bodyHash: HASH,
        body: { nodes: [{ id: 'a', label: 'Başla', kind: 'süreç', status: 'done', x: 0, y: 0 }, { id: 'b', label: 'Bitir', kind: 'karar', status: null, x: 5, y: 5 }], edges: [{ id: 'e1', source: 'a', target: 'b' }], steps: [] },
      }),
    ),
    http.get(`${B}/diagrams/${G1}/versions`, () => HttpResponse.json([ver(1), ver(2, 'düğüm eklendi')].map((v) => ({ n: v.n, bodyHash: v.bodyHash, summary: v.summary, author: v.author, source: v.source, createdAt: v.createdAt })))),
    http.get(`${B}/diagrams/${G1}/diff`, () => HttpResponse.json({ from: 1, to: 2, nodes: { added: ['c'], removed: [], changed: ['b'] }, edges: { added: [], removed: [], changed: [] } })),
    http.get(`${B}/diagrams/${G1}/proposals`, () => HttpResponse.json([prop('diagram', G1)])),
    http.get(`${B}/search`, ({ request }) => {
      const q = new URL(request.url).searchParams.get('q')
      return HttpResponse.json({ items: q === 'zebra' ? [{ type: 'document', id: D1, key: 'SR-DOK1', projectId: P1, title: 'Zebra belgesi', titleMarked: '[[Zebra]] belgesi', snippet: '[[zebra]]', rank: -1, status: 'draft', date: AT, parentId: null }] : [], total: 1, counts: { document: q === 'zebra' ? 1 : 0 } })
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

describe('Belgeler (http)', () => {
  it('liste sunucudan gelir; belge açılınca gövde süzülmüş markdown olarak çizilir (script/img/olay yok)', async () => {
    const { container } = await mount('/belgeler')
    expect(await screen.findByText('Mimari notu')).toBeTruthy()
    expect(screen.getByText('SR-DOK1')).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: /Mimari notu/ }))
    const body = await screen.findByTestId('doc-body')
    expect(await within(body).findByRole('heading', { name: 'Başlık' })).toBeTruthy()
    expect(body.querySelector('script, img, iframe')).toBeNull()
    expect(body.innerHTML).not.toMatch(/onerror|<script/)
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
    expect(container.querySelector('.b3-body')).toBeNull()
    expect(screen.getByRole('button', { name: 'Düzenle' })).toBeTruthy()
  })

  it('Geri bağlantılar sekmesi: sunucudaki bağlayan belgeler listelenir', async () => {
    await mount(`/belgeler/${D1}`)
    fireEvent.click(await screen.findByRole('tab', { name: /Geri bağlantılar/ }))
    const list = await screen.findByRole('list', { name: 'Geri bağlantılar' })
    expect(within(list).getByRole('link', { name: /Bağlanan belge/ }).getAttribute('href')).toBe(`/belgeler/${G1}`)
  })

  it('Düzenle: markdown modunda değişiklik "yeni sürüm olarak kaydet" ile If-Match + PATCH gider', async () => {
    await mount(`/belgeler/${D1}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Düzenle' }))
    const save = await screen.findByRole('button', { name: 'Yeni sürüm olarak kaydet' })
    expect((save as HTMLButtonElement).disabled).toBe(true) // değişiklik yok
    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }))
    const ta = await screen.findByLabelText('Markdown metni')
    fireEvent.change(ta, { target: { value: '# Yeni\n\nbkz [[SR-DOK7]]\n\n```mermaid\nflowchart LR\n  A --> B\n```\n' } })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Yeni sürüm olarak kaydet' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.change(screen.getByLabelText('Değişiklik notu'), { target: { value: 'bağ eklendi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Yeni sürüm olarak kaydet' }))
    await waitFor(() => expect(patched).toBeTruthy())
    expect(patched!.headers.get('if-match')).toBe(`W/"${D1}:2"`)
    expect(patched!.body).toEqual({ body: '# Yeni\n\nbkz [[SR-DOK7]]\n\n```mermaid\nflowchart LR\n  A --> B\n```\n', summary: 'bağ eklendi' })
  })

  it('Yeni belge: şablon seçilince başlık ve gövde şablondan gelir, tür şablondan', async () => {
    await mount('/belgeler')
    fireEvent.click(await screen.findByRole('button', { name: /Yeni belge/ }))
    const sel = await screen.findByRole('combobox', { name: 'Şablon' })
    await waitFor(() => expect(within(sel).getByRole('option', { name: 'ADR (mimari karar)' })).toBeTruthy())
    fireEvent.change(sel, { target: { value: 'adr' } })
    expect((screen.getByLabelText('Belge başlığı') as HTMLInputElement).value).toBe('ADR: karar başlığı')
    fireEvent.click(within(screen.getByRole('form', { name: 'Yeni belge' })).getByRole('button', { name: 'Oluştur' }))
    await waitFor(() => expect(created).toBeTruthy())
    expect(created).toMatchObject({ title: 'ADR: karar başlığı', kind: 'adr', body: '# ADR: karar başlığı\n\n## Bağlam\n' })
  })

  it('Sürümler sekmesi: sürüm listesi ve iki sürüm arası satır farkı', async () => {
    await mount(`/belgeler/${D1}`)
    fireEvent.click(await screen.findByRole('tab', { name: /Sürümler/ }))
    expect(await screen.findByText('düzeltme')).toBeTruthy()
    const diff = await screen.findByRole('group', { name: 'Sürüm farkı' })
    await waitFor(() => expect(within(diff).getByText(/eski satır/)).toBeTruthy())
    expect(within(diff).getByText(/yeni satır/).className).toBe('add')
    expect(within(diff).getByText(/eski satır/).className).toBe('del')
    expect(screen.getByText(/\+1 \/ −1 satır/)).toBeTruthy()
  })

  it('Öneriler sekmesi: ajan metni düz metin; kabul If-Match ile gider', async () => {
    const { container } = await mount(`/belgeler/${D1}`)
    fireEvent.click(await screen.findByRole('tab', { name: /Öneriler/ }))
    const text = await screen.findByLabelText('Önerilen metin')
    expect(text.textContent).toBe('<b>ajan metni</b>')
    expect(container.querySelector('.b3-prop b')?.textContent).toBe('writer-agent')
    expect(container.querySelector('.b3-prop pre b')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Kabul et/ }))
    await waitFor(() => expect(acceptCalls).toBe(1))
    expect(acceptHeaders?.get('if-match')).toBe(`W/"${D1}:2"`)
  })
})

describe('Mimari (http)', () => {
  it('diyagram listesi; seçilince tuval ve sürüm farkı (yapısal)', async () => {
    await mount('/mimari')
    fireEvent.click(await screen.findByRole('link', { name: /Akış/ }))
    expect(await screen.findByRole('group', { name: /Akış: 2 düğüm, 1 kenar/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /Sürümler/ }))
    const diff = await screen.findByTestId('diagram-diff')
    expect(diff.textContent).toContain('Eklenen düğüm: c')
    expect(diff.textContent).toContain('Değişen düğüm: b')
  })
})

describe('Genel arama (komut paleti, http)', () => {
  it('yazılan metin sunucu aramasına gider; sonuç palette görünür ve belgeye götürür', async () => {
    await mount('/')
    await screen.findByRole('button', { name: 'Hesap CEO' }) // kabuk (kısayol dinleyicisi) açılmadan tuş gönderilmez
    fireEvent.keyDown(document, { key: 'k', metaKey: true })
    const input = await screen.findByRole('combobox', { name: 'Komut ara' })
    fireEvent.change(input, { target: { value: 'zebra' } })
    expect(await screen.findByRole('option', { name: /SR-DOK1 · Zebra belgesi/ })).toBeTruthy()
    // sonuç yok: sunucu sonucu eklenmez
    fireEvent.change(input, { target: { value: 'yokboyle' } })
    await waitFor(() => expect(screen.queryByRole('option', { name: /Zebra belgesi/ })).toBeNull())
  })
})
