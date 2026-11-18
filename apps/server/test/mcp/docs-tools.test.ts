import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf } from '../work/env.js'
import { DIAGRAM, PNG } from '../b3/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// KA-B3-8: MCP belge/diyagram/arama araçları. Ajan okur ve öneri yazar; kabul aracı yok; metin `untrusted` altında.
let m: McpEnv
afterEach(async () => m?.close())

const CANARY = 'KANARYA-BELGE-METNI'

describe('belge araçları', () => {
  it('list/read: gövde, başlık ve yorumlar yalnız untrusted altında; sürüm seçimi; kapsam dışı not_found', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const ia = await m.project('IA')
    const d = body(await m.ceo('POST', '/documents', { body: { projectId: sr.id, title: `${CANARY} başlık`, body: `v1 ${CANARY}`, book: `${CANARY} kitap` } }))
    await m.ceoMatch('PATCH', `/documents/${d.id}`, `W/"${d.id}:1"`, { body: `v2 ${CANARY}` })
    await m.ceo('POST', `/documents/${d.id}/comments`, { body: { text: `${CANARY} yorum` } })
    const other = body(await m.ceo('POST', '/documents', { body: { projectId: ia.id, title: 'başka' } }))
    const a = await m.agent('reader', ['read'], ['SR'])
    const c = await m.client(a.token)

    const list = await call(c, 'list_documents', {})
    expect(list.isError, JSON.stringify(list.s)).toBe(false)
    expect(list.s.items).toHaveLength(1)
    expect(list.s.items[0]).toMatchObject({ key: 'SR-DOK1', versionN: 2, kind: 'belge' })
    const plain = (v: unknown): string => JSON.stringify(v, (k, x) => (k === 'untrusted' ? undefined : x))
    expect(plain(list.s)).not.toContain(CANARY)
    expect(list.s.items[0].untrusted).toEqual({ title: `${CANARY} başlık`, book: `${CANARY} kitap` })

    const read = await call(c, 'read_document', { idOrKey: 'SR-DOK1' })
    expect(read.s.document).toMatchObject({ currentVersionN: 2, versionN: 2, format: 'markdown' })
    expect(read.s.untrusted.body).toBe(`v2 ${CANARY}`)
    expect(read.s.untrusted.comments).toMatchObject([{ author: 'ceo', text: `${CANARY} yorum` }])
    expect(plain(read.s)).not.toContain(CANARY)
    const v1 = await call(c, 'read_document', { idOrKey: d.id, versionN: 1 })
    expect(v1.s.document).toMatchObject({ currentVersionN: 2, versionN: 1 })
    expect(v1.s.untrusted.body).toBe(`v1 ${CANARY}`)
    expect((await call(c, 'read_document', { idOrKey: other.id })).s.code).toBe('not_found')
    expect((await call(c, 'read_document', { idOrKey: d.id, versionN: 9 })).s.code).toBe('not_found')
  })

  it('propose_document_change: yalnız öneri; belge değişmez; CEO kabul edince sürüm; same_body, kapsam ve idempotency', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const d = body(await m.ceo('POST', '/documents', { body: { projectId: p.id, title: 'Plan', body: 'ilk' } }))
    const ro = await m.agent('ro', ['read'])
    expect((await call(await m.client(ro.token), 'propose_document_change', { idOrKey: d.id, body: 'x' })).s.code).toBe('scope_missing')

    const a = await m.agent('writer', ALL_SCOPES)
    const c = await m.client(a.token)
    const key = idem()
    const r = await call(c, 'propose_document_change', { idOrKey: d.key, body: '# yeni\n<script>alert(1)</script>', summary: 'taslak', idempotencyKey: key })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(r.s).toMatchObject({ baseVersion: 1, status: 'pending' })
    expect(r.meta.auditId).toBeTruthy()
    // aynı anahtar: aynı sonuç, ikinci öneri yok
    const again = await call(c, 'propose_document_change', { idOrKey: d.key, body: '# yeni\n<script>alert(1)</script>', summary: 'taslak', idempotencyKey: key })
    expect(again.s.proposalId).toBe(r.s.proposalId)
    expect(m.count('proposal')).toBe(1)
    // belge değişmedi
    expect(body(await m.ceo('GET', `/documents/${d.id}`))).toMatchObject({ body: 'ilk', versionN: 1, pendingProposals: 1 })
    const same = await call(c, 'propose_document_change', { idOrKey: d.id, body: 'ilk' })
    expect([same.isError, same.s.code, same.s.subcode]).toEqual([true, 'rule_violation', 'same_body'])

    // CEO kabul eder: süzülmüş gövde yeni sürüm olur
    const g = await m.ceo('GET', `/documents/${d.id}`)
    const acc = await m.ceoMatch('POST', `/documents/${d.id}/proposals/${r.s.proposalId}:accept`, etagOf(g), {})
    expect(acc.statusCode, acc.body).toBe(200)
    expect(body(acc).body).toBe('# yeni\nalert(1)')
    expect(m.env.auditRows("action = 'proposeDocChange' AND result = 'ok'").map((x) => [x.actor_kind, x.via])).toEqual([['agent', 'mcp']])
  })
})

describe('diyagram ve arama araçları', () => {
  it('list/read diyagram (gövde untrusted), öneri, arama (parça untrusted, kapsam, müşteri görünümü etkilemez)', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const ia = await m.project('IA')
    const g = body(await m.ceo('POST', '/diagrams', { body: { projectId: sr.id, title: `${CANARY} akış`, body: { ...DIAGRAM, nodes: DIAGRAM.nodes.map((n) => ({ ...n, label: `${CANARY} ${n.label}` })) } } }))
    await m.ceo('POST', '/documents', { body: { projectId: sr.id, title: 'Zebrakuyruk belgesi', body: `ayrıntı ${CANARY}` } })
    await m.ceo('POST', '/documents', { body: { projectId: ia.id, title: 'Zebrakuyruk başka', body: 'x' } })
    const a = await m.agent('writer', ALL_SCOPES, ['SR'])
    const c = await m.client(a.token)

    const list = await call(c, 'list_diagrams', {})
    expect(list.s.items).toMatchObject([{ key: 'SR-DGM1', nodeCount: 2, versionN: 1 }])
    const read = await call(c, 'read_diagram', { idOrKey: g.id })
    expect(read.s.untrusted.body.nodes).toHaveLength(2)
    expect(JSON.stringify(read.s, (k, x) => (k === 'untrusted' ? undefined : x))).not.toContain(CANARY)

    const nb = { ...DIAGRAM, nodes: [...DIAGRAM.nodes, { id: 'c', label: 'Yeni', kind: 'dış', status: null, x: 5, y: 5 }] }
    const pr = await call(c, 'propose_diagram_change', { idOrKey: g.id, body: nb, summary: 'düğüm ekle' })
    expect(pr.isError, JSON.stringify(pr.s)).toBe(false)
    expect(body(await m.ceo('GET', `/diagrams/${g.id}`))).toMatchObject({ versionN: 1, nodeCount: 2, pendingProposals: 1 })
    // bozuk gövde şema reddi
    expect((await call(c, 'propose_diagram_change', { idOrKey: g.id, body: { nodes: [], edges: [{ id: 'e', source: 'x', target: 'y' }] } })).isError).toBe(true)

    const s = await call(c, 'search_records', { q: 'zebrakuyruk' })
    expect(s.isError, JSON.stringify(s.s)).toBe(false)
    expect(s.s.items).toHaveLength(1) // yalnız SR (token kapsamı)
    expect(s.s.items[0]).toMatchObject({ type: 'document', key: 'SR-DOK1' })
    expect(s.s.items[0].untrusted.title).toBe('Zebrakuyruk belgesi')
    expect(JSON.stringify(s.s, (k, x) => (k === 'untrusted' ? undefined : x))).not.toMatch(/Zebrakuyruk/i)
    expect((await call(c, 'search_records', { q: 'zebrakuyruk', type: 'issue' })).s.items).toEqual([])
    expect((await call(c, 'search_records', { q: '' })).isError).toBe(true)
    void PNG
  })

  it('araç listesinde kabul/ret/uygulama yok; yazma araçları yalnız propose_*', async () => {
    m = await mcpEnv()
    const a = await m.agent('all', ALL_SCOPES)
    const { tools } = await (await m.client(a.token)).listTools()
    const names = tools.map((t) => t.name)
    for (const n of ['list_documents', 'read_document', 'propose_document_change', 'list_diagrams', 'read_diagram', 'propose_diagram_change', 'search_records']) expect(names).toContain(n)
    // WP-10: create_document yalnız iç markdown TASLAĞI açar (var olanı değiştirmez, yayımlayamaz); öteki yazma araçları yalnız propose_*.
    expect(names.filter((n) => /document|diagram|proposal/.test(n) && !/^(list|read|propose)_/.test(n))).toEqual(['create_document'])
  })
})
