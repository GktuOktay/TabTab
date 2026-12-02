import { afterEach, describe, expect, it } from 'vitest'
import { TOOLS } from '../../src/mcp/tools/index.js'
import { call, mcpEnv, type McpEnv } from './env.js'

// WP-4 (AC-16 P-4, AC-17 P-7): kapı kimliği tools/list'i süzgeçsiz görür, yazma yetkisi çağrıda denetlenir; idempotency tekrarı.
let m: McpEnv
afterEach(async () => m?.close())

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
const H = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }

async function setup() {
  m = await mcpEnv()
  const p = await m.project('SR')
  const { spec } = await m.spec(p.id, 2)
  const gate = await m.agent('agency-gate', ['read', 'gate:spec-critic'])
  expect((await m.submit(spec.id)).statusCode).toBe(200)
  return { p, spec, gate, gc: await m.client(gate.token) }
}

describe('AC-16: kapı kimliği initialize + tools/list', () => {
  it('initialize 200; tools/list 200 ve sayı TOOLS.length (kapsama göre süzülmez)', async () => {
    const { gate } = await setup()
    const auth = { authorization: `Bearer ${gate.token}`, ...H }
    const init = await m.raw(auth, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } } })
    expect(init.status).toBe(200)
    const list = await m.raw(auth)
    expect(list.status).toBe(200)
    const body = await list.text()
    const json = body.startsWith('{') ? JSON.parse(body) : JSON.parse(body.split('\n').find((l) => l.startsWith('data:'))!.slice(5))
    expect(json.result.tools).toHaveLength(TOOLS.length)
  })

  it('create_issue ve revise_spec kapı kimliğine yasak', async () => {
    const { p, spec, gc } = await setup()
    const ci = await call(gc, 'create_issue', { projectId: p.id, title: 'x', idempotencyKey: 'key-create-0001' })
    expect(ci.isError).toBe(true)
    expect(['scope_missing', 'forbidden']).toContain(ci.s.code)
    const rs = await call(gc, 'revise_spec', { id: spec.id, ifRowVersion: 1, body: 'yeni gövde', note: 'deneme', idempotencyKey: 'key-revise-0001' })
    expect(rs.isError).toBe(true)
    expect(['scope_missing', 'forbidden']).toContain(rs.s.code)
    expect(m.count('issue')).toBe(0)
  })
})

describe('AC-17: idempotency', () => {
  it('aynı anahtar + aynı girdi: replayed, tek sonuç, tek audit satırı', async () => {
    const { spec, gc } = await setup()
    const args = { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'passed', reportSha256: HASH, idempotencyKey: 'key-gate-00001' }
    const a = await call(gc, 'record_gate_result', args)
    expect(a.isError, JSON.stringify(a.s)).toBe(false)
    expect(a.meta.replayed).toBeUndefined()
    const b = await call(gc, 'record_gate_result', args)
    expect(b.isError).toBe(false)
    expect(b.meta.replayed).toBe(true)
    expect(b.s).toEqual(a.s)
    expect(m.count('gate_result')).toBe(1)
    expect(m.env.auditRows("action = 'passGate'")).toHaveLength(1)
  })

  it('aynı anahtar + başka girdi: 422 idempotency_mismatch, yazım yok', async () => {
    const { spec, gc } = await setup()
    const args = { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'passed', reportSha256: HASH, idempotencyKey: 'key-gate-00002' }
    expect((await call(gc, 'record_gate_result', args)).isError).toBe(false)
    const other = await call(gc, 'record_gate_result', { ...args, reportSha256: 'b'.repeat(64) })
    expect(other.isError).toBe(true)
    expect(other.s.code).toBe('idempotency_mismatch')
    expect(m.count('gate_result')).toBe(1)
  })
})
