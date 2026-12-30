import { afterEach, describe, expect, it } from 'vitest'
import { META_TTL_MS } from '../../src/penpot/service.js'
import { parsePenpotUrl } from '../../src/penpot/url.js'
import { mcpEnv, call, type McpEnv } from '../mcp/env.js'
import { body, idemKey, problem, workEnv, type WorkEnv } from '../work/env.js'

// WP-9: Penpot bağlantıları. Gerçek Penpot'a HİÇ gidilmez: tüm API çağrıları sahte fetch'e düşer.

const BASE = 'http://127.0.0.1:8702'
const TOKEN = 'penpot-secret-token-123456'
const FILE = '11111111-1111-4111-8111-111111111111'
const PAGE = '22222222-2222-4222-8222-222222222222'
const BOARD = '33333333-3333-4333-8333-333333333333'
const URL_OK = `${BASE}/#/workspace?team-id=44444444-4444-4444-8444-444444444444&file-id=${FILE}&page-id=${PAGE}&board-id=${BOARD}`
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)])

interface Fake {
  fetch: (input: string, init?: RequestInit) => Promise<Response>
  calls: Array<{ url: string; auth: string | null; body: unknown }>
  mode: { thumb: Buffer | string | null; fail: boolean; name: string }
}

function fakePenpot(): Fake {
  const f: Fake = {
    calls: [],
    mode: { thumb: PNG, fail: false, name: 'Müşteri akışı' },
    fetch: async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      f.calls.push({ url: input, auth: headers.authorization ?? null, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (f.mode.fail) throw new Error('ECONNREFUSED')
      const u = new URL(input)
      const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })
      if (u.pathname === '/api/rpc/command/get-file') return json({ name: f.mode.name, data: { pages: [PAGE], pagesIndex: { [PAGE]: { name: 'Sayfa 1', objects: { [BOARD]: { name: 'Giriş ekranı' } } } } } })
      if (u.pathname === '/api/rpc/command/get-file-object-thumbnails') {
        const t = f.mode.thumb
        if (t === null) return json({})
        return json({ [`${PAGE}/${BOARD}`]: typeof t === 'string' ? t : `data:image/png;base64,${t.toString('base64')}` })
      }
      return new Response('nope', { status: 404 })
    },
  }
  return f
}

let w: WorkEnv | undefined
let m: McpEnv | undefined
afterEach(async () => {
  await w?.close()
  await m?.close()
  w = undefined
  m = undefined
})

const cfg = { TABTAB_PENPOT_URL: BASE, TABTAB_PENPOT_TOKEN: TOKEN }

describe('Penpot adres ayrıştırma ve SSRF koruması', () => {
  it('yalnız yapılandırılmış origin kabul edilir; başka ana makine, alt alan, kullanıcı bilgisi, port, şema reddedilir', () => {
    expect(parsePenpotUrl(URL_OK, BASE)).toMatchObject({ ok: true, value: { fileId: FILE, pageId: PAGE, boardId: BOARD } })
    for (const bad of [
      `http://evil.example/#/workspace?file-id=${FILE}`,
      `http://127.0.0.1:8702.evil.example/#/workspace?file-id=${FILE}`,
      `http://127.0.0.1:8702@evil.example/#/workspace?file-id=${FILE}`,
      `http://127.0.0.1:9999/#/workspace?file-id=${FILE}`,
      `https://127.0.0.1:8702/#/workspace?file-id=${FILE}`,
      `http://localhost:8702/#/workspace?file-id=${FILE}`,
      `http://169.254.169.254/#/workspace?file-id=${FILE}`,
    ])
      expect(parsePenpotUrl(bad, BASE), bad).toMatchObject({ ok: false, error: expect.stringMatching(/^(host_mismatch|invalid_url)$/) })
    expect(parsePenpotUrl('javascript:alert(1)', BASE)).toMatchObject({ ok: false, error: 'invalid_url' })
    expect(parsePenpotUrl(`${BASE}/#/dashboard`, BASE)).toMatchObject({ ok: false, error: 'not_a_file_link' })
    expect(parsePenpotUrl(`${BASE}/#/workspace?file-id=not-a-uuid`, BASE)).toMatchObject({ ok: false, error: 'not_a_file_link' })
  })

  it('normalleştirilmiş adres yalnız bilinen parametreleri taşır', () => {
    const r = parsePenpotUrl(`${BASE}/#/view?file-id=${FILE}&page-id=${PAGE}&evil=<script>&zoom=fit`, BASE)
    expect(r.ok && r.value.url).toBe(`${BASE}/#/view?file-id=${FILE}&page-id=${PAGE}&section=interactions`)
  })
})

describe('Penpot bağlantısı: REST', () => {
  it('adres yapılandırılmamışsa 422; kurulum sihirbazındaki adres yeniden kullanılır', async () => {
    const fake = fakePenpot()
    w = await workEnv({}, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    const r1 = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } })
    expect([r1.statusCode, body<{ errors: Array<{ message: string }> }>(r1).errors[0]!.message]).toEqual([422, 'penpot_not_configured'])
    expect((await w.ceo('PUT', '/setup/steps/penpot/data', { body: { data: { penpotUrl: BASE } } })).statusCode).toBe(200)
    expect(body<{ baseUrl: string; configured: boolean }>(await w.ceo('GET', '/penpot/config'))).toMatchObject({ configured: true, baseUrl: BASE })
    const r2 = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } })
    expect(r2.statusCode, r2.body).toBe(201)
  })

  it('iş kaydına bağlar: üst veri + küçük resim sunucuda alınır, belirteç yalnız Penpot isteğinde, hiçbir yanıtta yok', async () => {
    const fake = fakePenpot()
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    const r = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } })
    expect(r.statusCode, r.body).toBe(201)
    const link = body<{ id: string; meta: Record<string, unknown>; thumbnailUrl: string; url: string }>(r)
    expect(link.meta).toMatchObject({ status: 'ok', fileName: 'Müşteri akışı', pageName: 'Sayfa 1', boardName: 'Giriş ekranı', hasThumbnail: true, stale: false })
    expect(link.thumbnailUrl).toBe(`/api/v1/penpot/links/${link.id}/thumbnail`)
    // Belirteç Penpot'a gitti, yalnız yapılandırılmış origin'e.
    expect(fake.calls.length).toBeGreaterThan(0)
    for (const c of fake.calls) {
      expect(new URL(c.url).origin).toBe(BASE)
      expect(c.auth).toBe(`Token ${TOKEN}`)
    }
    // Hiçbir yanıt belirteci içermez.
    const list = await w.ceo('GET', `/penpot/links?recordType=issue&recordId=${issue.id}`)
    const cfgRes = await w.ceo('GET', '/penpot/config')
    expect(body<{ tokenConfigured: boolean }>(cfgRes).tokenConfigured).toBe(true)
    for (const res of [r, list, cfgRes]) expect(res.body).not.toContain(TOKEN)
    expect(body<{ items: unknown[] }>(list).items).toHaveLength(1)
    // Küçük resim: sniff edilmiş tür, nosniff, kısıtlı CSP.
    const t = await w.ceo('GET', link.thumbnailUrl.replace('/api/v1', ''))
    expect(t.statusCode).toBe(200)
    expect(t.headers['content-type']).toBe('image/png')
    expect(t.headers['x-content-type-options']).toBe('nosniff')
    expect(String(t.headers['content-security-policy'])).toContain("default-src 'none'")
    expect(Buffer.from(t.rawPayload).equals(PNG)).toBe(true)
    // Denetim satırı, belirteçsiz.
    const rows = w.env.auditRows("action = 'addPenpotLink' AND result = 'ok'")
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain(TOKEN)
  })

  it('başka ana makine 422 (SSRF): sahte fetch HİÇ çağrılmaz', async () => {
    const fake = fakePenpot()
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    for (const bad of [`http://evil.example/#/workspace?file-id=${FILE}`, `http://169.254.169.254/#/workspace?file-id=${FILE}`, `http://127.0.0.1:8702@evil.example/#/workspace?file-id=${FILE}`]) {
      const r = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: bad } })
      expect([r.statusCode, body<{ errors: Array<{ message: string }> }>(r).errors[0]!.message], bad).toEqual([422, expect.stringMatching(/^(host_mismatch|invalid_url)$/)])
    }
    expect(fake.calls).toHaveLength(0)
  })

  it('SVG/etiketli küçük resim reddedilir (yalnız png/jpeg/webp); bağlantı yine de eklenir', async () => {
    const fake = fakePenpot()
    fake.mode.thumb = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')}`
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    const r = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } })
    expect(body<{ meta: { hasThumbnail: boolean; status: string }; thumbnailUrl: null }>(r)).toMatchObject({ meta: { hasThumbnail: false, status: 'ok' }, thumbnailUrl: null })
    // Etiketi png diyen ama içeriği png olmayan veri de reddedilir.
    const fake2 = fakePenpot()
    fake2.mode.thumb = `data:image/png;base64,${Buffer.from('<html>not a png</html>').toString('base64')}`
    await w.close()
    w = await workEnv(cfg, { penpotFetch: fake2.fetch })
    const p2 = await w.project('PN')
    const i2 = await w.issue(p2.id)
    const r2 = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: i2.id, url: URL_OK } })
    expect(body<{ meta: { hasThumbnail: boolean } }>(r2).meta.hasThumbnail).toBe(false)
  })

  it('yazma kotası doluyken liste eldeki önbelleği döner ve Penpot’a gitmez; kota varsa yeniler', async () => {
    const fake = fakePenpot()
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    expect((await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } })).statusCode).toBe(201)
    const agent = await w.agent('reader-a', ['read', 'write:issues'])
    const setLimit = async (dailyWriteLimit: number) => expect((await w!.ceo('PATCH', `/agents/${agent.id}`, { body: { dailyWriteLimit } })).statusCode).toBe(200)
    await setLimit(1)
    expect((await agent.req('POST', '/issues', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(201)
    w.env.clock.set(new Date(w.env.clock.now().getTime() + META_TTL_MS + 1000).toISOString())
    fake.mode.name = 'Yeni ad'
    const read = async () => body<{ items: Array<{ meta: { fileName: string; stale: boolean } }> }>(await agent.req('GET', `/penpot/links?recordType=issue&recordId=${issue.id}`)).items[0]!.meta
    const n = fake.calls.length
    for (let i = 0; i < 2; i++) expect(await read()).toMatchObject({ fileName: 'Müşteri akışı', stale: true })
    expect(fake.calls.length).toBe(n)
    await setLimit(2)
    expect(await read()).toMatchObject({ fileName: 'Yeni ad', stale: false })
    expect(fake.calls.length).toBeGreaterThan(n)
  })

  it('üst veri önbelleği: aynı dosya için ikinci bağlantı ağa gitmez; süre dolunca yenilenir; yenileme başarısızsa eski gösterilir (stale)', async () => {
    const fake = fakePenpot()
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: a.id, url: URL_OK } })
    const n1 = fake.calls.length
    await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: b.id, url: URL_OK } })
    expect(fake.calls.length).toBe(n1)
    // Liste önbelleği kullanır.
    await w.ceo('GET', `/penpot/links?recordType=issue&recordId=${a.id}`)
    expect(fake.calls.length).toBe(n1)
    // Süre dolar: yenilenir ve yeni ad görünür.
    w.env.clock.set(new Date(w.env.clock.now().getTime() + META_TTL_MS + 1000).toISOString())
    fake.mode.name = 'Yeni ad'
    const l2 = body<{ items: Array<{ meta: { fileName: string; stale: boolean } }> }>(await w.ceo('GET', `/penpot/links?recordType=issue&recordId=${a.id}`))
    expect(fake.calls.length).toBeGreaterThan(n1)
    expect(l2.items[0]!.meta).toMatchObject({ fileName: 'Yeni ad', stale: false })
    // Penpot kapanır: eski veri korunur ve `stale` işaretlenir.
    w.env.clock.set(new Date(w.env.clock.now().getTime() + META_TTL_MS + 1000).toISOString())
    fake.mode.fail = true
    const l3 = body<{ items: Array<{ meta: { fileName: string; stale: boolean; status: string } }> }>(await w.ceo('GET', `/penpot/links?recordType=issue&recordId=${a.id}`))
    expect(l3.items[0]!.meta).toMatchObject({ fileName: 'Yeni ad', stale: true, status: 'ok' })
  })

  it('Penpot ulaşılamazsa bağlantı yine eklenir (unavailable) ve ayrıntı sızmaz', async () => {
    const fake = fakePenpot()
    fake.mode.fail = true
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    const r = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } })
    expect(r.statusCode).toBe(201)
    expect(body<{ meta: { status: string; fileName: null } }>(r).meta).toMatchObject({ status: 'unavailable', fileName: null })
    expect(r.body).not.toContain('ECONNREFUSED')
  })

  it('tekrar eklemek aynı bağlantıyı döner; kaldırma yalnız CEO; soru seçeneği ve diyagram düğümü çıpası; çıpa türü uyuşmazlığı 422', async () => {
    const fake = fakePenpot()
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    const input = { recordType: 'issue', recordId: issue.id, url: URL_OK }
    const a = body<{ id: string }>(await w.ceo('POST', '/penpot/links', { body: input }))
    const b = body<{ id: string }>(await w.ceo('POST', '/penpot/links', { body: input }))
    expect(b.id).toBe(a.id)
    const bad = await w.ceo('POST', '/penpot/links', { body: { ...input, anchor: 'node:n1' } })
    expect(bad.statusCode).toBe(422)
    const agent = await w.agent('pn-agent', ['read', 'write:docs'])
    expect((await agent.req('DELETE', `/penpot/links/${a.id}`)).statusCode).toBe(403)
    expect((await w.ceo('DELETE', `/penpot/links/${a.id}`)).statusCode).toBe(204)
    expect(body<{ items: unknown[] }>(await w.ceo('GET', `/penpot/links?recordType=issue&recordId=${issue.id}`)).items).toHaveLength(0)
    expect(w.env.auditRows("action = 'removePenpotLink' AND result = 'ok'")).toHaveLength(1)
  })

  it('ajan: write:docs + proje kapsamı gerekir; kapsam dışı proje 404, kapsamsız ajan 403', async () => {
    const fake = fakePenpot()
    w = await workEnv(cfg, { penpotFetch: fake.fetch })
    const p1 = await w.project('PA')
    const p2 = await w.project('PB')
    const i1 = await w.issue(p1.id)
    const i2 = await w.issue(p2.id)
    const ok = await w.agent('pn-ok', ['read', 'write:docs'], [p1.id])
    const readOnly = await w.agent('pn-ro', ['read'], [p1.id])
    const input = (id: string) => ({ recordType: 'issue', recordId: id, url: URL_OK })
    expect((await ok.req('POST', '/penpot/links', { body: input(i1.id) })).statusCode).toBe(201)
    expect(problem(await ok.req('POST', '/penpot/links', { body: input(i2.id) })).code).toBe('not_found')
    expect(problem(await readOnly.req('POST', '/penpot/links', { body: input(i1.id) })).code).toBe('scope_missing')
    // Okuma: kapsamdaki bağlantıyı görür, kapsam dışı kaydın bağlantısı 404.
    expect(body<{ items: unknown[] }>(await ok.req('GET', `/penpot/links?recordType=issue&recordId=${i1.id}`)).items).toHaveLength(1)
    expect((await ok.req('GET', `/penpot/links?recordType=issue&recordId=${i2.id}`)).statusCode).toBe(404)
    // Penpot yapılandırması ajana kapalı (CEO eylemi).
    expect((await ok.req('GET', '/penpot/config')).statusCode).toBe(403)
  })
})

describe('Penpot bağlantısı: MCP', () => {
  it('list_penpot_links ve attach_penpot_link; adlar untrusted altında; yabancı ana makine reddedilir; belirteç dönmez', async () => {
    const fake = fakePenpot()
    m = await mcpEnv(cfg, { penpotFetch: fake.fetch })
    const p = await m.project('PM')
    const issue = await m.issue(p.id)
    const ag = await m.agent('pn-mcp', ['read', 'write:docs'], [p.id])
    const c = await m.client(ag.token)
    const att = await call(c, 'attach_penpot_link', { recordType: 'issue', recordId: issue.id, url: URL_OK, idempotencyKey: 'penpot-key-0001' })
    expect(att.isError, att.text).toBe(false)
    expect(att.s).toMatchObject({ recordType: 'issue', recordId: issue.id, status: 'ok', untrusted: { fileName: 'Müşteri akışı', boardName: 'Giriş ekranı' } })
    const lst = await call(c, 'list_penpot_links', { recordType: 'issue', recordId: issue.id })
    expect((lst.s.items as unknown[]).length).toBe(1)
    const bad = await call(c, 'attach_penpot_link', { recordType: 'issue', recordId: issue.id, url: `http://evil.example/#/workspace?file-id=${FILE}`, idempotencyKey: 'penpot-key-0002' })
    expect(bad.isError).toBe(true)
    expect(JSON.stringify([att, lst, bad])).not.toContain(TOKEN)
  })
})
