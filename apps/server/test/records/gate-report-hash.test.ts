import { afterEach, describe, expect, it } from 'vitest'
import { call, mcpEnv, ALL_SCOPES, type McpEnv } from '../mcp/env.js'

// WP-3 (AC-14, AC-15 sunucu, AC-31 sütun): agency-gate sonucu rapor özeti ister; uyarı satırı yazılmaz; imza kartı özeti görür.
let m: McpEnv
afterEach(async () => m?.close())

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'

async function setup() {
  m = await mcpEnv()
  const p = await m.project('SR')
  const { spec } = await m.spec(p.id, 2)
  const author = await m.agent('spec-writer', ALL_SCOPES)
  void author
  const gate = await m.agent('agency-gate', ['read', 'gate:spec-critic', 'gate:appsec'])
  expect((await m.submit(spec.id)).statusCode).toBe(200)
  return { spec, gc: await m.client(gate.token) }
}
const rec = (specId: string, extra: Record<string, unknown>) => ({ specId, versionN: 1, gate: 'spec-critic', status: 'passed', ...extra })

describe('kapı sonucu rapor özeti', () => {
  it('AC-14: özet ile başarı; özet audit yüküne ve spec görünümüne girer; gateTokenWarning yok', async () => {
    const { spec, gc } = await setup()
    const r = await call(gc, 'record_gate_result', rec(spec.id, { reportSha256: HASH }))
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(m.env.auditRows("action = 'gateTokenWarning'")).toHaveLength(0)
    const row = m.env.db.prepare('SELECT report_sha256 AS h FROM gate_result WHERE spec_id = ?').get(spec.id) as { h: string }
    expect(row.h).toBe(HASH)
    const got = await m.getSpec(spec.id)
    expect((got.spec.gates as Array<{ name: string; reportSha256?: string | null }>).find((g) => g.name === 'spec-critic')?.reportSha256).toBe(HASH)
    expect(m.env.db.prepare("SELECT payload_json AS payload FROM audit_event WHERE action = 'passGate' ORDER BY seq DESC LIMIT 1").get()).toMatchObject({ payload: expect.stringContaining(HASH) })
  })

  it('AC-14: özet yok veya hex değil → 422, yazım yok', async () => {
    const { spec, gc } = await setup()
    const miss = await call(gc, 'record_gate_result', rec(spec.id, {}))
    expect(miss.isError).toBe(true)
    const bad = await call(gc, 'record_gate_result', rec(spec.id, { reportSha256: 'xyz' }))
    expect(bad.isError).toBe(true)
    const upper = await call(gc, 'record_gate_result', rec(spec.id, { reportSha256: HASH.toUpperCase() }))
    expect(upper.isError).toBe(true)
    expect(m.count('gate_result')).toBe(0)
  })

  it('claude-code kimliği: özet isteğe bağlı, kapı kapsamı yoksa yasak', async () => {
    const { spec } = await setup()
    const cc = await m.agent('claude-code', ['read', 'write:specs'])
    const r = await call(await m.client(cc.token), 'record_gate_result', rec(spec.id, { reportSha256: HASH }))
    expect(r.isError).toBe(true)
    expect(r.s.code).toBe('scope_missing')
  })

  it('AC-31: sütun yalnız NULL kabul eden tek ADD COLUMN', async () => {
    m = await mcpEnv()
    const col = (m.env.db.prepare("PRAGMA table_info('gate_result')").all() as Array<{ name: string; notnull: number }>).find((c) => c.name === 'report_sha256')
    expect(col).toMatchObject({ notnull: 0 })
  })
})
