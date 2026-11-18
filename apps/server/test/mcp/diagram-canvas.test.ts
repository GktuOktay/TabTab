import { afterEach, describe, expect, it } from 'vitest'
import { diagramOverlay } from '@tabtab/api-contract'
import { body, etagOf } from '../work/env.js'
import { DIAGRAM } from '../b3/env.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// WP-6: tuval iki yönlü etkileşim. İğne konuşması (CEO + ajan), CEO işareti -> ajan için iş, öneri katmanı verisi,
// öneri kabulü yeni sürüm üretir. Hepsi uçtan uca (REST + MCP).
let m: McpEnv
afterEach(async () => m?.close())

const CANARY = 'KANARYA-TUVAL'

describe('diyagram tuvali', () => {
  it('iğne konuşması: CEO ve ajan mesaj yazar; read_diagram iğne + mesajı untrusted altında verir', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const g = body(await m.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'Akış', body: DIAGRAM } }))
    const a = await m.agent('writer', ALL_SCOPES)
    const c = await m.client(a.token)
    const q = body(await m.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Bu dal nereye?' } }))
    const pin = body(await m.ceo('POST', `/diagrams/${g.id}/pins`, { body: { nodeId: 'b', questionId: q.id } }))

    expect((await m.ceo('POST', `/diagrams/${g.id}/pins/${pin.id}/messages`, { body: { text: `${CANARY} CEO notu` } })).statusCode).toBe(201)
    const ans = await call(c, 'answer_pin', { idOrKey: g.key, pinId: pin.id, text: `${CANARY} ajan yanıtı` })
    expect(ans.isError, JSON.stringify(ans.s)).toBe(false)
    expect(ans.meta.auditId).toBeTruthy()
    expect((await call(c, 'answer_pin', { idOrKey: g.key, pinId: 'yok', text: 'x' })).s.code).toBe('not_found')

    const th = body(await m.ceo('GET', `/diagrams/${g.id}/pin-threads`))
    expect(th).toHaveLength(1)
    expect(th[0]).toMatchObject({ nodeId: 'b', question: { key: 'SR-S1' } })
    expect(th[0].messages.map((x: { role: string }) => x.role)).toEqual(['ceo', 'agent'])

    const read = await call(c, 'read_diagram', { idOrKey: g.id })
    expect(read.s.pins).toMatchObject([{ id: pin.id, nodeId: 'b', questionKey: 'SR-S1', messageCount: 2 }])
    expect(read.s.untrusted.pins[0].messages.map((x: { text: string }) => x.text)).toEqual([`${CANARY} CEO notu`, `${CANARY} ajan yanıtı`])
    expect(JSON.stringify(read.s, (k, x) => (k === 'untrusted' ? undefined : x))).not.toContain(CANARY)
    // soruyu cevaplamaz: durum açık
    expect(body(await m.ceo('GET', `/questions/${q.id}`)).status).toBe('open')
  })

  it('CEO işareti: düğümler + istek -> bağlı iş; ajan read_diagram ve list_issues ile görür; ajan işaretleyemez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const g = body(await m.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'Akış', body: DIAGRAM } }))
    const a = await m.agent('writer', ALL_SCOPES)
    expect((await a.req('POST', `/diagrams/${g.id}/marks`, { body: { nodeIds: ['a'], text: 'x' } })).statusCode).toBe(403)

    expect((await m.ceo('POST', `/diagrams/${g.id}/marks`, { body: { nodeIds: ['yok'], text: 'burayı değiştir' } })).statusCode).toBe(422)
    expect((await m.ceo('POST', `/diagrams/${g.id}/marks`, { body: { nodeIds: ['a', 'a'], text: 'burayı değiştir' } })).statusCode).toBe(422)
    const r = await m.ceo('POST', `/diagrams/${g.id}/marks`, { body: { nodeIds: ['a', 'b'], text: `${CANARY} ödeme adımı eksik` } })
    expect(r.statusCode, r.body).toBe(201)
    const mark = body(r)
    expect(mark).toMatchObject({ nodeIds: ['a', 'b'], by: 'ceo', baseVersion: 1, issueKey: 'SR-1' })
    expect(m.count('diagram_mark')).toBe(1)

    const c = await m.client(a.token)
    const read = await call(c, 'read_diagram', { idOrKey: g.key })
    expect(read.s.marks).toMatchObject([{ id: mark.id, nodeIds: ['a', 'b'], issueKey: 'SR-1', baseVersion: 1 }])
    expect(read.s.untrusted.marks).toEqual([{ markId: mark.id, text: `${CANARY} ödeme adımı eksik` }])
    const issues = await call(c, 'list_issues', {})
    expect(JSON.stringify(issues.s)).toContain('SR-1')
    expect(m.env.auditRows("action = 'createDiagramMark' AND result = 'ok'")).toHaveLength(1)
  })

  it('müşteri görünümü iğne ve işaretleri görmez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR', { visibility: 'customer' })
    const g = body(await m.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'Akış', body: DIAGRAM, visibility: 'customer' } }))
    await m.ceo('POST', `/diagrams/${g.id}/marks`, { body: { nodeIds: ['a'], text: 'iç not' } })
    expect(body(await m.ceo('GET', `/diagrams/${g.id}/marks`))).toHaveLength(1)
    await m.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect(body(await m.ceo('GET', `/diagrams/${g.id}/marks`))).toEqual([])
    expect(body(await m.ceo('GET', `/diagrams/${g.id}/pin-threads`))).toEqual([])
    expect((await m.ceo('POST', `/diagrams/${g.id}/marks`, { body: { nodeIds: ['a'], text: 'x' } })).statusCode).toBeGreaterThanOrEqual(400)
  })

  it('not ve grup düğümleri: şema doğrular (grup olmayan ebeveyn reddedilir); öneri katmanı verisi; kabul yeni sürüm üretir', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const g = body(await m.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'Akış', body: DIAGRAM } }))
    const a = await m.agent('writer', ALL_SCOPES)
    const c = await m.client(a.token)

    const grup = { id: 'g1', label: 'Çekirdek', kind: 'süreç', status: null, x: -10, y: -10, shape: 'grup', w: 300, h: 120 }
    const not = { id: 'n1', label: 'Hatırlatma', kind: 'süreç', status: null, x: 50, y: 90, shape: 'not' }
    const bad = { ...DIAGRAM, nodes: [...DIAGRAM.nodes, { ...not, parentId: 'a' }] }
    expect((await m.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'x', body: bad } })).statusCode).toBe(422)

    const next = { ...DIAGRAM, nodes: [{ ...DIAGRAM.nodes[0], parentId: 'g1', label: 'Başla!' }, DIAGRAM.nodes[1], grup, { ...not, parentId: 'g1' }].filter((n) => n.id !== 'b'), edges: [] }
    const pr = await call(c, 'propose_diagram_change', { idOrKey: g.id, body: next, summary: 'grupla, notu ekle, b sil' })
    expect(pr.isError, JSON.stringify(pr.s)).toBe(false)

    const props = body<Array<{ id: string; body: string; stale: boolean }>>(await m.ceo('GET', `/diagrams/${g.id}/proposals`))
    expect(props).toHaveLength(1)
    const cur = body(await m.ceo('GET', `/diagrams/${g.id}`))
    const ov = diagramOverlay(cur.body, JSON.parse(props[0]!.body))
    expect(ov.nodes).toEqual({ g1: 'added', n1: 'added', a: 'changed', b: 'removed' })
    expect(ov.edges).toEqual({ e1: 'removed' })
    expect(ov.counts).toEqual({ added: 2, removed: 2, changed: 1 })

    const acc = await m.ceoMatch('POST', `/diagrams/${g.id}/proposals/${props[0]!.id}:accept`, etagOf(await m.ceo('GET', `/diagrams/${g.id}`)), {})
    expect(acc.statusCode, acc.body).toBe(200)
    expect(body(acc)).toMatchObject({ versionN: 2, nodeCount: 3 })
    const vs = body<Array<{ n: number; source: string; author: string }>>(await m.ceo('GET', `/diagrams/${g.id}/versions`))
    expect(vs.map((v) => [v.n, v.source])).toEqual([[1, 'ui'], [2, 'proposal']])
    expect(vs[1]!.author).toBe('writer')
  })
})
