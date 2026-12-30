import { afterEach, describe, expect, it } from 'vitest'
import { mcpEnv, type McpEnv } from '../mcp/env.js'
import { idemKey, type Agent } from '../work/env.js'

// spec-0041 AC-11: eşik bildirimleri ve "doldu" denetim olayı (iki sayaç).
let m: McpEnv
afterEach(async () => m?.close())

interface Ctx {
  a: Agent
  projectId: string
}
async function setup(requestLimit: number | null, writeLimit: number | null = null): Promise<Ctx> {
  m = await mcpEnv()
  const a = await m.agent('counter-a', ['read', 'write:issues'])
  const projectId = (await m.project('SR')).id
  m.env.db.prepare('UPDATE agent SET daily_request_limit = ?, daily_write_limit = ? WHERE id = ?').run(requestLimit, writeLimit, a.id)
  return { a, projectId }
}
const read = async (s: Ctx): Promise<number> => (await s.a.req('GET', '/projects')).statusCode
const reads = async (s: Ctx, times: number): Promise<number[]> => {
  const out: number[] = []
  for (let i = 0; i < times; i++) out.push(await read(s))
  return out
}
const write = async (s: Ctx): Promise<number> => (await s.a.req('POST', '/issues', { body: { projectId: s.projectId, title: 'x' }, headers: { 'idempotency-key': idemKey() } })).statusCode
/** Süren ve bekleyen sayaç yazımı biter. */
const saved = (): Promise<void> => m.env.services.quota.close()
const restart = async (): Promise<void> => {
  await saved()
  ;(m.env.services.quota as unknown as { tallies: Map<string, unknown> }).tallies.clear()
}
const titles = (): string[] => (m.env.db.prepare("SELECT title FROM notification WHERE to_path = '/ayarlar/ajanlar' ORDER BY rowid").all() as Array<{ title: string }>).map((r) => r.title)
const full = () => m.env.auditRows("action='agentQuotaFull'")
const stored = (): unknown => m.env.db.prepare('SELECT COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(writes), 0) AS writes FROM agent_usage_day').get()

const NEAR_REQ = "counter-a günlük istek kotasının yüzde 80'ine ulaştı"
const FULL_REQ = "counter-a günlük istek kotası doldu; 03:00'te yenilenir"
const NEAR_WRITE = "counter-a günlük yazma kotasının yüzde 80'ine ulaştı"
const FULL_WRITE = "counter-a günlük yazma kotası doldu; 03:00'te yenilenir"

describe('istek kotası', () => {
  it('sınır 10: eşzamanlı çağrılarda 8 ve 10 için birer bildirim, bir denetim olayı; sonrası ve yeniden açılış yenisini üretmez', async () => {
    const s = await setup(10)
    const codes = await Promise.all(Array.from({ length: 12 }, () => read(s)))
    expect(codes.filter((c) => c === 200)).toHaveLength(10)
    await saved()
    expect(titles()).toEqual([NEAR_REQ, FULL_REQ])
    expect(full()).toHaveLength(1)
    expect(full()[0]).toMatchObject({ actor_kind: 'system', record_type: 'agent', record_id: 'counter-a' })
    await restart()
    expect(await reads(s, 2)).toEqual([429, 429])
    await saved()
    expect(titles()).toHaveLength(2)
    expect(full()).toHaveLength(1)
  })

  it('bildirim yalnız dahilidir, acil değildir ve ajan ekranına bağlanır', async () => {
    const s = await setup(1)
    await read(s)
    await saved()
    expect(m.env.db.prepare("SELECT kind, urgent, visibility, to_path FROM notification WHERE to_path = '/ayarlar/ajanlar'").all()).toEqual([{ kind: 'bildirim', urgent: 0, visibility: 'internal', to_path: '/ayarlar/ajanlar' }])
  })

  it('sınır 3: yalnız "doldu" gider', async () => {
    const s = await setup(3)
    await reads(s, 3)
    await saved()
    expect(titles()).toEqual([FULL_REQ])
    expect(full()).toHaveLength(1)
  })

  it('iki eşiği birden geçen tek yazım iki bildirimi de gönderir', async () => {
    const s = await setup(10)
    const batch = Array.from({ length: 10 }, (_, id) => ({ jsonrpc: '2.0', id, method: 'tools/list' }))
    await m.env.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${s.a.token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, payload: JSON.stringify(batch) })
    await saved()
    expect(titles()).toEqual([NEAR_REQ, FULL_REQ])
    expect(full()).toHaveLength(1)
  })

  it('bildirim yazılamazsa sayaç da yazılmaz; sonraki yazım ikisini birlikte işler', async () => {
    const s = await setup(1)
    m.env.db.exec("CREATE TRIGGER t_fail BEFORE INSERT ON notification BEGIN SELECT RAISE(ABORT, 'test_fail'); END")
    expect(await read(s)).toBe(200)
    await saved()
    expect(stored()).toEqual({ requests: 0, writes: 0 })
    expect(titles()).toEqual([])
    expect(full()).toEqual([])
    m.env.db.exec('DROP TRIGGER t_fail')
    await saved()
    expect(stored()).toEqual({ requests: 1, writes: 0 })
    expect(titles()).toEqual([FULL_REQ])
    expect(full()).toHaveLength(1)
  })
})

describe('yazma kotası', () => {
  it('sınır 10: eşzamanlı yazmalarda 8 ve 10 için birer bildirim, bir denetim olayı; sonrası ve yeniden açılış yenisini üretmez', async () => {
    const s = await setup(null, 10)
    const codes = await Promise.all(Array.from({ length: 12 }, () => write(s)))
    expect(codes.filter((c) => c === 201)).toHaveLength(10)
    expect(titles()).toEqual([NEAR_WRITE, FULL_WRITE])
    expect(full()).toHaveLength(1)
    await restart()
    expect(await write(s)).toBe(429)
    expect(titles()).toHaveLength(2)
    expect(full()).toHaveLength(1)
  })

  it('sınır 3: yalnız "doldu" gider', async () => {
    const s = await setup(null, 3)
    for (let i = 0; i < 3; i++) expect(await write(s)).toBe(201)
    expect(titles()).toEqual([FULL_WRITE])
    expect(full()).toHaveLength(1)
  })

  it('geri alınan yazma bildirim ve denetim olayı bırakmaz', async () => {
    const s = await setup(null, 1)
    m.env.db.exec("CREATE TRIGGER t_fail BEFORE INSERT ON issue BEGIN SELECT RAISE(ABORT, 'test_fail'); END")
    expect(await write(s)).toBe(500)
    expect(titles()).toEqual([])
    expect(full()).toEqual([])
    expect(stored()).toMatchObject({ writes: 0 })
  })
})
