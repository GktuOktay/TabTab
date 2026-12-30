import { afterEach, describe, expect, it, vi } from 'vitest'
import { call, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, idemKey, problem, type Agent } from '../work/env.js'

// spec-0041 AC-1, AC-2, AC-8 ve AC-4/5/7'nin istek kotası parçaları.
let m: McpEnv
afterEach(async () => {
  vi.restoreAllMocks()
  await m?.close()
})

const SCOPES = ['read', 'write:issues', 'write:comments']

/** Bellekteki sayaç (son gün); tabloya yazım eşiklere bağlı olduğundan anlık sayı buradan okunur. */
const used = (agentId: string): number => {
  const tallies = (m.env.services.quota as unknown as { tallies: Map<string, { days: Map<string, { used: number }> }> }).tallies
  return [...(tallies.get(agentId)?.days.values() ?? [])].at(-1)?.used ?? 0
}
const setLimit = (agentId: string, limit: number | null): void => void m.env.db.prepare('UPDATE agent SET daily_request_limit = ? WHERE id = ?').run(limit, agentId)
const post = (url: string, token: string, payload: string, type?: string) =>
  m.env.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', ...(type ? { 'content-type': type } : {}) }, payload })
const rpc = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/list' })
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }

async function setup(): Promise<Agent> {
  m = await mcpEnv()
  return m.agent('counter-a', SCOPES)
}

describe('istek sayımı', () => {
  it('REST: başarılı okuma, yetki reddi, doğrulama hatası ve tekrar oynatma birer sayılır', async () => {
    const a = await setup()
    const p = await m.project('SR')
    expect((await a.req('GET', '/projects')).statusCode).toBe(200)
    expect(used(a.id)).toBe(1)
    expect((await a.req('POST', '/agents', { body: { id: 'x', displayName: 'x' } })).statusCode).toBe(403)
    expect(used(a.id)).toBe(2)
    expect((await a.req('POST', '/issues', { body: {}, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(422)
    expect(used(a.id)).toBe(3)
    const o = { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } }
    const first = await a.req('POST', '/issues', o)
    const again = await a.req('POST', '/issues', o)
    expect([first.statusCode, again.statusCode]).toEqual([201, 201])
    expect(body(again).id).toBe(body(first).id)
    expect(used(a.id)).toBe(5)
  })

  it('REST: dakikalık yazma sınırı reddi, çözülemeyen gövde ve CEO çağrısı sayılmaz', async () => {
    const a = await setup()
    for (let i = 0; i < 30; i++) await a.req('POST', '/issues', { body: {}, headers: { 'idempotency-key': idemKey() } })
    const over = await a.req('POST', '/issues', { body: {}, headers: { 'idempotency-key': idemKey() } })
    expect(over.statusCode).toBe(429)
    expect(problem(over).subcode).toBeUndefined()
    expect(used(a.id)).toBe(30)
    expect((await post('/api/v1/issues', a.token, '{', 'application/json')).statusCode).toBe(400)
    expect((await post('/api/v1/issues', a.token, '<a/>', 'text/xml')).statusCode).toBe(415)
    expect((await m.ceo('GET', '/projects')).statusCode).toBe(200)
    expect(used(a.id)).toBe(30)
  })

  it('MCP: her ileti bir istek; initialize, tools/list, boş ve 101 iletili gövde birer sayılır', async () => {
    const a = await setup()
    const send = async (payload: string, type: string | undefined, total: number) => {
      await post('/mcp', a.token, payload, type)
      expect(used(a.id), payload.slice(0, 80)).toBe(total)
    }
    const json = 'application/json'
    await send(JSON.stringify(INIT), json, 1)
    await send(JSON.stringify(rpc(2)), json, 2)
    await send(JSON.stringify([rpc(3), rpc(4), rpc(5)]), json, 5)
    await send('[]', json, 6)
    await send('', undefined, 7)
    await send(JSON.stringify(Array.from({ length: 101 }, (_, i) => rpc(i))), json, 8)
    await send(JSON.stringify(Array.from({ length: 100 }, (_, i) => rpc(i))), json, 108)
    await send('{', json, 108)
    expect((await m.env.app.inject({ method: 'GET', url: '/mcp', headers: { authorization: `Bearer ${a.token}` } })).statusCode).toBe(405)
    expect(used(a.id)).toBe(108)
  })

  it('MCP araç düzeyindeki dakikalık yazma reddi istek sayılır', async () => {
    const a = await setup()
    const p = await m.project('SR')
    const i = await m.issue(p.id)
    const c = await m.client(a.token)
    for (let n = 1; n <= 30; n++) await call(c, 'comment', { recordType: 'issue', id: i.id, text: `yorum ${n}` })
    const before = used(a.id)
    expect((await call(c, 'comment', { recordType: 'issue', id: i.id, text: 'fazla' })).s).toMatchObject({ code: 'rate_limited' })
    expect(used(a.id)).toBe(before + 1)
  })

  it('iki token ve üç yol aynı satırı artırır; yeni token sürdürür; öbür ajan değişmez', async () => {
    const a = await setup()
    const other = await m.agent('counter-b', SCOPES)
    await other.req('GET', '/projects')
    const issue = async (): Promise<{ tokenId: string; token: string }> => {
      const grant = { scopes: SCOPES, projects: ['*'], ttlDays: 14 }
      const s = await m.env.signed(m.session, m.auth, { subjectType: 'token', subjectId: a.id, bind: grant })
      return body(await m.ceo('POST', `/agents/${a.id}/tokens`, { body: { ...grant, ...s } }))
    }
    const second = await issue()
    await a.req('GET', '/projects')
    await post('/mcp', second.token, JSON.stringify(rpc(1)), 'application/json')
    await post('/mcp/desk', a.token, JSON.stringify(rpc(1)), 'application/json')
    expect(used(a.id)).toBe(3)
    expect((await m.ceo('DELETE', `/agents/${a.id}/tokens/${a.tokenId}`, { body: { reason: 'yenileme' } })).statusCode).toBe(204)
    const third = await issue()
    await post('/mcp', third.token, JSON.stringify(rpc(1)), 'application/json')
    expect(used(a.id)).toBe(4)
    expect(used(other.id)).toBe(1)
    await m.env.app.close()
    expect(m.env.db.prepare('SELECT agent_id, requests FROM agent_usage_day ORDER BY agent_id').all()).toEqual([
      { agent_id: a.id, requests: 4 },
      { agent_id: other.id, requests: 1 },
    ])
  })

  it('23:59:59.999 reddi 00:00:00.000 ile kalkar; yeni günün satırı 1 ile başlar, önceki değişmez', async () => {
    const a = await setup()
    setLimit(a.id, 2)
    m.env.clock.set('2026-11-18T23:59:59.999Z')
    const codes: number[] = []
    for (let i = 0; i < 3; i++) codes.push((await a.req('GET', '/projects')).statusCode)
    expect(codes).toEqual([200, 200, 429])
    m.env.clock.set('2026-11-19T00:00:00.000Z')
    expect((await a.req('GET', '/projects')).statusCode).toBe(200)
    await m.env.app.close()
    expect(m.env.db.prepare('SELECT day, requests FROM agent_usage_day ORDER BY day').all()).toEqual([
      { day: '2026-11-18', requests: 2 },
      { day: '2026-11-19', requests: 1 },
    ])
  })
})

describe('istek kotası reddi', () => {
  it('sınır 10 iken eşzamanlı 20 çağrının tam 10 tanesi kabul edilir', async () => {
    const a = await setup()
    setLimit(a.id, 10)
    const rs = await Promise.all(Array.from({ length: 20 }, () => a.req('GET', '/projects')))
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(10)
    expect(rs.filter((r) => r.statusCode === 429)).toHaveLength(10)
    expect(used(a.id)).toBe(10)
  })

  it('eşzamanlı ilk çağrılar tek okumayı paylaşır ve sınırı aşmaz', async () => {
    const a = await setup()
    setLimit(a.id, 10)
    const get = vi.spyOn(m.env.adb, 'get')
    const rs = await Promise.allSettled(Array.from({ length: 20 }, () => m.env.services.quota.count(a.id, 1)))
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(10)
    expect(get.mock.calls.filter(([sql]) => sql.includes('FROM agent_usage_day'))).toHaveLength(1)
    expect(used(a.id)).toBe(10)
  })

  it('REST ve MCP aynı 429 yanıtını alır; Retry-After UTC gece yarısına kalan saniyedir', async () => {
    const a = await setup()
    setLimit(a.id, 1)
    m.env.clock.set('2026-11-18T23:59:00.000Z')
    expect((await a.req('GET', '/projects')).statusCode).toBe(200)
    for (const r of [await a.req('GET', '/projects'), await post('/mcp', a.token, JSON.stringify(rpc(1)), 'application/json')]) {
      expect(r.statusCode).toBe(429)
      expect(r.headers['content-type']).toContain('application/problem+json')
      expect(r.headers['retry-after']).toBe('60')
      expect(r.json()).toMatchObject({ code: 'rate_limited', subcode: 'daily_request_quota' })
    }
    m.env.clock.set('2026-11-18T23:59:59.999Z')
    expect((await a.req('GET', '/projects')).headers['retry-after']).toBe('1')
  })

  it('kalan hakkı aşan çok iletili gövde bütünüyle reddedilir ve sayılmaz', async () => {
    const a = await setup()
    setLimit(a.id, 2)
    expect((await post('/mcp', a.token, JSON.stringify([rpc(1), rpc(2), rpc(3)]), 'application/json')).statusCode).toBe(429)
    expect(used(a.id)).toBe(0)
  })

  it('art arda 50 ret token duraklatmaz, ret sayacını artırmaz ve denetim satırı yazmaz', async () => {
    const a = await setup()
    setLimit(a.id, 1)
    await a.req('GET', '/projects')
    await m.env.services.quota.settle(a.id) // eşik bildiriminin denetim satırı beklenmeden yazılır
    const rows = m.env.auditRows().length
    for (let i = 0; i < 50; i++) {
      const r = i < 20 ? await a.req('POST', '/agents', { body: { id: 'x', displayName: 'x' } }) : await a.req('GET', '/projects')
      expect(problem(r).subcode).toBe('daily_request_quota')
    }
    expect(m.env.auditRows()).toHaveLength(rows)
    expect(m.env.db.prepare('SELECT paused_at FROM agent_token WHERE id = ?').get(a.tokenId)).toEqual({ paused_at: null })
    setLimit(a.id, null)
    expect((await a.req('GET', '/projects')).statusCode).toBe(200)
    expect(used(a.id)).toBe(2)
  })
})

describe('sohbet kanal listesi', () => {
  it('kanallar varken ajan okuması ekleme denemez', async () => {
    const a = await setup()
    await m.project('SR')
    expect((await a.req('GET', '/chat/channels')).statusCode).toBe(200)
    // Tetikleyici ON CONFLICT DO NOTHING eklemesinde de çalışır.
    m.env.db.exec("CREATE TRIGGER t_no_channel BEFORE INSERT ON chat_channel BEGIN SELECT RAISE(ABORT, 'no_insert'); END")
    expect((await a.req('GET', '/chat/channels')).statusCode).toBe(200)
  })
})
