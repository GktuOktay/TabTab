import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { b3Env, body, DIAGRAM, etagOf, idemKey, type B3Env } from './env.js'

// KA-B3-1, KA-B3-2: belge ve diyagram sürümleri, fark, öneri (ajan doğrudan yazamaz), müşteri görünümü.
let w: B3Env
afterEach(async () => w?.close())

describe('belge sürümleri', () => {
  it('oluştur → sürüm 1; PATCH gövde → sürüm 2 (değişmez), aynı gövde yeni sürüm üretmez; ETag/If-Match', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const d = await w.doc(p.id)
    expect(d).toMatchObject({ key: 'SR-DOK1', versionN: 1, status: 'draft', format: 'markdown', rowVersion: 1, visibility: 'internal' })
    const g = await w.ceo('GET', `/documents/${d.id}`)
    expect(etagOf(g)).toBe(`W/"${d.id}:1"`)

    expect((await w.ceo('PATCH', `/documents/${d.id}`, { body: { body: 'x' } })).statusCode).toBe(428)
    const r = await w.ceoMatch('PATCH', `/documents/${d.id}`, etagOf(g), { body: '# Başlık\n\nikinci sürüm', summary: 'düzeltme' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ versionN: 2, rowVersion: 2 })
    // eski ETag ile 412
    expect((await w.ceoMatch('PATCH', `/documents/${d.id}`, etagOf(g), { title: 'Y' })).statusCode).toBe(412)
    // aynı gövde: yeni sürüm yok
    const same = await w.ceoMatch('PATCH', `/documents/${d.id}`, etagOf(r), { body: '# Başlık\n\nikinci sürüm' })
    expect(body(same).versionN).toBe(2)

    const vs = body<Array<{ n: number; summary: string; author: string; source: string }>>(await w.ceo('GET', `/documents/${d.id}/versions`))
    expect(vs.map((v) => v.n)).toEqual([1, 2])
    expect(vs[1]).toMatchObject({ summary: 'düzeltme', author: 'ceo', source: 'ui' })
    expect(body(await w.ceo('GET', `/documents/${d.id}/versions/1`)).body).toBe('# Başlık\n\nilk sürüm')
    expect((await w.ceo('GET', `/documents/${d.id}/versions/9`)).statusCode).toBe(404)

    // değişmezlik: tetikleyici
    expect(() => w.env.db.prepare('UPDATE document_version SET body = ? WHERE document_id = ?').run('x', d.id)).toThrow(/document_version_immutable/)
    expect(() => w.env.db.prepare('DELETE FROM document_version WHERE document_id = ?').run(d.id)).toThrow(/document_version_immutable/)
  })

  it('fark: varsayılan önceki → güncel, from/to; satır sayıları', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const d = await w.doc(p.id, { body: 'a\nb\nc' })
    const r = await w.ceoMatch('PATCH', `/documents/${d.id}`, `W/"${d.id}:1"`, { body: 'a\nB\nc\nd' })
    expect(r.statusCode, r.body).toBe(200)
    const diff = body(await w.ceo('GET', `/documents/${d.id}/diff`))
    expect(diff).toMatchObject({ from: 1, to: 2, added: 2, removed: 1 })
    expect(diff.lines).toEqual([
      { op: 'eq', text: 'a' },
      { op: 'del', text: 'b' },
      { op: 'add', text: 'B' },
      { op: 'eq', text: 'c' },
      { op: 'add', text: 'd' },
    ])
    expect(body(await w.ceo('GET', `/documents/${d.id}/diff?from=1&to=1`)).added).toBe(0)
    expect((await w.ceo('GET', `/documents/${d.id}/diff?from=7`)).statusCode).toBe(404)
    // ilk sürüm: önceki yok, tüm satırlar eklenmiş
    expect(body(await w.ceo('GET', `/documents/${d.id}/diff?to=1`))).toMatchObject({ from: null, added: 3 })
  })

  it('liste: süzgeç, sayfalama, kapsam; gövde yok; anahtarla okuma', async () => {
    w = await b3Env()
    const sr = await w.project('SR')
    const ia = await w.project('IA')
    for (let i = 0; i < 3; i++) await w.doc(sr.id, { title: `Not ${i}`, kind: i === 0 ? 'adr' : 'belge' })
    await w.doc(ia.id, { title: 'Başka' })
    const page = body(await w.ceo('GET', '/documents?project=SR&limit=2'))
    expect(page.items).toHaveLength(2)
    expect(page.total).toBe(3)
    expect(page.nextCursor).toBeTruthy()
    expect(page.items[0].body).toBeUndefined()
    const next = body(await w.ceo('GET', `/documents?project=SR&limit=2&cursor=${page.nextCursor}`))
    expect(next.items).toHaveLength(1)
    expect(body(await w.ceo('GET', '/documents?project=SR&f.kind=adr')).total).toBe(1)
    expect((await w.ceo('GET', '/documents?cursor=@@@')).statusCode).toBe(400)
    expect(body(await w.ceo('GET', '/documents/SR-DOK1')).key).toBe('SR-DOK1')
    const a = await w.agent('narrow', ['read'], ['SR'])
    expect(body(await a.req('GET', '/documents')).total).toBe(3)
    const other = body(await w.ceo('GET', '/documents?project=IA')).items[0]
    expect((await a.req('GET', `/documents/${other.id}`)).statusCode).toBe(404)
  })

  it('doğrulama: boş başlık/bilinmeyen proje 422; gizli karakterli başlık hidden_characters; bilinmeyen alan 422', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const c = (b: object) => w.ceo('POST', '/documents', { body: b })
    expect((await c({ projectId: p.id, title: ' ' })).statusCode).toBe(422)
    expect((await c({ projectId: 'NOPE', title: 'x' })).statusCode).toBe(404)
    const hid = await c({ projectId: p.id, title: 'a‮b' })
    expect([hid.statusCode, problem(hid).code]).toEqual([422, 'hidden_characters'])
    expect((await c({ projectId: p.id, title: 'x', extra: 1 })).statusCode).toBe(422)
    expect((await c({ projectId: p.id, title: 'x', body: 'y'.repeat(200_001) })).statusCode).toBe(422)
  })
})

describe('ajan: doğrudan yazamaz, öneri açar; CEO kabul/ret', () => {
  it('ajan yeni belge açar (internal+draft), var olanı PATCH/accept edemez; öneri → CEO kabulü yeni sürüm üretir', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const a = await w.agent('writer', ['read', 'write:docs'])
    const d = await w.doc(p.id)

    // oluşturma: Idempotency-Key zorunlu; görünürlük/yayın ayrıcalığı yok
    expect((await a.req('POST', '/documents', { body: { projectId: p.id, title: 'Taslak' } })).statusCode).toBe(428)
    expect((await a.req('POST', '/documents', { body: { projectId: p.id, title: 'T', visibility: 'customer' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(403)
    expect((await a.req('POST', '/documents', { body: { projectId: p.id, title: 'T', status: 'published' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(403)
    const mine = await a.req('POST', '/documents', { body: { projectId: p.id, title: 'Taslak' }, headers: { 'idempotency-key': idemKey() } })
    expect(mine.statusCode, mine.body).toBe(201)
    expect(body(mine)).toMatchObject({ status: 'draft', visibility: 'internal' })
    expect(w.env.db.prepare("SELECT source, author FROM document_version WHERE document_id = ?").get(body(mine).id)).toEqual({ source: 'agent', author: 'writer' })

    // doğrudan yazma yasak (403 + denetim)
    const patch = await a.req('PATCH', `/documents/${d.id}`, { body: { body: 'ele geçir' }, headers: { 'if-match': `W/"${d.id}:1"` } })
    expect([patch.statusCode, problem(patch).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action = 'updateDoc' AND result = 'denied'")).toHaveLength(1)

    // öneri
    const pr = await a.req('POST', `/documents/${d.id}/proposals`, { body: { body: '# Başlık\n\nönerilen', summary: 'düzelt' } })
    expect(pr.statusCode, pr.body).toBe(201)
    const prop = body(pr)
    expect(prop).toMatchObject({ status: 'pending', source: 'agent', by: 'writer', baseVersion: 1, stale: false })
    expect(body(await w.ceo('GET', `/documents/${d.id}`))).toMatchObject({ versionN: 1, pendingProposals: 1 })
    // aynı gövde önerisi reddedilir
    const same = await a.req('POST', `/documents/${d.id}/proposals`, { body: { body: '# Başlık\n\nilk sürüm' } })
    expect([same.statusCode, problem(same).subcode]).toEqual([409, 'same_body'])
    // ajan kabul/ret edemez
    for (const act of ['accept', 'reject']) {
      const r = await a.req('POST', `/documents/${d.id}/proposals/${prop.id}:${act}`, { body: {}, headers: { 'if-match': `W/"${d.id}:1"` } })
      expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    }
    expect(body(await w.ceo('GET', `/documents/${d.id}/proposals`))[0]).toMatchObject({ id: prop.id, body: '# Başlık\n\nönerilen' })

    // CEO kabulü
    const g = await w.ceo('GET', `/documents/${d.id}`)
    const acc = await w.ceoMatch('POST', `/documents/${d.id}/proposals/${prop.id}:accept`, etagOf(g), {})
    expect(acc.statusCode, acc.body).toBe(200)
    expect(body(acc)).toMatchObject({ versionN: 2, body: '# Başlık\n\nönerilen', pendingProposals: 0 })
    expect(w.env.db.prepare('SELECT source, author FROM document_version WHERE document_id = ? AND n = 2').get(d.id)).toEqual({ source: 'proposal', author: 'writer' })
    // ikinci karar: aşama hatası
    const again = await w.ceoMatch('POST', `/documents/${d.id}/proposals/${prop.id}:accept`, etagOf(acc), {})
    expect([again.statusCode, problem(again).subcode]).toEqual([409, 'wrong_stage'])
  })

  it('bayat öneri kabul edilmez (409 version_conflict); ret yalnız durumu kapatır; 10 bekleyen sınırı', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const a = await w.agent('writer', ['read', 'write:docs'])
    const d = await w.doc(p.id)
    const o = await a.req('POST', `/documents/${d.id}/proposals`, { body: { body: 'bir' } })
    const prop = body(o)
    const edit = await w.ceoMatch('PATCH', `/documents/${d.id}`, `W/"${d.id}:1"`, { body: 'CEO düzeltmesi' })
    expect(body(await w.ceo('GET', `/documents/${d.id}/proposals`))[0].stale).toBe(true)
    const acc = await w.ceoMatch('POST', `/documents/${d.id}/proposals/${prop.id}:accept`, etagOf(edit), {})
    expect([acc.statusCode, problem(acc).code]).toEqual([409, 'version_conflict'])
    const rej = await w.ceo('POST', `/documents/${d.id}/proposals/${prop.id}:reject`, { body: {} })
    expect(rej.statusCode, rej.body).toBe(200)
    expect(body(rej).status).toBe('rejected')
    expect(body(await w.ceo('GET', `/documents/${d.id}`)).body).toBe('CEO düzeltmesi')
    for (let i = 0; i < 10; i++) expect((await a.req('POST', `/documents/${d.id}/proposals`, { body: { body: `öneri ${i}` } })).statusCode).toBe(201)
    const over = await a.req('POST', `/documents/${d.id}/proposals`, { body: { body: 'onbir' } })
    expect([over.statusCode, problem(over).subcode]).toEqual([409, 'too_many_pending'])
  })

  it('salt okunur ajan ve yazma kapsamsız ajan: öneri/oluşturma 403 scope_missing', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const d = await w.doc(p.id)
    const ro = await w.agent('reader', ['read'])
    const r = await ro.req('POST', `/documents/${d.id}/proposals`, { body: { body: 'x' } })
    expect([r.statusCode, problem(r).code]).toEqual([403, 'scope_missing'])
    const c = await ro.req('POST', '/documents', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })
    expect([c.statusCode, problem(c).code]).toEqual([403, 'scope_missing'])
  })
})

describe('müşteri görünümü', () => {
  it('yalnız customer görünürlüklü belge/diyagram; repo yolu ve öneri sayısı gizli; yazma yasak', async () => {
    w = await b3Env()
    const p = await w.project('SR', { visibility: 'customer' })
    const pub = await w.doc(p.id, { title: 'Müşteri planı', visibility: 'customer' })
    const priv = await w.doc(p.id, { title: 'İç not' })
    const dgPub = await w.diagram(p.id, { visibility: 'customer', title: 'Müşteri akışı' })
    const dgPriv = await w.diagram(p.id, { title: 'İç akış' })
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    const list = body(await w.ceo('GET', '/documents'))
    expect(list.items.map((x: { id: string }) => x.id)).toEqual([pub.id])
    expect((await w.ceo('GET', `/documents/${priv.id}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/documents/${priv.id}/versions`)).statusCode).toBe(404)
    expect(body(await w.ceo('GET', '/diagrams')).items.map((x: { id: string }) => x.id)).toEqual([dgPub.id])
    expect((await w.ceo('GET', `/diagrams/${dgPriv.id}`)).statusCode).toBe(404)
    expect(body(await w.ceo('GET', `/documents/${pub.id}`))).toMatchObject({ sourcePath: null, syncState: 'none', pendingProposals: 0 })
    const patch = await w.ceoMatch('PATCH', `/documents/${pub.id}`, `W/"${pub.id}:1"`, { title: 'x' })
    expect([patch.statusCode, problem(patch).code]).toEqual([403, 'customer_view_readonly'])
    expect((await w.ceo('POST', '/documents', { body: { projectId: p.id, title: 'x' } })).statusCode).toBe(403)
  })
})

describe('diyagram sürümleri', () => {
  it('oluştur, PATCH gövde → sürüm 2, yapısal fark, kopuk kenar/yinelenen düğüm 422, etiket gizli karakteri', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const g = await w.diagram(p.id)
    expect(g).toMatchObject({ key: 'SR-DGM1', versionN: 1, nodeCount: 2, rowVersion: 1 })
    const next = { ...DIAGRAM, nodes: [...DIAGRAM.nodes.map((n) => (n.id === 'b' ? { ...n, label: 'Karar', status: 'doing' } : n)), { id: 'c', label: 'Bitir', kind: 'süreç', status: null, x: 240, y: 0 }], edges: [...DIAGRAM.edges, { id: 'e2', source: 'b', target: 'c' }] }
    const r = await w.ceoMatch('PATCH', `/diagrams/${g.id}`, `W/"${g.id}:1"`, { body: next, summary: 'bitir eklendi' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ versionN: 2, nodeCount: 3 })
    expect(body(await w.ceo('GET', `/diagrams/${g.id}/diff`))).toMatchObject({ from: 1, to: 2, nodes: { added: ['c'], removed: [], changed: ['b'] }, edges: { added: ['e2'], removed: [], changed: [] } })
    expect(body(await w.ceo('GET', `/diagrams/${g.id}/versions/1`)).body.nodes).toHaveLength(2)
    expect(() => w.env.db.prepare('UPDATE diagram_version SET body = ? WHERE diagram_id = ?').run('{}', g.id)).toThrow(/diagram_version_immutable/)

    const bad = (b: object) => w.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'x', body: b } })
    expect((await bad({ nodes: [], edges: [{ id: 'e', source: 'x', target: 'y' }] })).statusCode).toBe(422)
    expect((await bad({ nodes: [DIAGRAM.nodes[0], DIAGRAM.nodes[0]], edges: [] })).statusCode).toBe(422)
    const hid = await bad({ nodes: [{ ...DIAGRAM.nodes[0], label: 'a​b' }], edges: [] })
    expect([hid.statusCode, problem(hid).code]).toEqual([422, 'hidden_characters'])
  })

  it('ajan diyagramı doğrudan değiştiremez; öneri → CEO kabulü; soru iğnesi (düğüm var olmalı, aynı proje)', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const other = await w.project('IA')
    const a = await w.agent('writer', ['read', 'write:docs', 'write:questions'])
    const g = await w.diagram(p.id)
    const patch = await a.req('PATCH', `/diagrams/${g.id}`, { body: { title: 'x' }, headers: { 'if-match': `W/"${g.id}:1"` } })
    expect([patch.statusCode, problem(patch).code]).toEqual([403, 'agent_not_allowed'])

    const nb = { ...DIAGRAM, nodes: [...DIAGRAM.nodes, { id: 'c', label: 'Yeni', kind: 'dış', status: null, x: 1, y: 1 }] }
    const pr = await a.req('POST', `/diagrams/${g.id}/proposals`, { body: { body: nb, summary: 'düğüm' } })
    expect(pr.statusCode, pr.body).toBe(201)
    const acc = await w.ceoMatch('POST', `/diagrams/${g.id}/proposals/${body(pr).id}:accept`, `W/"${g.id}:1"`, {})
    expect(acc.statusCode, acc.body).toBe(200)
    expect(body(acc)).toMatchObject({ versionN: 2, nodeCount: 3 })

    const q = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Bu dal nereye?' } }))
    const qOther = body(await w.ceo('POST', '/questions', { body: { projectId: other.id, title: 'Başka' } }))
    const pin = await a.req('POST', `/diagrams/${g.id}/pins`, { body: { nodeId: 'c', questionId: q.id } })
    expect(pin.statusCode, pin.body).toBe(201)
    expect(body(pin)).toMatchObject({ nodeId: 'c', edgeId: null, questionId: q.id, by: 'writer' })
    expect((await a.req('POST', `/diagrams/${g.id}/pins`, { body: { nodeId: 'yok', questionId: q.id } })).statusCode).toBe(422)
    expect((await a.req('POST', `/diagrams/${g.id}/pins`, { body: { nodeId: 'a', questionId: qOther.id } })).statusCode).toBe(422)
    expect((await a.req('POST', `/diagrams/${g.id}/pins`, { body: { nodeId: 'a', edgeId: 'e1', questionId: q.id } })).statusCode).toBe(422)
    expect(body(await w.ceo('GET', `/diagrams/${g.id}/pins`))).toHaveLength(1)
  })
})

describe('belge yorumları', () => {
  it('CEO ve write:comments ajanı yorum yazar; müşteri görünümünde iç yorum görünmez', async () => {
    w = await b3Env()
    const p = await w.project('SR', { visibility: 'customer' })
    const d = await w.doc(p.id, { visibility: 'customer' })
    const a = await w.agent('commenter', ['read', 'write:comments'])
    expect((await a.req('POST', `/documents/${d.id}/comments`, { body: { text: 'ajan yorumu' } })).statusCode).toBe(201)
    expect((await w.ceo('POST', `/documents/${d.id}/comments`, { body: { text: 'CEO yorumu' } })).statusCode).toBe(201)
    expect(body(await w.ceo('GET', `/documents/${d.id}/comments`)).map((c: { author: string }) => c.author)).toEqual(['commenter', 'ceo'])
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect(body(await w.ceo('GET', `/documents/${d.id}/comments`))).toEqual([])
  })
})
