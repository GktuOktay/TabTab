import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body } from '../work/env.js'

// spec-0044 AC-12: `GET /audit` beyan edilen kuyruk zamanını yalnız işaretli satırda döner.
let m: McpEnv
afterEach(async () => m?.close())

type Row = { actor: string | { id: string }; action: string; at: string; result: string; queuedAt?: string }

describe('spec-0044 AC-12: GET /audit queuedAt', () => {
  it('işaretli satırda queuedAt vardır, öteki satırlarda alan yoktur; ajan yalnız kendi satırlarını görür', async () => {
    m = await mcpEnv()
    const a = await m.agent('queue-a', ALL_SCOPES)
    const b = await m.agent('queue-b', ALL_SCOPES)
    const issueId = (await m.issue((await m.project('SR')).id)).id
    m.env.clock.set('2026-11-18T10:00:00.000Z')
    const line = { recordType: 'issue', id: issueId }
    const ca = await m.client(a.token)
    const claimed = '2026-11-17T08:30:00Z'
    expect((await call(ca, 'comment', { ...line, text: 'queued', queuedAt: claimed, idempotencyKey: idem() })).isError).toBe(false)
    expect((await call(ca, 'comment', { ...line, text: 'direct' })).isError).toBe(false)
    expect((await call(await m.client(b.token), 'comment', { ...line, text: 'other' })).isError).toBe(false)

    const all = body<{ items: Row[] }>(await m.ceo('GET', '/audit?limit=100')).items
    const marked = all.filter((r) => 'queuedAt' in r)
    expect(marked.map((r) => [r.queuedAt, r.at, r.result])).toEqual([[claimed, '2026-11-18T10:00:00.000Z', 'ok']])
    expect(all.length).toBeGreaterThan(marked.length)
    expect(all.some((r) => 'payload_json' in r || 'queued_at' in r)).toBe(false)

    const own = body<{ items: Row[] }>(await a.req('GET', '/audit?limit=100')).items
    expect(own.map((r) => r.queuedAt)).toEqual([undefined, claimed])
    const others = body<{ items: Row[] }>(await b.req('GET', '/audit?limit=100')).items
    expect(others).toHaveLength(1)
    expect('queuedAt' in others[0]!).toBe(false)
  })
})
