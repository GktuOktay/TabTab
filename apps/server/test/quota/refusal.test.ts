import { afterEach, describe, expect, it, vi } from 'vitest'
import { call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, idemKey, problem, type Agent } from '../work/env.js'

// spec-0041 AC-4..AC-7: günlük yazma kotası reddi.
let m: McpEnv
afterEach(async () => {
  vi.restoreAllMocks()
  await m?.close()
})

const SCOPES = ['read', 'write:issues', 'write:comments', 'write:questions']

const writes = (agentId: string): number => (m.env.db.prepare('SELECT COALESCE(SUM(writes), 0) AS n FROM agent_usage_day WHERE agent_id = ?').get(agentId) as { n: number }).n
const setLimit = (agentId: string, limit: number | null): void => void m.env.db.prepare('UPDATE agent SET daily_write_limit = ? WHERE id = ?').run(limit, agentId)
const issues = (): number => m.count('issue')

interface Ctx {
  a: Agent
  projectId: string
  issueId: string
}
/** Sınır 1 ve bir yazma yapılmış: kota dolu. */
async function setup(full = true): Promise<Ctx> {
  m = await mcpEnv()
  const a = await m.agent('writer-a', SCOPES)
  const projectId = (await m.project('SR')).id
  const s = { a, projectId, issueId: (await m.issue(projectId)).id }
  if (full) {
    setLimit(a.id, 1)
    expect((await create(s)).statusCode).toBe(201)
  }
  return s
}
const create = (s: Ctx, key = idemKey(), title = 'x') => s.a.req('POST', '/issues', { body: { projectId: s.projectId, title }, headers: { 'idempotency-key': key } })
const comment = async (s: Ctx, key = idem()) => call(await m.client(s.a.token), 'comment', { recordType: 'issue', id: s.issueId, text: 'yorum', idempotencyKey: key })

describe('sınırda eşzamanlılık', () => {
  it('bir kala eşzamanlı iki yazmadan biri başarılı, öbürü 429; tek yeni kayıt, sayaç sınıra eşit', async () => {
    const s = await setup(false)
    setLimit(s.a.id, 3)
    expect((await create(s)).statusCode).toBe(201)
    expect((await create(s)).statusCode).toBe(201)
    const before = issues()
    // İkisi de ön denetimi geçmeden hiçbiri işleme girmez: ret işlem içindedir.
    const { quota } = m.env.services
    const precheck = quota.assertWriteLeft.bind(quota)
    const both = Promise.withResolvers<void>()
    let passed = 0
    vi.spyOn(quota, 'assertWriteLeft').mockImplementation(async (id) => {
      await precheck(id)
      if (++passed === 2) both.resolve()
      await both.promise
    })
    const charge = vi.spyOn(m.env.services.quota, 'charge')
    const rs = await Promise.all([create(s), create(s)])
    expect(charge).toHaveBeenCalledTimes(2)
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 429])
    expect(problem(rs.find((r) => r.statusCode === 429)!).subcode).toBe('daily_write_quota')
    expect(issues()).toBe(before + 1)
    expect(writes(s.a.id)).toBe(3)
  })

  it('ön denetime girmeyen ack_answers dolu kotada işlem içinde 429 alır; imleç ve sayaç değişmez', async () => {
    const s = await setup()
    const cursors = (): unknown[] => m.env.db.prepare('SELECT * FROM agent_cursor').all()
    const before = cursors()
    const c = await m.client(s.a.token)
    const charge = vi.spyOn(m.env.services.quota, 'charge')
    const r = await call(c, 'ack_answers', { upTo: 1 })
    expect(charge).toHaveBeenCalledTimes(1)
    expect(r.s).toMatchObject({ code: 'rate_limited', subcode: 'daily_write_quota', status: 429 })
    expect(cursors()).toEqual(before)
    expect(writes(s.a.id)).toBe(1)
  })
})

describe('ret yanıtı', () => {
  it('REST: 429, rate_limited, daily_write_quota ve Retry-After; MCP aracı retryAfterSeconds taşır', async () => {
    const s = await setup(false)
    m.env.clock.set('2026-11-18T23:59:00.000Z')
    setLimit(s.a.id, 1)
    expect((await create(s)).statusCode).toBe(201)
    const r = await create(s)
    expect(r.statusCode).toBe(429)
    expect(r.headers['content-type']).toContain('application/problem+json')
    expect(r.headers['retry-after']).toBe('60')
    expect(r.json()).toMatchObject({ code: 'rate_limited', subcode: 'daily_write_quota' })
    const t = await comment(s)
    expect(t.isError).toBe(true)
    expect(t.s).toMatchObject({ code: 'rate_limited', subcode: 'daily_write_quota', status: 429, retryAfterSeconds: 60, auditId: null })
    expect(t.text).toContain('rate_limited/daily_write_quota')
  })

  it('yazma işaretli çağrı ön denetimde reddedilir: işlem açılmaz', async () => {
    const s = await setup()
    const c = await m.client(s.a.token)
    const charge = vi.spyOn(m.env.services.quota, 'charge')
    expect((await create(s)).statusCode).toBe(429)
    expect((await s.a.req('POST', '/answers:ack', { body: { upTo: 0 } })).statusCode).toBe(429)
    expect((await call(c, 'comment', { recordType: 'issue', id: s.issueId, text: 'yorum' })).s).toMatchObject({ subcode: 'daily_write_quota' })
    expect(charge).not.toHaveBeenCalled()
  })
})

describe('dolu kotada süren işler', () => {
  it('okuma 200 döner; işlenmiş anahtarın tekrarı saklı yanıtı verir', async () => {
    const s = await setup(false)
    // Eksik kanalın ilk açılışı gerçek bir yazmadır; kota dolmadan açılır.
    expect((await m.ceo('GET', '/chat/channels')).statusCode).toBe(200)
    const [rest, tool] = [idemKey(), idem()]
    const first = await create(s, rest)
    const said = await comment(s, tool)
    setLimit(s.a.id, 2)
    expect((await create(s)).statusCode).toBe(429)
    expect((await s.a.req('GET', '/projects')).statusCode).toBe(200)
    expect((await s.a.req('GET', '/chat/channels')).statusCode).toBe(200)
    const again = await create(s, rest)
    expect([again.statusCode, again.headers['idempotency-replayed'], body(again).id]).toEqual([201, 'true', body(first).id])
    const replay = await comment(s, tool)
    expect([replay.isError, replay.meta['replayed'], replay.s]).toEqual([false, true, said.s])
    expect(writes(s.a.id)).toBe(2)
  })

  it('kota yüzünden reddedilen anahtar ertesi gün aynı gövdeyle bir kez işlenir', async () => {
    const s = await setup()
    const [rest, tool] = [idemKey(), idem()]
    const before = issues()
    expect((await create(s, rest, 'yarın')).statusCode).toBe(429)
    expect((await comment(s, tool)).isError).toBe(true)
    m.env.clock.set(new Date(m.env.clock.now().getTime() + 86_400_000).toISOString())
    setLimit(s.a.id, 2)
    const ok = await create(s, rest, 'yarın')
    const again = await create(s, rest, 'yarın')
    expect([ok.statusCode, again.statusCode, body(again).id]).toEqual([201, 201, body(ok).id])
    expect(issues()).toBe(before + 1)
    expect((await comment(s, tool)).isError).toBe(false)
    expect(writes(s.a.id)).toBe(3)
  })
})

describe('retler', () => {
  it('art arda 50 ret token duraklatmaz, ret sayacını artırmaz ve denetim satırı yazmaz', async () => {
    const s = await setup()
    const c = await m.client(s.a.token)
    const denials = vi.spyOn(m.env.services.agents, 'noteCeoActionDenied')
    const rows = m.env.auditRows().length
    for (let i = 0; i < 25; i++) {
      // ack_answers işlem içinde, REST yazması ön denetimde reddedilir.
      expect((await call(c, 'ack_answers', { upTo: 0 })).s).toMatchObject({ subcode: 'daily_write_quota' })
      expect(problem(await create(s)).subcode).toBe('daily_write_quota')
    }
    expect(denials).not.toHaveBeenCalled()
    expect(m.env.auditRows()).toHaveLength(rows)
    expect(m.env.db.prepare('SELECT paused_at FROM agent_token WHERE id = ?').get(s.a.tokenId)).toEqual({ paused_at: null })
    setLimit(s.a.id, null)
    expect((await create(s)).statusCode).toBe(201)
  })
})
