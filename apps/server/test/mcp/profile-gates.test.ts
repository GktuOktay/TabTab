import { WORKER_AGENT_SCOPES } from '@tabtab/domain'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { call, mcpEnv, type McpEnv } from './env.js'

// spec-0040 REQ-6: kapı araçları çalışan ajan şablonunun dışındadır.
let m: McpEnv
const clients: Client[] = []
afterEach(async () => {
  await Promise.allSettled(clients.splice(0).map((c) => c.close()))
  await m?.close()
})

describe('AC-6 çalışan ajan şablonu kapı sonucu yazmaz, bulgu kapatmaz', () => {
  it('REST 403 scope_missing, /mcp ve /mcp/desk araç hatası; kayıtlar değişmez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 2)
    await m.submit(spec.id)
    const critic = await m.agent('agency-gate', ['read', 'gate:spec-critic'])
    expect((await m.gate(critic, spec.id, 'spec-critic', 1, 'failed', [{ severity: 'low', text: 'bulgu' }])).statusCode).toBe(200)
    const finding = (await m.getSpec(spec.id)).spec.findings[0].id as string
    const snapshot = () => JSON.stringify([m.env.db.prepare('SELECT * FROM gate_result').all(), m.env.db.prepare('SELECT * FROM spec_finding').all()])
    const before = snapshot()

    const worker = await m.agent('worker', [...WORKER_AGENT_SCOPES])
    const rest = [await m.gate(worker, spec.id, 'spec-critic'), await worker.req('POST', `/specs/${spec.id}/findings/${finding}:close`, { body: { note: 'kapat' } })]
    for (const r of rest) expect([r.statusCode, problem(r).code], r.body).toEqual([403, 'scope_missing'])

    const desk = new Client({ name: 'test', version: '0.0.0' })
    await desk.connect(new StreamableHTTPClientTransport(new URL(`${m.url}/desk`), { requestInit: { headers: { authorization: `Bearer ${worker.token}` } } }))
    clients.push(desk)
    for (const c of [await m.client(worker.token), desk]) {
      for (const r of [
        await call(c, 'record_gate_result', { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'passed' }),
        await call(c, 'close_finding', { specId: spec.id, findingId: finding, note: 'kapat' }),
      ]) expect([r.isError, r.s.code]).toEqual([true, 'scope_missing'])
    }
    expect(snapshot()).toBe(before)
  })
})
