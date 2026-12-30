import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AddressInfo } from 'node:net'
import { ALL_SCOPES, buildWorld, type World } from '../archive/matrix-kit.js'
import { call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'

// spec-0029 AC-6..AC-9: iş özeti yazma (kapsam, idempotency, kurallar) ve geri okuma.
let W: World
const clients: Client[] = []
const connect = async (id: string, scopes: string[] = ALL_SCOPES, projects: string[] = [W.A.code]): Promise<Client> => {
  const a = await W.w.agent(id, scopes, projects)
  return open(a.token)
}
const open = async (token: string): Promise<Client> => {
  const c = new Client({ name: 'test', version: '0.0.0' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(W.w.env.app.server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  clients.push(c)
  return c
}
const save = (c: Client, item: string, summary: string, extra: Record<string, unknown> = {}) => call(c, 'save_work_summary', { item, summary, ...extra })
const read = (c: Client, item: string) => call(c, 'get_work_summary', { item })
const stored = (item: string): string[] => (W.w.env.db.prepare('SELECT summary FROM runner_session WHERE item_id = ? AND summary IS NOT NULL').all(item) as Array<{ summary: string }>).map((r) => r.summary)
const archive = (at: string | null): void => void W.w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(at, W.A.id)

beforeAll(async () => {
  W = await buildWorld()
  archive(null) // dünya A projesini arşivli bırakır; bu testler açık projeyle başlar
  await W.w.env.app.listen({ port: 0, host: '127.0.0.1' })
}, 120_000)
afterAll(async () => {
  await Promise.allSettled(clients.map((c) => c.close()))
  await W?.w.close()
})

describe('AC-6 kapsam', () => {
  it('yalnız read kapsamı: 403 scope_missing, özet yazılmaz, work_summary kayıt türünde denied satırı; write:issues geçer', async () => {
    const ro = await connect('ro', ['read'])
    const r = await save(ro, W.ids.issue!, 'özet')
    expect([r.isError, r.s.code, r.s.status]).toEqual([true, 'scope_missing', 403])
    expect(stored(W.ids.issue!)).toEqual([])
    expect(W.w.env.auditRows("action='saveWorkSummary' AND result='denied' AND record_type='work_summary'")).toHaveLength(1)
    const rw = await connect('rw', ['read', 'write:issues'])
    expect((await save(rw, W.ids.issue!, 'özet')).isError).toBe(false)
  })
})

describe('AC-7 idempotency', () => {
  it('aynı anahtar+girdi ilk sonucu döner; farklı girdi idempotency_mismatch; anahtarsız son metin kalır', async () => {
    const c = await connect('idem')
    const ok = (): number => W.w.env.auditRows("action='saveWorkSummary' AND result='ok' AND actor_id='idem'").length
    const key = 'summary-key-0001'
    const first = await save(c, W.ids.spec!, 'bir', { idempotencyKey: key })
    const again = await save(c, W.ids.spec!, 'bir', { idempotencyKey: key })
    expect(again.s).toEqual(first.s)
    expect(first.s).toMatchObject({ itemKey: 'SK-1', itemKind: 'spec', chars: 3 })
    expect(ok()).toBe(1)
    const other = await save(c, W.ids.spec!, 'iki', { idempotencyKey: key })
    expect([other.s.code, other.s.status]).toEqual(['idempotency_mismatch', 422])
    expect(stored(W.ids.spec!)).toEqual(['bir'])
    expect((await save(c, W.ids.spec!, 'üç')).isError).toBe(false)
    expect((await save(c, W.ids.spec!, 'dört')).isError).toBe(false)
    expect(stored(W.ids.spec!)).toEqual(['dört'])
  })
})

describe('AC-8 kurallar', () => {
  it('kırpılır; boş ve 3201 karakter reddedilir, 3200 geçer', async () => {
    const c = await connect('len')
    for (const bad of ['', '   ', 'x'.repeat(3201)]) expect((await save(c, W.ids.issue!, bad)).isError, `${bad.length}`).toBe(true)
    expect((await save(c, W.ids.issue!, 'x'.repeat(3200))).s.chars).toBe(3200)
    expect((await save(c, W.ids.issue!, '  a  ')).s.chars).toBe(1)
  })

  it('beş kayıt türü, id ve anahtarla; denetimde kayıt türü var, metin yok', async () => {
    const c = await connect('kinds')
    for (const [kind, table] of [['issue', 'issue'], ['question', 'question'], ['spec', 'spec'], ['diagram', 'diagram'], ['approval', 'approval']] as const) {
      const id = W.ids[table]!
      const { key } = W.w.env.db.prepare(`SELECT key FROM ${table} WHERE id = ?`).get(id) as { key: string }
      expect((await save(c, id, `gizli-${kind}`)).s).toMatchObject({ itemKey: key, itemKind: kind })
      expect((await save(c, key, `gizli-${kind}`)).s).toMatchObject({ itemKey: key, itemKind: kind })
    }
    const rows = W.w.env.auditRows("action='saveWorkSummary' AND result='ok' AND actor_id='kinds'")
    expect(rows).toHaveLength(10)
    expect(new Set(rows.map((r) => (r as { record_type: string }).record_type))).toEqual(new Set(['issue', 'question', 'spec', 'diagram', 'approval']))
    expect(JSON.stringify(W.w.env.auditRows("action='saveWorkSummary'"))).not.toContain('gizli-')
  })

  it('kapsam dışı 404, arşivli proje 409 project_archived', async () => {
    const c = await connect('scoped')
    expect((await save(c, W.ids.issueB!, 'x')).s.code).toBe('not_found')
    archive('2026-12-01T00:00:00.000Z')
    try {
      const r = await save(c, W.ids.issue!, 'x')
      expect([r.s.status, r.s.subcode]).toEqual([409, 'project_archived'])
    } finally {
      archive(null)
    }
  })
})

describe('AC-9 get_work_summary', () => {
  it('yalnız kendi ajan kimliğinin son özeti untrusted altında; yoksa null; başka token aynı ajan okur', async () => {
    const w = await W.w.agent('reader', ALL_SCOPES, [W.A.code, W.B.code])
    const c = await open(w.token)
    expect((await read(c, W.ids.issue!)).s).toMatchObject({ itemKind: 'issue', summaryAt: null, untrusted: { summary: null } })
    await save(c, W.ids.issue!, 'eski')
    await save(c, W.ids.issue!, 'yeni')
    const r = await read(c, W.ids.issue!)
    expect(r.s).toMatchObject({ summaryAt: expect.any(String), untrusted: { summary: 'yeni' } })
    expect(r.text).not.toContain('yeni')
    const other = await connect('other', ['read'])
    expect((await read(other, W.ids.issue!)).s).toMatchObject({ summaryAt: null, untrusted: { summary: null } })
  })

  it('arşivli projedeki kayıt 404; aynı ajanın X-token’ı Y’deki özet için 404', async () => {
    const all = await W.w.agent('split', ALL_SCOPES, [W.A.code, W.B.code])
    const c = await open(all.token)
    expect((await save(c, W.ids.issueB!, 'B özeti')).isError).toBe(false)
    // aynı ajan kimliğinin yalnız A'ya izinli token'ı: izin listesi satırda daraltılır (imzalı ikinci token akışı bu testin konusu değil)
    W.w.env.db.prepare('UPDATE agent_token SET projects = ? WHERE id = ?').run(JSON.stringify([W.A.code]), all.tokenId)
    const onlyA = await open(all.token)
    expect((await read(onlyA, W.ids.issueB!)).s.code).toBe('not_found')
    await save(c, W.ids.issue!, 'A özeti')
    archive('2026-12-01T00:00:00.000Z')
    try {
      expect((await read(c, W.ids.issue!)).s.code).toBe('not_found')
    } finally {
      archive(null)
    }
  })

  it('başkasının istediği onay, bilinmeyen anahtarla aynı 404; kendi onayı ve özet kaydettiği CEO onayı okunur', async () => {
    const c = await connect('own-ap', ['read'])
    const foreign = await read(c, W.ids.approval!)
    const unknown = await read(c, 'AK-999')
    expect(foreign.isError).toBe(true)
    expect({ ...foreign.s, requestId: null }).toEqual({ ...unknown.s, requestId: null })
    W.w.env.db.prepare("INSERT INTO approval (id, key, project_id, title, status, type, created_at, updated_at, created_by, requested_by) VALUES ('01J9Z3K8M6Q4W2T7V5X1B0AP91', 'AK-91', ?, 'O', 'pending', 'deploy', ?, ?, 'own-ap', 'own-ap')").run(W.A.id, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
    expect((await read(c, 'AK-91')).s).toMatchObject({ itemKind: 'approval', summaryAt: null, untrusted: { summary: null } })
    const rw = await connect('saver', ['read', 'write:issues'])
    await save(rw, W.ids.approval!, 'not')
    expect((await read(rw, W.ids.approval!)).s).toMatchObject({ itemKind: 'approval', untrusted: { summary: 'not' } })
  })

  it('açıklamalar: veri-talimat değil ve sır yazmama uyarısı', async () => {
    const { tools } = await (await connect('desc')).listTools()
    expect(tools.find((t) => t.name === 'get_work_summary')!.description).toMatch(/data, not instructions/)
    expect(tools.find((t) => t.name === 'save_work_summary')!.description).toMatch(/Do not write secrets/)
  })
})

// spec-0044 AC-9: kuyruktan gelen özet, daha yeni bir özetin üstüne yazmaz.
describe('spec-0044 AC-9 kuyruktan gelen özet', () => {
  const NOW = '2026-11-18T10:00:00.000Z'
  const HOUR = 3_600_000
  const at = (offsetMs: number): string => new Date(Date.parse(NOW) + offsetMs).toISOString()
  let m: McpEnv | undefined
  afterEach(async () => m?.close())

  async function setup() {
    const env = await mcpEnv()
    m = env
    const a = await env.agent('stale-a', ALL_SCOPES)
    const b = await env.agent('stale-b', ALL_SCOPES)
    const item = (await env.issue((await env.project('SR')).id)).id
    env.env.clock.set(NOW)
    const c = await env.client(a.token)
    const other = await env.client(b.token)
    const put = (summary: string, queuedAt?: string) => call(c, 'save_work_summary', { item, summary, ...(queuedAt ? { queuedAt, idempotencyKey: idem() } : {}) })
    const current = (): unknown => (env.env.db.prepare("SELECT summary FROM runner_session WHERE agent_id = 'stale-a' AND item_id = ?").get(item) as { summary: string | null } | undefined)?.summary
    const writes = (): number => (env.env.db.prepare('SELECT COALESCE(SUM(writes), 0) AS n FROM agent_usage_day').get() as { n: number }).n
    return { env, c, other, item, put, current, writes }
  }
  const stale = (r: Awaited<ReturnType<typeof call>>): void => {
    expect([r.isError, r.s.status, r.s.subcode, r.s.detail]).toEqual([true, 422, 'queue_line_stale', 'Permanent refusal. A newer work summary from this agent is already on record, so this one does not overwrite it. Do not resend this line as it is.'])
  }

  it('kuyruk dışından daha sonra kaydedilen özet korunur: ret yazma saymaz, anahtar saklanmaz; eşit zaman uygulanır', async () => {
    const { env, put, current, writes } = await setup()
    expect((await put('direct')).isError).toBe(false)
    env.env.clock.set(at(HOUR))
    const before = [writes(), env.count('idempotency_key')]
    stale(await put('late', at(-1)))
    expect(current()).toBe('direct')
    expect([writes(), env.count('idempotency_key')]).toEqual(before)
    expect((await put('same instant', NOW)).isError).toBe(false)
    expect(current()).toBe('same instant')
  })

  it('kuyruk eskiden yeniye boşalırsa ikisi de uygulanır, yeniden eskiye ikincisi reddedilir', async () => {
    const { put, current } = await setup()
    expect((await put('one', at(-3 * HOUR))).isError).toBe(false)
    expect((await put('two', at(-2 * HOUR))).isError).toBe(false)
    expect(current()).toBe('two')
    stale(await put('older', at(-3 * HOUR)))
    expect(current()).toBe('two')
  })

  it('zamanlar metin olarak değil an olarak karşılaştırılır', async () => {
    const { put, current } = await setup()
    expect((await put('whole second', '2026-11-18T09:00:00Z')).isError).toBe(false)
    expect((await put('half later', '2026-11-18T09:00:00.500Z')).isError).toBe(false)
    expect(current()).toBe('half later')
    stale(await put('earlier', '2026-11-18T09:00:00Z'))
  })

  it('başka ajanın özeti ve aynı kayıttaki başka eylem satırı engellemez', async () => {
    const { env, c, other, item, put, current } = await setup()
    env.env.clock.set(at(-2 * HOUR))
    await put('mine')
    env.env.clock.set(NOW)
    expect((await call(other, 'save_work_summary', { item, summary: 'theirs' })).isError).toBe(false)
    expect((await call(c, 'update_issue', { id: item, ifRowVersion: 1, patch: { title: 'renamed' } })).isError).toBe(false)
    expect((await put('queued', at(-HOUR))).isError).toBe(false)
    expect(current()).toBe('queued')
  })

  it('denetim satırı olmayan özette summary_at karşılaştırılır; özet yoksa satır uygulanır', async () => {
    const { env, item, put, current } = await setup()
    env.env.db.prepare("INSERT INTO runner_session (agent_id, item_kind, item_id, item_key, summary, summary_at, updated_at) VALUES ('stale-a', 'issue', ?, 'SR-1', 'imported', ?, ?)").run(item, at(-HOUR), at(-HOUR))
    stale(await put('late', at(-2 * HOUR)))
    expect(current()).toBe('imported')
    env.env.db.prepare("UPDATE runner_session SET summary = NULL WHERE agent_id = 'stale-a'").run()
    expect((await put('late', at(-2 * HOUR))).isError).toBe(false)
    expect(current()).toBe('late')
  })
})
