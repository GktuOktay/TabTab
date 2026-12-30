import { afterEach, describe, expect, it } from 'vitest'
import { recheckAuthority, runInContext } from '../../src/core/tx.js'
import { openDatabase } from '../../src/db/connection.js'
import { call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, idemKey, type Agent } from '../work/env.js'

// spec-0041 AC-3: günlük yazma sayacı; çağrının yardımcı olmayan ilk COMMIT'i bir sayılır.
let m: McpEnv
afterEach(async () => m?.close())

const SCOPES = ['read', 'write:issues', 'write:comments', 'write:questions']

const writes = (agentId: string): number => (m.env.db.prepare('SELECT COALESCE(SUM(writes), 0) AS n FROM agent_usage_day WHERE agent_id = ?').get(agentId) as { n: number }).n

async function setup(): Promise<{ a: Agent; projectId: string; issueId: string }> {
  m = await mcpEnv()
  const a = await m.agent('writer-a', SCOPES)
  const projectId = (await m.project('SR')).id
  return { a, projectId, issueId: (await m.issue(projectId)).id }
}
const create = (a: Agent, projectId: string, key = idemKey()) => a.req('POST', '/issues', { body: { projectId, title: 'x' }, headers: { 'idempotency-key': key } })

describe('sayılan yazmalar', () => {
  it('REST yazması, MCP yazma aracı, ack_answers ve REST ack birer sayılır', async () => {
    const s = await setup()
    expect((await create(s.a, s.projectId)).statusCode).toBe(201)
    expect(writes(s.a.id)).toBe(1)
    const c = await m.client(s.a.token)
    expect((await call(c, 'comment', { recordType: 'issue', id: s.issueId, text: 'yorum', idempotencyKey: idem() })).isError).toBe(false)
    expect(writes(s.a.id)).toBe(2)
    // Kayıt değiştirmeden COMMIT olan çağrılar.
    expect((await call(c, 'ack_answers', { upTo: 0 })).isError).toBe(false)
    expect(writes(s.a.id)).toBe(3)
    expect((await s.a.req('POST', '/answers:ack', { body: { upTo: 0 } })).statusCode).toBe(200)
    expect(writes(s.a.id)).toBe(4)
  })

  it('iki işlem açan çağrı bir sayılır; aux işlem ve CEO sayılmaz', async () => {
    const s = await setup()
    const { adb, services } = m.env
    const authority = recheckAuthority(
      `agent:${s.a.id}`,
      () => {},
      () => services.quota.charge(s.a.id),
    )
    const noop = async (): Promise<void> => {}
    await runInContext(authority, () => adb.tx(noop, { aux: true }))
    expect(writes(s.a.id)).toBe(0)
    await runInContext(authority, async () => {
      await adb.tx(noop)
      await adb.tx(noop)
      await adb.tx(noop, { critical: true })
    })
    expect(writes(s.a.id)).toBe(1)
    expect((await m.ceo('POST', '/issues', { body: { projectId: s.projectId, title: 'x' } })).statusCode).toBe(201)
    expect(m.env.db.prepare('SELECT COUNT(*) AS n FROM agent_usage_day WHERE writes > 0').get()).toEqual({ n: 1 })
  })
})

describe('sayılmayanlar', () => {
  it('okuma, sohbet okuması, yetki reddi, doğrulama hatası ve tekrar oynatma yazma sayacını değiştirmez', async () => {
    const s = await setup()
    // Eksik kanalın ilk açılışı gerçek bir yazmadır; ölçümden önce açılır.
    expect((await m.ceo('GET', '/chat/channels')).statusCode).toBe(200)
    const key = idemKey()
    expect((await create(s.a, s.projectId, key)).statusCode).toBe(201)
    expect(writes(s.a.id)).toBe(1)
    expect((await s.a.req('GET', '/projects')).statusCode).toBe(200)
    expect((await s.a.req('GET', '/chat/channels')).statusCode).toBe(200)
    expect((await s.a.req('GET', '/chat/channels')).statusCode).toBe(200)
    const audits = m.env.auditRows().length
    expect((await s.a.req('POST', '/agents', { body: { id: 'x', displayName: 'x' } })).statusCode).toBe(403)
    expect(m.env.auditRows().length).toBe(audits + 1)
    expect((await s.a.req('POST', '/issues', { body: {}, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(422)
    expect((await create(s.a, s.projectId, key)).statusCode).toBe(201)
    expect(writes(s.a.id)).toBe(1)
  })

  it('503 write_busy ve geri alınan çağrı sayılmaz', async () => {
    const s = await setup()
    expect((await s.a.req('GET', '/projects')).statusCode).toBe(200)
    const other = openDatabase(m.env.path)
    other.exec('BEGIN IMMEDIATE')
    try {
      const r = await create(s.a, s.projectId)
      expect(r.statusCode).toBe(503)
      expect(r.json()).toMatchObject({ code: 'write_busy' })
    } finally {
      other.exec('ROLLBACK')
      other.close()
    }
    m.env.db.exec("CREATE TRIGGER t_fail BEFORE INSERT ON issue BEGIN SELECT RAISE(ABORT, 'test_fail'); END")
    expect((await create(s.a, s.projectId)).statusCode).toBe(500)
    expect(writes(s.a.id)).toBe(0)
    expect(body(await s.a.req('GET', '/projects'))).toBeDefined()
  }, 20_000)
})
