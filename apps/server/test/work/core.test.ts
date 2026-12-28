import { afterEach, describe, expect, it } from 'vitest'
import { canonicalJson, sha256Hex } from '@tabtab/domain'
import { body, etagOf, idemKey, problem, workEnv, type WorkEnv } from './env.js'
import { asSystem } from '../helpers.js'

let w: WorkEnv
afterEach(async () => w?.close())

const count = (table: string, where = '1=1'): number => (w.env.db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${where}`).get() as { c: number }).c
const hdr = (r: { headers: Record<string, unknown> }, h: string): string | undefined => (typeof r.headers[h] === 'string' ? (r.headers[h] as string) : undefined)

describe('T-15 rota kaçışı (C-44)', () => {
  it('`/issues/{id}:move`, `:archive`, `:set-parent`, `/issues:bulk`; bilinmeyen eylem 404', async () => {
    w = await workEnv()
    const p = await w.project()
    const i = await w.issue(p.id)
    const todo = p.states.find((s) => s.slug === 'todo')!
    expect((await w.ceoMatch('POST', `/issues/${i.key}:move`, `W/"${i.id}:1"`, { stateId: todo.id })).statusCode).toBe(200)
    expect((await w.ceoMatch('POST', `/issues/${i.id}:move`, `W/"${i.id}:2"`, { status: 'doing' })).statusCode).toBe(200)
    expect((await w.ceoMatch('POST', `/issues/${i.id}:explode`, `W/"${i.id}:3"`, {})).statusCode).toBe(404)
    expect((await w.ceo('POST', '/issues:bulk', { body: { ids: [i.id], patch: { priority: 'high' }, ifVersions: { [i.id]: 3 } } })).statusCode).toBe(200)
    expect((await w.ceo('GET', `/issues/${i.id}:move`)).statusCode).toBe(404)
  })
})

describe('T-15 ETag / If-Match (§8.1, C-15, C-16)', () => {
  it('yanıt `W/"<id>:<rowVersion>"`; eksik 428, biçim dışı 400, eski sürüm 412; başarıda yeni ETag', async () => {
    w = await workEnv()
    const p = await w.project()
    const i = await w.issue(p.id)
    const get = await w.ceo('GET', `/issues/${i.id}`)
    expect(etagOf(get)).toBe(`W/"${i.id}:1"`)
    const patch = (headers: Record<string, string>) => w.ceo('PATCH', `/issues/${i.id}`, { body: { priority: 'high' }, headers })
    expect(problem(await patch({})).code).toBe('precondition_required')
    expect((await patch({})).statusCode).toBe(428)
    expect(problem(await patch({ 'if-match': 'bozuk' })).code).toBe('bad_request')
    expect(problem(await patch({ 'if-match': `W/"${i.id}:9"` })).code).toBe('precondition_failed')
    expect((await patch({ 'if-match': `W/"${p.id}:1"` })).statusCode).toBe(412) // başka kaydın etag'i
    const ok = await patch({ 'if-match': etagOf(get) })
    expect(ok.statusCode).toBe(200)
    expect(etagOf(ok)).toBe(`W/"${i.id}:2"`)
    expect((await patch({ 'if-match': etagOf(get) })).statusCode).toBe(412) // eski etag
  })

  it('muaf uçlar If-Match istemez: yorum, ilişki, koleksiyon oluşturma', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    expect((await w.ceo('POST', `/issues/${a.id}/comments`, { body: { text: 'merhaba' } })).statusCode).toBe(201)
    expect((await w.ceo('POST', `/issues/${a.id}/relations`, { body: { type: 'relates', targetId: b.id } })).statusCode).toBe(201)
    expect((await w.ceo('DELETE', `/issues/${a.id}/relations/${b.id}`)).statusCode).toBe(204)
    // yorum satır sürümünü artırmaz (spec §8.1)
    expect(etagOf(await w.ceo('GET', `/issues/${a.id}`))).toBe(`W/"${a.id}:1"`)
  })

  it('If-Match zorunlu uçlar: PATCH, :eylem, DELETE cycle/modül', async () => {
    w = await workEnv()
    const p = await w.project()
    const i = await w.issue(p.id)
    expect((await w.ceo('POST', `/issues/${i.id}:move`, { body: { status: 'todo' } })).statusCode).toBe(428)
    expect((await w.ceo('POST', `/issues/${i.id}:archive`)).statusCode).toBe(428)
    const cy = body(await w.ceo('POST', '/cycles', { body: { projectId: p.id, name: 'C1', start: '2026-02-01', end: '2026-02-07' } }))
    expect((await w.ceo('DELETE', `/cycles/${cy.id}`)).statusCode).toBe(428)
    expect((await w.ceo('PATCH', `/projects/${p.id}`, { body: { title: 'x' } })).statusCode).toBe(428)
  })
})

describe('T-15 Idempotency matrisi (§8.1, C-2, C-29, B-4)', () => {
  const create = { title: 'ajan işi' }

  it('ajan oluşturma: anahtar zorunlu (428); CEO için isteğe bağlı', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.agent('backend-engineer', ['read', 'write:issues'])
    const r = await a.req('POST', '/issues', { body: { projectId: p.id, ...create } })
    expect(r.statusCode).toBe(428)
    expect(problem(r).code).toBe('idempotency_required')
    expect((await w.ceo('POST', '/issues', { body: { projectId: p.id, ...create } })).statusCode).toBe(201)
    // diğer yazmalarda ajan için isteğe bağlı
    const i = body(await a.req('POST', '/issues', { body: { projectId: p.id, ...create }, headers: { 'idempotency-key': idemKey() } }))
    expect((await a.req('PATCH', `/issues/${i.id}`, { body: { priority: 'low' }, headers: { 'if-match': `W/"${i.id}:1"` } })).statusCode).toBe(200)
  })

  it('aynı anahtar + aynı gövde → ilk yanıt (aynı kayıt, ikinci satır yok); farklı gövde 422; biçim dışı anahtar 400', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.agent('backend-engineer', ['read', 'write:issues'])
    const key = idemKey()
    const send = (over = {}, k = key) => a.req('POST', '/issues', { body: { projectId: p.id, ...create, ...over }, headers: { 'idempotency-key': k } })
    const first = await send()
    expect(first.statusCode).toBe(201)
    const again = await send()
    expect(again.statusCode).toBe(201)
    expect(body(again)).toEqual(body(first))
    expect(hdr(again, 'idempotency-replayed')).toBe('true')
    expect(hdr(again, 'x-audit-id')).toBe(hdr(first, 'x-audit-id'))
    expect(count('issue')).toBe(1)
    expect(count('audit_event', "action='createIssue'")).toBe(1)
    const mismatch = await send({ title: 'başka' })
    expect(mismatch.statusCode).toBe(422)
    expect(problem(mismatch).code).toBe('idempotency_mismatch')
    expect((await send({}, 'kısa')).statusCode).toBe(400)
    expect(count('issue')).toBe(1)
  })

  it('anahtar principal başına: başka ajan aynı anahtarı bağımsız kullanır', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.agent('agent-a', ['read', 'write:issues'])
    const b = await w.agent('agent-b', ['read', 'write:issues'])
    const key = idemKey()
    expect((await a.req('POST', '/issues', { body: { projectId: p.id, ...create }, headers: { 'idempotency-key': key } })).statusCode).toBe(201)
    expect((await b.req('POST', '/issues', { body: { projectId: p.id, ...create }, headers: { 'idempotency-key': key } })).statusCode).toBe(201)
    expect(count('issue')).toBe(2)
  })

  it('ilk istek sürüyorsa 409 idempotency_in_flight', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.agent('backend-engineer', ['read', 'write:issues'])
    const key = idemKey()
    const payload = { projectId: p.id, ...create }
    await asSystem(() => w.env.services.idem.beginAsync('agent:backend-engineer', key, sha256Hex(canonicalJson({ method: 'POST', url: '/api/v1/issues', body: payload }))))
    const r = await a.req('POST', '/issues', { body: payload, headers: { 'idempotency-key': key } })
    expect(r.statusCode).toBe(409)
    expect(problem(r).code).toBe('idempotency_in_flight')
    expect(count('issue')).toBe(0)
  })

  it('409 rule_violation ve 422 saklanır (tekrar aynı yanıt, ikinci red satırı yok); 404/403/401 saklanmaz', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.agent('backend-engineer', ['read', 'write:issues'], [p.id])
    const key = idemKey()
    const dup = () => a.req('POST', '/labels', { body: { projectId: p.id, name: 'BUG', color: '#112233' }, headers: { 'idempotency-key': key } })
    const r1 = await dup()
    expect(r1.statusCode).toBe(409)
    expect(problem(r1).code).toBe('rule_violation')
    const denied = count('audit_event', "result='denied'")
    const r2 = await dup()
    expect(r2.statusCode).toBe(409)
    expect(body(r2)).toEqual(body(r1))
    expect(hdr(r2, 'idempotency-replayed')).toBe('true')
    expect(count('audit_event', "result='denied'")).toBe(denied)

    // 422 saklanır
    const k2 = idemKey()
    const bad = () => a.req('POST', '/issues', { body: { projectId: p.id, title: 'x', labels: ['01J9Z3K8M6Q4W2T7V5X1B0C8DE'] }, headers: { 'idempotency-key': k2 } })
    expect((await bad()).statusCode).toBe(422)
    expect(hdr(await bad(), 'idempotency-replayed')).toBe('true')

    // 404 (proje dışı) saklanmaz: anahtar kaydı kalmaz
    const k3 = idemKey()
    const other = await w.project('IA')
    const r3 = await a.req('POST', '/issues', { body: { projectId: other.id, title: 'x' }, headers: { 'idempotency-key': k3 } })
    expect(r3.statusCode).toBe(404)
    expect(count('idempotency_key', `key='${k3}'`)).toBe(0)
    // 401: kimliksiz istek anahtar bırakmaz
    const k4 = idemKey()
    const r4 = await w.env.req('POST', '/issues', { headers: { authorization: 'Bearer tt_agent_x', 'idempotency-key': k4 }, body: { projectId: p.id, title: 'x' } })
    expect(r4.statusCode).toBe(401)
    expect(count('idempotency_key', `key='${k4}'`)).toBe(0)
  })

  it('CEO anahtar gönderirse tekrar aynı yanıtı alır', async () => {
    w = await workEnv()
    const k = idemKey()
    const send = () => w.ceo('POST', '/projects', { body: { code: 'SR', title: 'P', startDate: '2026-01-01', targetDate: '2026-12-31' }, headers: { 'idempotency-key': k } })
    const r1 = await send()
    const r2 = await send()
    expect(r1.statusCode).toBe(201)
    expect(r2.statusCode).toBe(201)
    expect(body(r2).id).toBe(body(r1).id)
    expect(count('project')).toBe(1)
  })
})

describe('T-15 imleç sayfalama (§8.1)', () => {
  async function seed(n: number): Promise<string> {
    w = await workEnv()
    const p = await w.project()
    const prios = ['low', 'urgent', 'medium', 'urgent', 'none', 'high', 'low']
    for (let i = 0; i < n; i++) await w.issue(p.id, { title: `iş ${i}`, priority: prios[i % prios.length] })
    return p.id
  }

  it('sayfa sayfa gezilir: tekrar/kayıp yok, total tüm süzgeçli sayı, son sayfada nextCursor null', async () => {
    await seed(7)
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const r = await w.ceo('GET', `/issues?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
      expect(r.statusCode).toBe(200)
      const page = body<{ items: Array<{ key: string }>; nextCursor: string | null; total: number }>(r)
      expect(page.total).toBe(7)
      seen.push(...page.items.map((x) => x.key))
      cursor = page.nextCursor
      pages++
    } while (cursor)
    expect(pages).toBe(3)
    expect(new Set(seen).size).toBe(7)
  })

  it('çok anahtarlı sıralama (priority:asc,sequence:desc) karma yönlü imleçle tutarlı', async () => {
    await seed(7)
    const all = body<{ items: Array<{ key: string; priority: string; sequence: number }> }>(await w.ceo('GET', '/issues?limit=200&sort=priority:asc,sequence:desc')).items
    const rank = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 } as Record<string, number>
    const expected = [...all].sort((x, y) => rank[x.priority]! - rank[y.priority]! || y.sequence - x.sequence)
    expect(all.map((x) => x.key)).toEqual(expected.map((x) => x.key))
    const walked: string[] = []
    let cursor: string | null = null
    do {
      const page: { items: Array<{ key: string }>; nextCursor: string | null } = body(await w.ceo('GET', `/issues?limit=2&sort=priority:asc,sequence:desc${cursor ? `&cursor=${cursor}` : ''}`))
      walked.push(...page.items.map((x) => x.key))
      cursor = page.nextCursor
    } while (cursor)
    expect(walked).toEqual(all.map((x) => x.key))
  })

  it('biçim dışı imleç 400 bad_cursor; sıralamayla uyuşmayan imleç 400; limit sınırı 422', async () => {
    await seed(3)
    for (const c of ['!!!', 'e30', 'WzEsMl0']) {
      const r = await w.ceo('GET', `/issues?cursor=${c}`)
      expect(r.statusCode, c).toBe(400)
      expect(problem(r).code).toBe('bad_cursor')
    }
    const page = body<{ nextCursor: string }>(await w.ceo('GET', '/issues?limit=1'))
    const r = await w.ceo('GET', `/issues?limit=1&sort=priority:asc,due:asc&cursor=${page.nextCursor}`)
    expect(problem(r).code).toBe('bad_cursor')
    expect((await w.ceo('GET', '/issues?limit=201')).statusCode).toBe(422)
    expect((await w.ceo('GET', '/projects?cursor=bozuk!')).statusCode).toBe(400)
  })
})

describe('T-15 görünürlük süzgeci: varsayılan-red (§20.7, K-29)', () => {
  it('müşteri görünümü: yalnız customer kayıtlar; liste, total, detay, referanslar; yazma 403 + denetim', async () => {
    w = await workEnv()
    const p = await w.project('SR', { visibility: 'customer' })
    const pInternal = await w.project('IA')
    const open = await w.issue(p.id, { title: 'müşteriye açık', visibility: 'customer' })
    const hidden = await w.issue(p.id, { title: 'iç iş' })
    const inInternalProject = await w.issue(pInternal.id, { title: 'iç projede', visibility: 'customer' })
    // iç ebeveynli müşteri işi: parentId sızmamalı
    await w.ceoMatch('POST', `/issues/${open.id}:set-parent`, `W/"${open.id}:1"`, { parentId: hidden.id })
    await w.ceo('POST', `/issues/${open.id}/comments`, { body: { text: 'iç not', visibility: 'internal' } })
    await w.ceo('POST', `/issues/${open.id}/comments`, { body: { text: 'müşteri notu' } })

    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    const list = body<{ items: Array<{ key: string; parentId: string | null }>; total: number }>(await w.ceo('GET', '/issues'))
    expect(list.items.map((x) => x.key)).toEqual(['SR-1'])
    expect(list.total).toBe(1)
    expect(list.items[0]!.parentId).toBeNull()
    expect(JSON.stringify(list)).not.toContain(hidden.id)
    expect((await w.ceo('GET', `/issues/${hidden.id}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/issues/${hidden.key}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/issues/${inInternalProject.id}`)).statusCode).toBe(404) // iç projedeki müşteri işi de gizli
    const detail = body<{ comments: Array<{ text: string }>; activity: unknown[]; parentId: string | null }>(await w.ceo('GET', `/issues/${open.id}`))
    expect(detail.comments.map((c) => c.text)).toEqual(['müşteri notu'])
    expect(detail.parentId).toBeNull()
    expect(body<{ items: Array<{ key: string }>; total: number }>(await w.ceo('GET', '/projects'))).toMatchObject({ total: 1, items: [{ key: 'SR' }] })
    expect((await w.ceo('GET', `/projects/${pInternal.id}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/projects/${pInternal.id}/states`)).statusCode).toBe(404)

    // yazma yasak ve denetlenir
    const before = (w.env.db.prepare("SELECT COUNT(*) c FROM audit_event WHERE result='denied'").get() as { c: number }).c
    const r = await w.ceoMatch('PATCH', `/issues/${open.id}`, `W/"${open.id}:2"`, { priority: 'high' })
    expect(r.statusCode).toBe(403)
    expect(problem(r).code).toBe('customer_view_readonly')
    expect(hdr(r, 'x-audit-id')).toBeTruthy()
    expect((w.env.db.prepare("SELECT COUNT(*) c FROM audit_event WHERE result='denied'").get() as { c: number }).c).toBe(before + 1)
    // hata gövdesi kayıt içermez
    expect(JSON.stringify(problem(await w.ceo('GET', `/issues/${hidden.id}`)))).not.toContain(hidden.key)
  })

  it('ajan: yalnız token projeleri (kod ya da id); proje dışı 404 ve listede yok', async () => {
    w = await workEnv()
    const sr = await w.project('SR')
    const ia = await w.project('IA')
    const i1 = await w.issue(sr.id)
    const i2 = await w.issue(ia.id)
    const byCode = await w.agent('agent-code', ['read', 'write:issues'], ['SR'])
    const byId = await w.agent('agent-id', ['read'], [ia.id])
    expect(body<{ items: Array<{ key: string }> }>(await byCode.req('GET', '/issues')).items.map((x) => x.key)).toEqual(['SR-1'])
    expect(body<{ items: Array<{ key: string }> }>(await byId.req('GET', '/issues')).items.map((x) => x.key)).toEqual(['IA-1'])
    expect((await byCode.req('GET', `/issues/${i2.id}`)).statusCode).toBe(404)
    expect((await byCode.req('GET', `/projects/${ia.id}`)).statusCode).toBe(404)
    expect(body<{ total: number }>(await byCode.req('GET', '/projects')).total).toBe(1)
    expect((await byCode.req('GET', `/issues?project=IA`)).json()).toMatchObject({ items: [], total: 0 })
    expect((await byCode.req('GET', `/issues/${i1.id}`)).statusCode).toBe(200)
    // proje dışına yazma: 404 + denetim (kimliği doğrulanmış principal'ın yazma ucunda)
    const r = await byCode.req('POST', '/issues', { body: { projectId: ia.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })
    expect(r.statusCode).toBe(404)
    expect(w.env.auditRows("action='createIssue' AND result='denied'")).toHaveLength(1)
    // read kapsamı yoksa 403
    const writer = await w.agent('only-write', ['write:issues'])
    expect(problem(await writer.req('GET', '/issues')).code).toBe('scope_missing')
  })
})

describe('T-15 denetim: X-Audit-Id ve tek satır', () => {
  it('başarılı yazma X-Audit-Id döner ve tek `ok` satırı yazar; no-op yazmaz; okuma başlık taşımaz', async () => {
    w = await workEnv()
    const p = await w.project()
    const created = await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'x' } })
    const aid = hdr(created, 'x-audit-id')!
    expect(aid).toBeTruthy()
    const rows = w.env.auditRows("action='createIssue'")
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).toBe(aid)
    expect(rows[0]).toMatchObject({ result: 'ok', actor_kind: 'ceo', record_type: 'issue' })
    const i = body(created)
    const noop = await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, { title: 'x' })
    expect(noop.statusCode).toBe(200)
    expect(body(noop).changed).toEqual([])
    expect(hdr(noop, 'x-audit-id')).toBeUndefined()
    expect(hdr(await w.ceo('GET', `/issues/${i.id}`), 'x-audit-id')).toBeUndefined()
    expect(etagOf(noop)).toBe(`W/"${i.id}:1"`)
    expect(w.env.auditRows("action='updateIssue'")).toHaveLength(0)
  })

  it('işlem atomik: red ROLLBACK eder, yetim sayaç/anahtar kalmaz', async () => {
    w = await workEnv()
    const p = await w.project()
    const r = await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'x', labels: ['01J9Z3K8M6Q4W2T7V5X1B0C8DE'] } })
    expect(r.statusCode).toBe(422)
    expect(count('issue')).toBe(0)
    const i = await w.issue(p.id)
    expect(i.key).toBe('SR-1') // reddedilen istek numara tüketmedi (K-13: yetim anahtar yok)
  })
})
