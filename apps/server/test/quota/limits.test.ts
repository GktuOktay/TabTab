import { afterEach, describe, expect, it } from 'vitest'
import { recEnv, type RecEnv } from '../records/env.js'
import { body, idemKey, problem, type Agent } from '../work/env.js'

// spec-0041 AC-12 (ve AC-13 varsayılanı): sınırı CEO koyar, değiştirir, kaldırır.
let m: RecEnv
afterEach(async () => m?.close())

interface Ctx {
  a: Agent
  projectId: string
}
async function setup(): Promise<Ctx> {
  m = await recEnv()
  const a = await m.agent('counter-a', ['read', 'write:issues'])
  return { a, projectId: (await m.project('SR')).id }
}
const patch = (payload: Record<string, unknown>) => m.ceo('PATCH', '/agents/counter-a', { body: payload })
const view = async () => body(await m.ceo('GET', '/agents/counter-a'))
const read = async (s: Ctx): Promise<number> => (await s.a.req('GET', '/projects')).statusCode
const write = async (s: Ctx): Promise<number> => (await s.a.req('POST', '/issues', { body: { projectId: s.projectId, title: 'x' }, headers: { 'idempotency-key': idemKey() } })).statusCode
const changes = () => m.env.auditRows("action='agentLimitsChanged'").map((r) => JSON.parse(String(r.payload_json)) as unknown)
const storedRequests = (): number => (m.env.db.prepare('SELECT COALESCE(SUM(requests), 0) AS n FROM agent_usage_day').get() as { n: number }).n
const limits = (): unknown => m.env.db.prepare("SELECT daily_request_limit AS r, daily_write_limit AS w, display_name AS name FROM agent WHERE id = 'counter-a'").get()

describe('günlük sınırlar', () => {
  it('yeni ajanda iki sınır da boştur', async () => {
    await setup()
    expect(await view()).toMatchObject({ dailyRequestLimit: null, dailyWriteLimit: null, usage: [] })
  })

  it('koyma, değiştirme ve kaldırma sonraki çağrıda geçerlidir; denetim eski ve yeni değeri taşır', async () => {
    const s = await setup()
    const set = await patch({ dailyRequestLimit: 1, dailyWriteLimit: 1 })
    expect(set.statusCode).toBe(200)
    expect(body(set)).toMatchObject({ dailyRequestLimit: 1, dailyWriteLimit: 1 })
    expect([await write(s), await write(s)]).toEqual([201, 429])
    expect((await patch({ dailyRequestLimit: 10, dailyWriteLimit: 2 })).statusCode).toBe(200)
    expect([await write(s), await write(s)]).toEqual([201, 429])
    expect((await patch({ dailyWriteLimit: null })).statusCode).toBe(200)
    expect(await write(s)).toBe(201)
    expect(await view()).toMatchObject({ dailyRequestLimit: 10, dailyWriteLimit: null })
    expect(changes()).toEqual([
      { from: { dailyRequestLimit: null, dailyWriteLimit: null }, to: { dailyRequestLimit: 1, dailyWriteLimit: 1 } },
      { from: { dailyRequestLimit: 1, dailyWriteLimit: 1 }, to: { dailyRequestLimit: 10, dailyWriteLimit: 2 } },
      { from: { dailyRequestLimit: 10, dailyWriteLimit: 2 }, to: { dailyRequestLimit: 10, dailyWriteLimit: null } },
    ])
  })

  it('ad ve sınır birlikte değişebilir; yalnız ad değişince sınır denetimi yazılmaz', async () => {
    await setup()
    expect((await patch({ displayName: 'Yeni Ad' })).statusCode).toBe(200)
    expect(changes()).toEqual([])
    expect((await patch({ displayName: 'Daha Yeni', dailyRequestLimit: 1_000_000 })).statusCode).toBe(200)
    expect(limits()).toEqual({ r: 1_000_000, w: null, name: 'Daha Yeni' })
    expect(m.env.auditRows("action='agentRenamed'")).toHaveLength(2)
    expect(changes()).toHaveLength(1)
  })

  it('bekleyen istek farkı önce eski sınırla yazılır; kullanımın altına inen sınır bildirim üretmez', async () => {
    const s = await setup()
    await patch({ dailyRequestLimit: 5 })
    for (let i = 0; i < 3; i++) expect(await read(s)).toBe(200)
    expect((await patch({ dailyRequestLimit: 3 })).statusCode).toBe(200)
    expect(storedRequests()).toBe(3)
    expect(await read(s)).toBe(429)
    await m.env.services.quota.close()
    expect(m.env.db.prepare("SELECT title FROM notification WHERE to_path = '/ayarlar/ajanlar'").all()).toEqual([])
  })

  it('ajan token’ı sınırı değiştiremez', async () => {
    const s = await setup()
    await patch({ dailyRequestLimit: 5 })
    const r = await s.a.req('PATCH', '/agents/counter-a', { body: { dailyRequestLimit: 1_000_000 } })
    expect(r.statusCode).toBe(403)
    expect(problem(r).code).toBe('agent_not_allowed')
    expect(limits()).toMatchObject({ r: 5 })
    expect(changes()).toHaveLength(1)
  })

  it.each([0, -1, 1.5, '5', 1_000_001])('geçersiz değer %j 422 alır, veri değişmez', async (value) => {
    await setup()
    await patch({ dailyRequestLimit: 5, dailyWriteLimit: 5 })
    for (const field of ['dailyRequestLimit', 'dailyWriteLimit']) expect((await patch({ [field]: value, displayName: 'x' })).statusCode).toBe(422)
    expect(limits()).toEqual({ r: 5, w: 5, name: 'counter-a' })
    expect(changes()).toHaveLength(1)
  })

  it('boş gövde ve tanınmayan alan 422; olmayan ajan 404', async () => {
    await setup()
    expect((await patch({})).statusCode).toBe(422)
    expect((await patch({ dailyRequestLimit: 5, nope: 1 })).statusCode).toBe(422)
    expect((await m.ceo('PATCH', '/agents/yok-ajan', { body: { dailyRequestLimit: 5 } })).statusCode).toBe(404)
  })
})

describe('AgentView.usage', () => {
  it('son 7 UTC gününü verir; bugün henüz yazılmamış istekleri de içerir', async () => {
    const s = await setup()
    m.env.clock.set('2026-11-18T12:00:00.000Z')
    const insert = m.env.db.prepare('INSERT INTO agent_usage_day (agent_id, day, requests, writes) VALUES (?, ?, ?, ?)')
    insert.run(s.a.id, '2026-11-11', 9, 9)
    insert.run(s.a.id, '2026-11-12', 4, 2)
    for (let i = 0; i < 5; i++) await read(s)
    await write(s)
    expect(storedRequests()).toBeLessThan(19)
    const expected = [
      { day: '2026-11-12', requests: 4, writes: 2 },
      { day: '2026-11-18', requests: 6, writes: 1 },
    ]
    expect((await view()).usage).toEqual(expected)
    expect((body(await m.ceo('GET', '/agents')) as unknown as Array<{ usage: unknown }>)[0]!.usage).toEqual(expected)
  })
})
