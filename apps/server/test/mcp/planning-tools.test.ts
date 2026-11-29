import { afterEach, describe, expect, it } from 'vitest'
import { body } from '../work/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// WP-3: planlama araçları. Ajan okur ve ister/risk/teslim/rapor açar; metin `untrusted` altında; update_* ajanın yetkili olduğu durumlarla sınırlıdır.
let m: McpEnv
afterEach(async () => m?.close())
const CANARY = 'KANARYA-PLAN-METNI'

describe('planlama araçları', () => {
  it('create_* kayıt açar (internal), list_* metni yalnız untrusted altında döner; kapsam dışı proje not_found', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const ia = await m.project('IA')
    const a = await m.agent('planner', ALL_SCOPES, ['SR'])
    const c = await m.client(a.token)
    const req = await call(c, 'create_requirement', { projectId: sr.id, title: `${CANARY} ister`, acceptance: [`${CANARY} ölçüt`], idempotencyKey: idem() })
    expect(req.isError, JSON.stringify(req.s)).toBe(false)
    expect(req.s).toMatchObject({ key: 'SR-R1', status: 'new' })
    const risk = await call(c, 'create_risk', { projectId: sr.id, title: `${CANARY} risk`, probability: 4, impact: 4, idempotencyKey: idem() })
    expect(risk.s.key).toBe('SR-RK1')
    const rep = await call(c, 'create_report', { projectId: sr.id, title: 'Rapor', body: `${CANARY} gövde`, idempotencyKey: idem() })
    expect(rep.s.key).toBe('SR-RP1')
    expect((await call(c, 'create_risk', { projectId: ia.id, title: 'x', probability: 1, impact: 1, idempotencyKey: idem() })).s.code).toBe('not_found')
    const k = idem()
    const r1 = await call(c, 'create_report', { projectId: sr.id, title: 'T', body: 'b', idempotencyKey: k })
    const r2 = await call(c, 'create_report', { projectId: sr.id, title: 'T', body: 'b', idempotencyKey: k })
    expect(r2.s.id).toBe(r1.s.id)

    const plain = (v: unknown): string => JSON.stringify(v, (key, x) => (key === 'untrusted' ? undefined : x))
    for (const [tool, expected] of [['list_requirements', 1], ['list_risks', 1], ['list_reports', 2], ['list_phases', 1]] as const) {
      const r = await call(c, tool, {})
      expect(r.isError, tool).toBe(false)
      expect(r.s.items, tool).toHaveLength(expected)
      expect(plain(r.s), tool).not.toContain(CANARY)
    }
    expect((await call(c, 'list_requirements', {})).s.items[0].untrusted.title).toBe(`${CANARY} ister`)
    expect((await call(c, 'read_report', { idOrKey: 'SR-RP1' })).s.untrusted.body).toBe(`${CANARY} gövde`)
    expect((await call(c, 'get_goal', { project: 'SR' })).s.goal).toBeNull()
    expect(body(await m.ceo('GET', '/requirements')).items[0].visibility).toBe('internal')
  })

  it("salt okuma token'ı yazamaz", async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const a = await m.agent('ro', ['read'])
    const r = await call(await m.client(a.token), 'create_risk', { projectId: sr.id, title: 'x', probability: 1, impact: 1, idempotencyKey: idem() })
    expect(r.isError).toBe(true)
  })

  it('update_requirement/risk/delivery: alan ve durum güncellenir, ifRowVersion çakışması, CEO kararı olan durumlar ve kapsam reddedilir', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const ia = await m.project('IA')
    const a = await m.agent('planner', ALL_SCOPES, ['SR'])
    const c = await m.client(a.token)
    const issue = await m.issue(sr.id, { title: 'İş', status: 'todo' })
    const req = (await call(c, 'create_requirement', { projectId: sr.id, title: 'İster', idempotencyKey: idem() })).s
    const risk = (await call(c, 'create_risk', { projectId: sr.id, title: 'Risk', probability: 2, impact: 2, idempotencyKey: idem() })).s
    const del = (await call(c, 'create_delivery', { projectId: sr.id, title: 'Teslim', issueIds: [issue.id], ci: 'passed', idempotencyKey: idem() })).s

    // ister: planlandı, kabul ölçütü; sonra çakışma
    const r1 = await call(c, 'update_requirement', { id: req.id, ifRowVersion: req.version, patch: { status: 'planned', acceptance: ['Çalışır'] }, idempotencyKey: idem() })
    expect(r1.isError, JSON.stringify(r1.s)).toBe(false)
    expect(r1.s).toMatchObject({ key: req.key, status: 'planned', changed: expect.arrayContaining(['status']) })
    expect((await call(c, 'update_requirement', { id: req.id, ifRowVersion: req.version, patch: { title: 'Eski sürümle' } })).s.code).toBe('precondition_failed')
    // CEO kararı: şema reddi (enum) ve servis reddi
    for (const status of ['rejected', 'delivered']) expect((await call(c, 'update_requirement', { id: req.id, ifRowVersion: r1.s.version, patch: { status } })).isError, status).toBe(true)
    const http = await (await m.client(a.token)).callTool({ name: 'update_requirement', arguments: { id: req.id, ifRowVersion: r1.s.version, patch: { title: 'Yeni başlık' } } })
    expect(http.isError).toBeFalsy()

    // risk: azaltılıyor, kapatılıyor; accepted reddedilir
    const k1 = await call(c, 'update_risk', { id: risk.id, ifRowVersion: risk.version, patch: { status: 'mitigating', mitigation: 'Önlem', probability: 1 } })
    expect(k1.s).toMatchObject({ status: 'mitigating', changed: expect.arrayContaining(['status']) })
    expect((await call(c, 'update_risk', { id: risk.id, ifRowVersion: k1.s.version, patch: { status: 'accepted' } })).isError).toBe(true)
    expect((await call(c, 'update_risk', { id: risk.id, ifRowVersion: k1.s.version, patch: { status: 'closed' } })).s.status).toBe('closed')
    expect((await call(c, 'update_risk', { id: risk.id, ifRowVersion: 99, patch: { title: 'x' } })).s.code).toBe('precondition_failed')

    // teslim: incelemeye hazır; delivered ajana kapalı
    const d1 = await call(c, 'update_delivery', { id: del.id, ifRowVersion: del.version, patch: { status: 'in_review', version: '1.0.0' } })
    expect(d1.isError, JSON.stringify(d1.s)).toBe(false)
    expect(d1.s.status).toBe('in_review')
    const d2 = await call(c, 'update_delivery', { id: del.id, ifRowVersion: d1.s.version, patch: { status: 'delivered' } })
    expect(d2.isError).toBe(true)
    // servis katmanı (şema bypass): HTTP ajan token'ı ile de delivered/accepted reddedilir
    const cur = await m.ceo('GET', `/deliveries/${del.id}`)
    const viaHttp = await a.req('PATCH', `/deliveries/${del.id}`, { body: { status: 'delivered' }, headers: { 'if-match': cur.headers.etag as string } })
    expect(viaHttp.statusCode, viaHttp.body).toBe(403)
    expect(body(await m.ceo('GET', `/deliveries/${del.id}`)).status).toBe('in_review')
    // CEO kabulü hâlâ çalışır
    const ceoDel = await m.ceo('GET', `/deliveries/${del.id}`)
    const acc = await m.ceoMatch('PATCH', `/deliveries/${del.id}`, ceoDel.headers.etag as string, { status: 'delivered' })
    expect(acc.statusCode, acc.body).toBe(200)

    // kapsam dışı proje ve salt okuma token'ı
    const other = (await m.ceo('POST', '/risks', { body: { projectId: ia.id, title: 'Dış', probability: 1, impact: 1 }, headers: { 'idempotency-key': idem() } })).json() as { id: string }
    expect((await call(c, 'update_risk', { id: other.id, ifRowVersion: 1, patch: { title: 'x' } })).s.code).toBe('not_found')
    const ro = await m.agent('ro2', ['read'])
    expect((await call(await m.client(ro.token), 'update_risk', { id: risk.id, ifRowVersion: 1, patch: { title: 'x' } })).isError).toBe(true)
  })
})
