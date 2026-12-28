import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'
import type { AsyncDbTestOptions } from '../../../src/db/async.js'
import { asSystem } from '../../helpers.js'
import { call, idem, mcpEnv, type McpEnv } from '../../mcp/env.js'
import { body, etagOf, problem, workEnv, type WorkEnv } from '../../work/env.js'
import { holdLock, queued, until } from '../testdb.js'

// spec-0031 Ek A: üst katman servislerinin yarışları (Y2, Y6, Y10, Y18). Kurulum bittikten sonra her komutun önüne gerçek bekleme girer,
// istekler komut aralarında iç içe geçer. Gecikme veritabanı dışı bekleme sayıldığı ve senkron yol aynı bağlantıyı kullandığı için K2 ve K3 kapalıdır.

let w: WorkEnv | McpEnv | undefined
afterEach(async () => {
  await w?.close()
  w = undefined
})

const slow = (): void => {
  Object.assign(Reflect.get(w!.env.adb, 'test') as AsyncDbTestOptions, { off: ['K2', 'K3'], delay: () => sleep(1) })
}
const ten = <T>(fn: (i: number) => Promise<T>): Promise<T[]> => Promise.all(Array.from({ length: 10 }, (_, i) => fn(i)))
const count = (table: string, where = '1 = 1'): number => (w!.env.db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${where}`).get() as { c: number }).c
const D = { startDate: '2026-01-01', targetDate: '2026-12-31' }
const codes = (rs: Array<{ statusCode: number }>) => rs.map((r) => r.statusCode).sort()

async function schedule() {
  const env = (w = await workEnv())
  const p = await env.project('SR')
  await env.agent('worker', ['read'])
  const r = await env.ceo('POST', '/schedules', { body: { agentId: 'worker', projectId: p.id, title: 'İş', cron: '*/5 * * * *', kind: 'expectation' } })
  expect(r.statusCode, r.body).toBe(201)
  return { env, id: body<{ id: string }>(r).id, etag: etagOf(r) }
}

describe('Y2 sürüm koşulu', () => {
  it('agent_schedule: aynı If-Match ile 10 PATCH: 1 başarı, sürüm tam 1 artar', async () => {
    const { env, id, etag } = await schedule()
    slow()
    // Yazma kilidi tutulurken 10 istek de sıraya girer: işlem dışında okunan sürüm olsaydı hepsi eski sürümü görürdü.
    const lock = holdLock(env.env.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const all = ten((i) => env.ceoMatch('PATCH', `/schedules/${id}`, etag, { title: `başlık ${i}` }))
    await until(() => queued(env.env.adb) === 10)
    lock.release()
    const res = await all
    expect(codes(res)).toEqual([200, ...Array(9).fill(412)])
    expect(count('agent_schedule', 'version = 2')).toBe(1)
  })

  it('plan kalemi: 10 eşzamanlı PATCH sırayla uygulanır; eski sürümle yazma 409 version_conflict', async () => {
    const env = (w = await workEnv())
    const p = await env.project('SR')
    const r = await env.ceo('POST', `/projects/${p.id}/plans/items`, { body: { title: 'Kalem', detail: '', links: [] } })
    expect(r.statusCode, r.body).toBe(201)
    const { id } = body<{ id: string }>(r)
    slow()
    const res = await ten((i) => env.ceo('PATCH', `/plans/items/${id}`, { body: { title: `başlık ${i}` } }))
    expect(codes(res)).toEqual(Array(10).fill(200))
    expect(count('plan_item', 'version = 11')).toBe(1)
    await expect(asSystem(() => env.env.services.plans.repo.updateItem(id, { title: 'eski' }, '2026-11-18T10:00:00.000Z', 1))).rejects.toMatchObject({ status: 409, code: 'version_conflict' })
  })
})

describe('Y6, Y10 sohbet', () => {
  it('10 ilk açılış: 1 genel kanal, 10 başarı', async () => {
    const env = (w = await workEnv())
    await env.project('SR')
    slow()
    const res = await ten(() => env.ceo('GET', '/chat/channels'))
    expect(codes(res)).toEqual(Array(10).fill(200))
    expect(count('chat_channel', "kind = 'general'")).toBe(1)
    expect(count('chat_channel', "kind = 'project'")).toBe(1)
  })

  it('10 eşzamanlı ileti: sıra boşluksuz; okundu imleci geri gitmez', async () => {
    const env = (w = await workEnv())
    const list = body<{ items: Array<{ id: string; kind: string }> }>(await env.ceo('GET', '/chat/channels'))
    const ch = list.items.find((c) => c.kind === 'general')!.id
    slow()
    const sent = await ten((i) => env.ceo('POST', `/chat/channels/${ch}/messages`, { body: { text: `ileti ${i}` } }))
    expect(codes(sent)).toEqual(Array(10).fill(201))
    const seqs = sent.map((r) => body<{ seq: number }>(r).seq).sort((a, b) => a - b)
    expect(seqs).toEqual(seqs.map((_, i) => seqs[0]! + i))
    const advance = (upTo: number) => env.ceo('POST', `/chat/channels/${ch}:read`, { body: { upTo } })
    await Promise.all([advance(seqs[9]!), advance(seqs[2]!), advance(seqs[0]!)])
    expect(body<{ cursor: number }>(await advance(seqs[1]!)).cursor).toBe(seqs[9])
  })
})

describe('zamanlanmış iş ve haftalık özet', () => {
  it('süren tur bitmeden ikinci tur başlamaz: iki eşzamanlı çağrı aynı turu görür', async () => {
    const { env } = await schedule()
    env.env.clock.set('2026-11-18T10:05:30.000Z')
    slow()
    const res = await Promise.all([asSystem(() => env.env.services.schedules.tick()), asSystem(() => env.env.services.schedules.tick())])
    expect(res).toEqual([{ fired: 1, skipped: 0 }, { fired: 1, skipped: 0 }])
    expect(count('expectation')).toBe(1)
    expect(env.env.auditRows("action = 'runSchedule'")).toHaveLength(1)
  })

  it('10 eşzamanlı üretim: 1 özet kaydı, 10 başarı', async () => {
    const env = (w = await workEnv())
    await env.project('SR')
    slow()
    const res = await ten(() => env.ceo('POST', '/digests:generate', { body: {} }))
    expect(res.filter((r) => r.statusCode >= 300).map((r) => r.body)).toEqual([])
    expect(count('report', "kind = 'haftalik_ozet'")).toBe(1)
    expect(env.env.auditRows("action = 'generateDigest'")).toHaveLength(1)
  })
})

async function agentEnv() {
  const env = (w = await mcpEnv())
  await env.project('SR')
  const a = await env.agent('arch', ['read', 'write:projects'])
  const c = await env.client(a.token)
  const direct = (code: string, key = idem()) => call(c, 'create_project_direct', { code, title: 'Yeni ürün', ...D, idempotencyKey: key })
  return { env, direct }
}

describe('yakalama: proje açılışı yarışları', () => {
  it('10 eşzamanlı init, aynı kod: 1 proje, 2 plan belgesi, 10 başarı', async () => {
    const env = (w = await workEnv())
    slow()
    const res = await ten(() => env.ceo('POST', '/projects:init', { body: { code: 'NEO', title: 'Yeni ürün', ...D, withPlanDocs: true } }))
    expect(res.filter((r) => r.statusCode >= 300).map((r) => r.body)).toEqual([])
    expect(count('project', "code = 'NEO'")).toBe(1)
    expect(count('document', "kind = 'plan'")).toBe(2)
  })

  it('CEO init ile ajanın doğrudan açışı aynı kodda yarışır: tek proje, tek çift plan belgesi, kaybeden 409', async () => {
    const { env, direct } = await agentEnv()
    slow()
    const [ceo, agent] = await Promise.all([env.ceo('POST', '/projects:init', { body: { code: 'NEO', title: 'Yeni ürün', ...D, withPlanDocs: true } }), direct('NEO')])
    expect([ceo.statusCode < 300, !agent.isError].filter(Boolean)).toHaveLength(1)
    if (ceo.statusCode >= 300) expect(problem(ceo).status).toBe(409)
    expect(count('project', "code = 'NEO'")).toBe(1)
    expect(count('document', "kind = 'plan'")).toBe(2)
  })

  it('10 farklı kodla eşzamanlı doğrudan açış: kota 3', async () => {
    const { env, direct } = await agentEnv()
    slow()
    const res = await ten((i) => direct(`NE${'ABCDEFGHIJ'[i]}`))
    expect(res.filter((r) => !r.isError)).toHaveLength(3)
    expect(res.filter((r) => r.isError).map((r) => r.s.code)).toEqual(Array(7).fill('project_quota'))
    expect(count('project', "created_by = 'arch'")).toBe(3)
  })

  it('Y18: COMMIT sonrası düşen çağrının yinelemesi 409 idempotent_replay_secret (hata sonucu), 1 kayıt', async () => {
    const { env, direct } = await agentEnv()
    for (const code of ['NEA', 'NEB', 'NEC']) expect((await direct(code)).isError).toBe(false)
    const key = idem()
    expect((await direct('NED', key)).s).toMatchObject({ code: 'project_quota' })
    const again = await direct('NED', key)
    expect(again.isError).toBe(true)
    expect(again.s).toMatchObject({ code: 'idempotent_replay_secret', status: 409 })
    expect(count('notification', "title LIKE 'Ajan proje kotasını aştı%'")).toBe(1)
  })
})
