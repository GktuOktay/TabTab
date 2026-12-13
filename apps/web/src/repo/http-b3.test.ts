import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { createHttpRepo, dataUrlToBlob } from './http'
import { createCsrfStore } from './http-client'
import { messageFor } from './messages'
import { AT, HASH, P1, page, problem, project, uid } from '../test/fixtures'

// B3 HttpRepo (spec-0003 S-10): belge/diyagram/arama modülleri, sürüm farkı, öneri kararı, logo multipart yükleme.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  sessionStorage.clear()
})
afterAll(() => server.close())

const make = () => {
  const repo = createHttpRepo({ baseUrl: B, csrf: createCsrfStore() })
  repo.client.csrf.set('csrf-token-0123456789')
  return repo
}
const D1 = uid(71)
const G1 = uid(72)
const PR1 = uid(73)

const doc = (over: Record<string, unknown> = {}) => ({
  id: D1,
  key: 'SR-DOK1',
  title: 'Mimari notu',
  projectId: P1,
  visibility: 'internal',
  createdAt: AT,
  updatedAt: AT,
  rowVersion: 2,
  status: 'draft',
  kind: 'belge',
  book: '',
  parentId: null,
  format: 'markdown',
  versionN: 2,
  sourcePath: null,
  syncState: 'none',
  pendingProposals: 1,
  ...over,
})
const summary = ({ ...d }: Record<string, unknown> = {}) => doc(d)
const diagram = (over: Record<string, unknown> = {}) => ({
  id: G1,
  key: 'SR-DGM1',
  title: 'Akış',
  projectId: P1,
  visibility: 'internal',
  createdAt: AT,
  updatedAt: AT,
  rowVersion: 1,
  versionN: 1,
  nodeCount: 2,
  pendingProposals: 0,
  ...over,
})
const proposal = (over: Record<string, unknown> = {}) => ({ id: PR1, recordType: 'document', recordId: D1, baseVersion: 2, summary: 'düzelt', status: 'pending', source: 'agent', by: 'writer', at: AT, decidedAt: null, decidedVersion: null, stale: false, body: '# yeni', ...over })

describe('belgeler', () => {
  it('list: sayfalar toplanır, özet alanları eşlenir; get gövde ve hash taşır', async () => {
    server.use(
      http.get(`${B}/documents`, () => HttpResponse.json(page([summary()]))),
      http.get(`${B}/documents/${D1}`, () => HttpResponse.json({ ...doc(), body: '# Başlık', bodyHash: HASH }, { headers: { ETag: `W/"${D1}:2"` } })),
    )
    const repo = make()
    const l = await repo.docs.list()
    expect(l.ok && l.data).toEqual([expect.objectContaining({ id: D1, key: 'SR-DOK1', kind: 'belge', versionN: 2, pendingProposals: 1, syncState: 'none' })])
    expect(l.ok && 'body' in l.data[0]!).toBe(false)
    const g = await repo.docs.get(D1)
    expect(g.ok && [g.data.body, g.data.bodyHash]).toEqual(['# Başlık', HASH])
  })

  it('versions: en yeni üstte; diff sorgusu from/to taşır ve şema doğrulanır', async () => {
    let q = ''
    server.use(
      http.get(`${B}/documents/${D1}/versions`, () => HttpResponse.json([{ n: 1, format: 'markdown', bodyHash: HASH, summary: '', author: 'ceo', source: 'ui', createdAt: AT }, { n: 2, format: 'markdown', bodyHash: HASH, summary: 'düzeltme', author: 'ceo', source: 'ui', createdAt: AT }])),
      http.get(`${B}/documents/${D1}/diff`, ({ request }) => {
        q = new URL(request.url).search
        return HttpResponse.json({ from: 1, to: 2, lines: [{ op: 'del', text: 'a' }, { op: 'add', text: 'b' }], added: 1, removed: 1 })
      }),
    )
    const repo = make()
    const v = await repo.docs.versions(D1)
    expect(v.ok && v.data.map((x) => x.n)).toEqual([2, 1])
    const d = await repo.docs.diff(D1, 1, 2)
    expect(q).toBe('?from=1&to=2')
    expect(d.ok && d.data.lines).toEqual([{ op: 'del', text: 'a' }, { op: 'add', text: 'b' }])
    server.use(http.get(`${B}/documents/${D1}/diff`, () => HttpResponse.json({ from: 1, to: 2, lines: [{ op: 'x', text: 'a' }], added: 0, removed: 0 })))
    expect(await repo.docs.diff(D1, 1, 2)).toMatchObject({ ok: false, code: 'bad_response' })
  })

  it('update: If-Match + yalnız verilen alanlar; öneri kabulü If-Match ile, ret onsuz; 409 hatası Türkçe', async () => {
    let patchBody: unknown
    let patchIfMatch: string | null = null
    let acceptIfMatch: string | null = null
    let rejectHeaders: Headers | undefined
    server.use(
      http.get(`${B}/documents/${D1}`, () => HttpResponse.json({ ...doc(), body: 'x', bodyHash: HASH }, { headers: { ETag: `W/"${D1}:2"` } })),
      http.patch(`${B}/documents/${D1}`, async ({ request }) => {
        patchIfMatch = request.headers.get('if-match')
        patchBody = await request.json()
        return HttpResponse.json({ ...doc({ rowVersion: 3, versionN: 3 }), body: 'yeni', bodyHash: HASH }, { headers: { ETag: `W/"${D1}:3"` } })
      }),
      http.post(`${B}/documents/${D1}/proposals/${PR1}\\:accept`, ({ request }) => {
        acceptIfMatch = request.headers.get('if-match')
        return HttpResponse.json({ ...doc({ rowVersion: 4, versionN: 4 }), body: 'z', bodyHash: HASH }, { headers: { ETag: `W/"${D1}:4"` } })
      }),
      http.post(`${B}/documents/${D1}/proposals/${PR1}\\:reject`, ({ request }) => {
        rejectHeaders = request.headers
        return HttpResponse.json(proposal({ status: 'rejected' }))
      }),
    )
    const repo = make()
    const u = await repo.docs.update(D1, { body: 'yeni', summary: 'not' })
    expect(u.ok && u.data.versionN).toBe(3)
    expect(patchIfMatch).toBe(`W/"${D1}:2"`)
    expect(patchBody).toEqual({ body: 'yeni', summary: 'not' })
    expect((await repo.docs.decide(D1, PR1, 'accept')).ok).toBe(true)
    expect(acceptIfMatch).toBe(`W/"${D1}:3"`)
    expect((await repo.docs.decide(D1, PR1, 'reject')).ok).toBe(true)
    expect(rejectHeaders?.get('if-match')).toBeNull()
    server.use(http.post(`${B}/documents/${D1}/proposals/${PR1}\\:accept`, () => HttpResponse.json(problem(409, 'version_conflict'), { status: 409 })))
    const bad = await repo.docs.decide(D1, PR1, 'accept')
    expect(bad).toMatchObject({ ok: false, code: 'version_conflict', status: 409 })
    expect(!bad.ok && bad.reason).toMatch(/başka yerde değişmiş/)
  })

  it('proposals: ajan metni gövdede; eskimiş bayrağı', async () => {
    server.use(http.get(`${B}/documents/${D1}/proposals`, () => HttpResponse.json([proposal({ stale: true })])))
    const r = await make().docs.proposals(D1)
    expect(r.ok && r.data).toEqual([{ id: PR1, baseVersion: 2, summary: 'düzelt', status: 'pending', source: 'agent', by: 'writer', at: AT, stale: true, body: '# yeni' }])
  })
})

describe('diyagramlar ve arama', () => {
  it('list/get/diff/proposals', async () => {
    server.use(
      http.get(`${B}/diagrams`, () => HttpResponse.json(page([diagram()]))),
      http.get(`${B}/diagrams/${G1}`, () =>
        HttpResponse.json({
          ...diagram(),
          bodyHash: HASH,
          body: { nodes: [{ id: 'a', label: 'Başla', kind: 'süreç', status: 'done', x: 0, y: 0 }, { id: 'b', label: 'Bitir', kind: 'karar', status: null, x: 5, y: 5 }], edges: [{ id: 'e1', source: 'a', target: 'b' }], steps: [] },
        }),
      ),
      http.get(`${B}/diagrams/${G1}/diff`, () => HttpResponse.json({ from: 1, to: 2, nodes: { added: ['c'], removed: [], changed: ['b'] }, edges: { added: [], removed: [], changed: [] } })),
      http.get(`${B}/diagrams/${G1}/proposals`, () => HttpResponse.json([proposal({ recordType: 'diagram', recordId: G1 })])),
    )
    const repo = make()
    const l = await repo.diagrams.list()
    expect(l.ok && l.data[0]).toMatchObject({ id: G1, key: 'SR-DGM1', nodeCount: 2 })
    const g = await repo.diagrams.get(G1)
    expect(g.ok && [g.data.nodes.map((n) => n.id), g.data.edges.map((e) => e.id)]).toEqual([['a', 'b'], ['e1']])
    const d = await repo.diagrams.diff(G1, 1, 2)
    expect(d.ok && d.data.nodes).toEqual({ added: ['c'], removed: [], changed: ['b'] })
    expect((await repo.diagrams.proposals(G1)).ok).toBe(true)
  })

  it('search: sorgu kodlanır, sonuç eşlenir; hata Result olarak döner', async () => {
    let url = ''
    server.use(
      http.get(`${B}/search`, ({ request }) => {
        url = request.url
        return HttpResponse.json({ items: [{ type: 'document', id: D1, key: 'SR-DOK1', projectId: P1, title: 'Not', titleMarked: '[[Not]]', snippet: 'a [[b]] c', rank: -1, status: 'draft', date: AT, parentId: null }], total: 1, counts: { document: 1 }, capped: false, cappedTypes: [] })
      }),
    )
    const repo = make()
    const r = await repo.search.query('şifre & politika')
    expect(new URL(url).searchParams.get('q')).toBe('şifre & politika')
    expect(r.ok && r.data).toEqual([{ type: 'document', id: D1, key: 'SR-DOK1', projectId: P1, title: 'Not', titleMarked: '[[Not]]', snippet: 'a [[b]] c', status: 'draft', date: AT, parentId: null }])
    server.use(http.get(`${B}/search`, () => HttpResponse.json(problem(429, 'rate_limited'), { status: 429 })))
    expect(await make().search.query('x')).toMatchObject({ ok: false })
  }, 20_000)
})

describe('proje logosu (multipart)', () => {
  const LOGO = `/api/v1/files/${'b'.repeat(64)}`
  const PNG = 'iVBORw0KGgo='
  const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) }, ...init })

  /** Ağ yerine `fetchImpl`: FormData gövdesini doğrudan inceler (jsdom FormData/Blob, undici ile uyuşmaz). */
  function fakeFetch(logoResponse: () => Response) {
    const calls: Array<{ method: string; url: string; headers: Headers; body: unknown }> = []
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      const path = url.replace(B, '')
      calls.push({ method: init.method ?? 'GET', url: path, headers: new Headers(init.headers), body: init.body })
      if (path === `/projects/${P1}` && init.method === 'PATCH') return json(project(P1, { rowVersion: 4 }), { headers: { ETag: `W/"${P1}:4"` } })
      if (path === `/projects/${P1}`) return json({ ...project(P1, { logo: LOGO, rowVersion: 5 }), links: [] }, { headers: { ETag: `W/"${P1}:5"` } })
      if (path === `/projects/${P1}/logo`) return logoResponse()
      throw new Error(`beklenmeyen ${path}`)
    }) as unknown as typeof fetch
    const repo = createHttpRepo({ baseUrl: B, csrf: createCsrfStore(), fetchImpl })
    repo.client.csrf.set('csrf-token-0123456789')
    return { repo, calls }
  }

  it('dataURL -> Blob', () => {
    const blob = dataUrlToBlob(`data:image/png;base64,${PNG}`)
    expect(blob?.type).toBe('image/png')
    expect(blob?.size).toBe(8)
    expect(dataUrlToBlob('data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E')?.size).toBe(11)
    expect(dataUrlToBlob('not a data url')).toBeNull()
  })

  it('update: yeni logo (dataURL) multipart olarak /projects/{id}/logo ucuna gider (JSON değil, CSRF ile); proje yeniden okunur ve logo URL gelir; mevcut URL yeniden yüklenmez', async () => {
    const { repo, calls } = fakeFetch(() => json({ logo: LOGO, file: { id: uid(80), sha256: 'b'.repeat(64), name: 'logo.png', mime: 'image/png', size: 8, kind: 'logo', projectId: P1, visibility: 'customer', createdAt: AT, url: LOGO, sanitized: false } }))
    const r = await repo.projects.update(P1, { title: 'Yeni', logo: `data:image/png;base64,${PNG}` })
    expect(r.ok && r.data.logo).toBe(LOGO)
    const up = calls.find((c) => c.url === `/projects/${P1}/logo`)!
    expect(up.method).toBe('POST')
    expect(up.body).toBeInstanceOf(FormData)
    const f = (up.body as FormData).get('file') as File
    expect([f.name, f.type, f.size]).toEqual(['logo.png', 'image/png', 8])
    // Content-Type tarayıcıya bırakılır (sınır değeri onda); JSON başlığı yok
    expect(up.headers.get('content-type')).toBeNull()
    expect(up.headers.get('x-csrf-token')).toBe('csrf-token-0123456789')
    const before = calls.length
    await repo.projects.update(P1, { title: 'Yeni2', logo: LOGO })
    expect(calls.slice(before).some((c) => c.url.endsWith('/logo'))).toBe(false)
  })

  it('yasak tür 422: dosya alanı koduna göre Türkçe mesaj', async () => {
    const { repo } = fakeFetch(() => new Response(JSON.stringify(problem(422, 'validation_failed', { errors: [{ path: 'file', message: 'forbidden_file_type' }] })), { status: 422, headers: { 'content-type': 'application/problem+json' } }))
    const r = await repo.projects.update(P1, { title: 'x', logo: `data:image/png;base64,${PNG}` })
    expect(r).toMatchObject({ ok: false, code: 'validation_failed', status: 422 })
    expect(!r.ok && r.reason).toMatch(/dosya türüne izin verilmiyor/)
    expect(messageFor(422, { code: 'validation_failed', errors: [{ message: 'file_too_large' }] })).toMatch(/çok büyük/)
    expect(messageFor(422, { code: 'validation_failed', errors: [{ message: 'başka' }] })).toBe('Girilen bilgiler geçersiz.')
  })
})
