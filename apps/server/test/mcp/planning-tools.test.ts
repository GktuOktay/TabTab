import { afterEach, describe, expect, it } from 'vitest'
import { body } from '../work/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// WP-3: planlama araçları. Ajan okur ve ister/risk/teslim/rapor açar; metin `untrusted` altında; güncelleme aracı yok.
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
})
