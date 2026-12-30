import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AuditService } from '../../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../../src/audit/anchor-spool.js'
import { verifyChain } from '../../../src/audit/verify.js'
import { domainClock } from '../../../src/clock.js'
import { neighborIdsAsync, runPageAsync } from '../../../src/core/paging.js'
import { bumpRowAsync, nextCounterAsync } from '../../../src/core/rowops.js'
import { Uow } from '../../../src/core/tx.js'
import { EventService, type LiveEvent } from '../../../src/events/service.js'
import { SecretIdempotency } from '../../../src/idempotency.js'
import { ulidIdGen } from '../../../src/ids.js'
import { NotificationService } from '../../../src/notifications/service.js'
import { fakeClock, memoryLogger } from '../../helpers.js'
import { identityEnv, type Env } from '../../auth/env.js'
import { runInContext } from '../../../src/db/async.js'
import { addApiRoutes, anchorsSpooled, holdLock, queued, tempDb, until } from '../testdb.js'

// Y1, REST yolu (spec-0031 Ek A): anahtar önce eklenir; kayıtlı yanıt yetki yeniden doğrulanmadan dönmez.

let e: Env
let agent: { token: string }
let release: (() => void) | undefined
let gate: Promise<void> | undefined

const add = (v: string) => e.adb.run('INSERT INTO t (v) VALUES (?)', [v])
const count = (table: string) => (e.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c
const send = (key: string, v = 'a', url = '/test-write') => e.req('POST', url, { headers: { authorization: `Bearer ${agent.token}`, 'idempotency-key': key }, body: { v } })
const codeOf = (r: { statusCode: number; json: () => unknown }) => [r.statusCode, (r.json() as { code?: string }).code]

beforeAll(async () => {
  e = identityEnv()
  e.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  const config = { action: 'addGlossaryTerm', recordType: 'glossary_term', idem: 'optional' }
  addApiRoutes(e.app, [
    { method: 'POST', url: '/test-write', config, handler: async (request) => { await add((request.body as { v: string }).v); await gate; return { ok: true } } },
    { method: 'POST', url: '/test-fail', config, handler: async (request, reply) => {
      if ((request.body as { v: string }).v === 'yazdı') await add('yazdı')
      return reply.code(503).send({ ok: false })
    } },
  ])
  await e.seedAdmin()
  const { auth, session } = await e.enroll()
  expect((await e.req('POST', '/agents', { session, body: { id: 'yaris', displayName: 'yaris' } })).statusCode).toBe(201)
  const grant = { scopes: ['read', 'write:docs'], projects: ['*'], ttlDays: 14 }
  const s = await e.signed(session, auth, { subjectType: 'token', subjectId: 'yaris', bind: grant })
  agent = (await e.req('POST', '/agents/yaris/tokens', { session, body: { ...grant, ...s } })).json() as typeof agent
  expect((await e.req('GET', '/projects', { headers: { authorization: `Bearer ${agent.token}` } })).statusCode).toBe(200)
  await anchorsSpooled(e.db)
  // Ajanın ilk sayılan isteği sayaç yazımını arka planda başlatır (spec-0041); testler boş sırayla başlar.
  await until(() => queued(e.adb) === 0, 4_000)
})
afterAll(() => e.close())
beforeEach(() => {
  gate = undefined
  e.db.exec('DELETE FROM t; DELETE FROM idempotency_key; UPDATE agent_token SET revoked_at = NULL, revoked_reason = NULL')
})

describe('Y1 REST', () => {
  it('aynı anahtar ve gövde 10 kez: 1 kayıt; ötekiler 409 in_flight ya da kayıtlı yanıt', async () => {
    gate = new Promise<void>((r) => (release = r))
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const all = Array.from({ length: 10 }, () => send('anahtar-paralel'))
    let done = 0
    for (const p of all) p.then(() => done++, () => done++)
    await until(() => done === 9 || count('t') > 1)
    release!()
    const res = await Promise.all(all)
    expect(count('t')).toBe(1)
    expect(res.filter((r) => r.statusCode === 200)).toHaveLength(1)
    expect(res.filter((r) => r.statusCode !== 200).map(codeOf)).toEqual(Array(9).fill([409, 'idempotency_in_flight']))
    const replay = await send('anahtar-paralel')
    expect([replay.statusCode, replay.headers['idempotency-replayed'], count('t')]).toEqual([200, 'true', 1])
  })

  it('anahtar açma sırada beklerken token iptali: kayıtlı yanıt verilmez, 401 ve bir ret kaydı', async () => {
    expect((await send('anahtar-iptal')).statusCode).toBe(200)
    const denied = e.auditRows("result = 'denied'").length
    const lock = holdLock(e.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = send('anahtar-iptal')
    await until(() => queued(e.adb) === 1, 4_000)
    lock.sql("UPDATE agent_token SET revoked_at = '2026-01-01', revoked_reason = 'ceo'")
    lock.release()
    const r = await p
    expect(codeOf(r)).toEqual([401, 'unauthenticated'])
    expect(r.headers['idempotency-replayed']).toBeUndefined()
    expect(e.auditRows("result = 'denied'").length).toBe(denied + 1)
  })

  it('anahtar açma sıra süresinde giremezse 503 write_busy, anahtar satırı yoktur', async () => {
    const lock = holdLock(e.path)
    const r = await send('anahtar-dolu')
    lock.release()
    expect(codeOf(r)).toEqual([503, 'write_busy'])
    expect(r.headers['retry-after']).toBe('1')
    expect([count('idempotency_key'), count('t')]).toEqual([0, 0])
  })

  it('çağıran sınırı dolunca anahtar açma hemen write_busy, anahtar satırı yoktur', async () => {
    const tokenId = (e.db.prepare('SELECT id FROM agent_token').get() as { id: string }).id
    expect(tokenId).toBeTruthy()
    const lock = holdLock(e.path)
    const caller = { kind: 'recheck' as const, caller: 'agent:yaris', run: async () => undefined }
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const waiting = Array.from({ length: 10 }, () => runInContext(caller, () => add('sırada')))
    const r = await send('anahtar-sinir')
    lock.release()
    await Promise.all(waiting)
    expect(codeOf(r)).toEqual([503, 'write_busy'])
    expect(count('idempotency_key')).toBe(0)
  })

  it('2xx dışı sonuç: hiçbir şey COMMIT olmadıysa anahtar silinir, olduysa yineleme reddedilir', async () => {
    expect((await send('anahtar-bos', 'yok', '/test-fail')).statusCode).toBe(503)
    expect(count('idempotency_key')).toBe(0)
    expect((await send('anahtar-yazdi', 'yazdı', '/test-fail')).statusCode).toBe(503)
    expect(e.db.prepare('SELECT status_code, response_json FROM idempotency_key').get()).toEqual({ status_code: 503, response_json: null })
    expect(codeOf(await send('anahtar-yazdi', 'yazdı', '/test-fail'))).toEqual([409, 'idempotent_replay_secret'])
    expect(count('t')).toBe(1)
  })
})

describe('çekirdek ikizleri', () => {
  const ceo = { kind: 'ceo' as const, sessionId: 's' }
  const system = { kind: 'system' as const, name: 'test' }
  const sys = <R>(fn: () => Promise<R>): Promise<R> => runInContext(system, fn)
  const entry = (id: string) => ({ action: 'addGlossaryTerm', recordType: 'glossary_term', recordId: id, summary: id })

  let t: ReturnType<typeof tempDb>
  let spool: MemoryAnchorSpool
  let audit: AuditService
  let events: EventService
  let uow: Uow
  let seen: LiveEvent[]

  beforeEach(() => {
    t = tempDb()
    const clock = domainClock(fakeClock())
    const ids = ulidIdGen(() => Date.parse('2026-11-18T10:00:00.000Z'))
    spool = new MemoryAnchorSpool()
    audit = new AuditService({ db: t.adb, clock, ids, spool })
    events = new EventService(t.adb, clock, ids)
    uow = new Uow(t.adb, audit, memoryLogger().logger, events)
    seen = []
    events.subscribe((ev) => seen.push(ev))
    t.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  })
  afterEach(() => t.cleanup())

  it('writeAsync: Promise.all ile iki denetim zinciri çatallamaz; olaylar COMMIT sonrası; çapa spool\'a gider', async () => {
    const w = await sys(() => uow.writeAsync({ principal: ceo, requestId: null }, async (tx) => {
      await Promise.all([tx.audit(entry('a'), { anchor: true }), tx.audit(entry('b'))])
      expect(seen).toEqual([])
      return 1
    }))
    expect(verifyChain(t.db)).toMatchObject({ ok: true, count: 2 })
    expect(w.auditId).toBe((t.db.prepare('SELECT id FROM audit_event ORDER BY seq DESC').get() as { id: string }).id)
    expect(seen.map((ev) => ev.type)).toEqual(['record.changed', 'record.changed', 'counter'])
    await until(() => spool.entries.length === 1)
    expect((await sys(() => events.since(seen[0]!.id))).events.map((ev) => ev.id)).toEqual(seen.slice(1).map((ev) => ev.id))
  })

  it('çapa gönderimi COMMIT sonrasına kurulur: işlem çapadan sonra sürse de spool\'a gider', async () => {
    await sys(() => uow.writeAsync({ principal: ceo, requestId: null }, async (tx) => {
      await tx.audit(entry('a'), { anchor: true })
      await new Promise((r) => setTimeout(r, 20))
    }))
    await until(() => spool.entries.length === 1, 2_000)
  })

  it('writeAsync: hata her şeyi ve olayları geri alır; attempt ve iç içe yazma yalnız kendi kısmını', async () => {
    const boom = new Error('boom')
    const ctx = { principal: ceo, requestId: null }
    await expect(sys(() => uow.writeAsync(ctx, async (tx) => { await tx.audit(entry('a')); throw boom }))).rejects.toBe(boom)
    expect([count('audit_event'), count('event_log'), seen.length]).toEqual([0, 0, 0])
    await sys(() => uow.writeAsync(ctx, async (tx) => {
      const failed = await tx.attempt(async () => { await t.adb.run("INSERT INTO t (v) VALUES ('geri')"); throw boom })
      expect(failed).toEqual({ ok: false, error: boom })
      await expect(uow.writeAsync(ctx, async (inner) => { await inner.audit(entry('iç')); throw boom })).rejects.toBe(boom)
      await uow.writeAsync(ctx, (inner) => inner.audit(entry('senkron')))
      await tx.audit(entry('dış'))
    }))
    function count(table: string): number {
      return (t.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c
    }
    expect([count('t'), count('audit_event')]).toEqual([0, 2])
    expect(seen.map((ev) => ev.payload.id)).toEqual(['senkron', 'dış', undefined])
  })

  it('appendDeniedAsync: yazma düşerse sel durumu geri gelir', async () => {
    const deny = { principal: ceo, action: 'x', recordType: 'route', recordId: 'n', summary: 's', deny: { ok: false as const, status: 403, code: 'forbidden' as const, reason: 'r' } }
    for (let i = 0; i < 52; i++) await sys(() => audit.appendDeniedAsync(deny))
    const bursts = () => structuredClone(Reflect.get(audit, 'bursts') as Map<string, unknown>)
    const before = bursts()
    expect(before.size).toBe(1)
    t.db.exec("CREATE TRIGGER t_full BEFORE INSERT ON audit_event BEGIN SELECT RAISE(ABORT, 'dolu'); END")
    Reflect.set(audit, 'clock', domainClock(fakeClock('2026-11-18T11:00:00.000Z')))
    await expect(sys(() => audit.appendDeniedAsync(deny))).rejects.toThrow('dolu')
    expect(bursts()).toEqual(before)
    expect(verifyChain(t.db).ok).toBe(true)
  })

  it('bumpRowAsync: eski sürüm 409 version_conflict; nextCounterAsync artar', async () => {
    t.db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('p', 'PP', 'P', '2026-01-01', '2026-12-31', 'x', 'x')").run()
    const bump = (expected: number | null) => sys(() => bumpRowAsync(t.adb, 'project', 'p', { title: 'Y' }, 'y', expected))
    const v = () => (t.db.prepare("SELECT version AS v FROM project WHERE id = 'p'").get() as { v: number }).v
    const first = v()
    await bump(first)
    await expect(bump(first)).rejects.toMatchObject({ status: 409, code: 'version_conflict' })
    await bump(null)
    expect(v()).toBe(first + 2)
    expect(await sys(() => t.adb.tx(async () => [await nextCounterAsync(t.adb, 'p', 'k', 5), await nextCounterAsync(t.adb, 'p', 'k')]))).toEqual([5, 6])
  })

  it('runPageAsync ve neighborIdsAsync sayfa, imleç ve komşu sonucunu verir', async () => {
    t.db.exec('CREATE TABLE s (id TEXT PRIMARY KEY, v TEXT NOT NULL)')
    for (const [id, v] of [['1', 'c'], ['2', 'a'], ['3', 'b']]) t.db.prepare('INSERT INTO s (id, v) VALUES (?, ?)').run(`01ARZ3NDEKTSV4RRFFQ69G5FA${id}`, v)
    const spec = { select: 'SELECT v FROM s', idExpr: 'id', where: { sql: '1 = 1', params: [] }, keys: [{ expr: 'v', dir: 'asc' as const }], limit: 2, map: (rows: Array<Record<string, unknown>>) => rows.map((r) => r.v) }
    const first = await runPageAsync({ ...spec, db: t.adb })
    expect(first).toEqual({ items: ['a', 'b'], nextCursor: expect.any(String), total: 3 })
    const cursor = first.nextCursor!
    expect(await runPageAsync({ ...spec, db: t.adb, cursor })).toEqual({ items: ['c'], nextCursor: null, total: 3 })
    const n = { from: 'FROM s', idExpr: 'id', where: spec.where, keys: spec.keys }
    expect(await neighborIdsAsync({ ...n, db: t.adb }, '01ARZ3NDEKTSV4RRFFQ69G5FA2')).toEqual({ index: 1, total: 3, prevId: null, nextId: '01ARZ3NDEKTSV4RRFFQ69G5FA3' })
  })

  it('bildirim ikizleri; counters async sağlayıcıyı bekler', async () => {
    const n = new NotificationService(t.adb, domainClock(fakeClock()), ulidIdGen(() => 0))
    n.setEvents(events)
    n.registerCounter('questions', async () => 7)
    const record = { type: 'question', id: 'q', visibility: 'customer' as const }
    const row = await sys(() => n.notifyAsync({ event: 'question_asked', title: 'Soru', toPath: '/q', record }))
    expect(await sys(() => n.countersAsync(ceo))).toMatchObject({ questions: 7, notifications: 1 })
    expect(await sys(() => n.syncVisibilityAsync('question', 'q', 'internal'))).toBe(1)
    expect(await sys(() => n.markRecordReadAsync('question', 'q'))).toBe(1)
    expect(await n.get(row!.id)).toMatchObject({ visibility: 'internal' })
    expect((await n.get(row!.id))!.readAt).not.toBeNull()
  })

  it('gizli yanıt: finishAsync COMMIT olmuş akışta anahtarı silmez', async () => {
    const s = new SecretIdempotency(t.adb, domainClock(fakeClock()))
    const flow = async (key: string, write: boolean) => sys(async () => {
      await s.beginAsync('ceo', key, 'h')
      await expect(s.beginAsync('ceo', key, 'h')).rejects.toMatchObject({ code: 'idempotency_in_flight' })
      if (write) await t.adb.run("INSERT INTO t (v) VALUES ('x')")
      await s.finishAsync('ceo', key, 500)
    })
    await flow('anahtar-bir', false)
    await flow('anahtar-iki', true)
    expect(t.db.prepare('SELECT key, status_code FROM idempotency_key').all()).toEqual([{ key: 'anahtar-iki', status_code: 500 }])
    await expect(sys(() => s.beginAsync('ceo', 'anahtar-iki', 'h'))).rejects.toMatchObject({ code: 'idempotent_replay_secret' })
  })
})
