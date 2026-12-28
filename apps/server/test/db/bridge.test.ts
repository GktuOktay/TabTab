import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditService } from '../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { domainClock } from '../../src/clock.js'
import { Uow } from '../../src/core/tx.js'
import { asyncOf, currentAuthority, runInContext, SqliteAsyncDb, type AsyncDbTestOptions, type BridgeCondition } from '../../src/db/async.js'
import { EventService } from '../../src/events/service.js'
import { ulidIdGen } from '../../src/ids.js'
import { identityEnv } from '../auth/env.js'
import { fakeClock, memoryLogger } from '../helpers.js'
import { addApiRoutes, tempDb } from './testdb.js'

// Köprü koşulları K1-K6 (spec-0031 R-2, AC-1): her denetim koşul açıkken geçer, yalnız o koşul kapatılınca kırılır.

function sys<R>(fn: () => Promise<R>): Promise<R>
function sys<R>(fn: () => R): R
function sys(fn: () => unknown): unknown {
  return runInContext({ kind: 'system', name: 'test' }, fn)
}
const code = (c: string) => expect.objectContaining({ code: c })
const ctx = { principal: { kind: 'ceo', name: 'CEO' }, via: 'cli' } as unknown as Parameters<Uow['write']>[0]

const open: Array<() => void> = []
afterEach(() => { while (open.length) open.pop()!() })

function env(test: AsyncDbTestOptions = {}) {
  const t = tempDb({ async: { test } })
  open.push(t.cleanup)
  t.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  const clock = domainClock(fakeClock())
  const ids = ulidIdGen(() => 0)
  const events = new EventService(t.db, clock, ids)
  const audit = new AuditService({ db: t.db, clock, ids, spool: new MemoryAnchorSpool() })
  return {
    ...t,
    events,
    uow: new Uow(t.db, audit, memoryLogger().logger, events),
    add: (v: string) => t.adb.run('INSERT INTO t (v) VALUES (?)', [v]),
    sync: (v: string) => t.db.prepare('INSERT INTO t (v) VALUES (?)').run(v),
    rows: () => (t.db.prepare('SELECT v FROM t ORDER BY id').all() as Array<{ v: string }>).map((r) => r.v),
  }
}
type E = ReturnType<typeof env>

const checks: Record<BridgeCondition, (e: E) => Promise<void>> = {
  // Aynı turda başlamış senkron zincir bitmeden BEGIN koşmaz.
  K1: async (e) => {
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const write = sys(() => e.adb.tx(async () => { for (let i = 0; i < 20; i++) await e.add('async') }))
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const chain = (async () => { for (let i = 0; i < 20; i++) { await null; e.sync('senkron') } })()
    await expect(Promise.all([write, chain])).resolves.toBeDefined()
    expect(e.rows()).toHaveLength(40)
  },
  // Başka akışın senkron yazması açık işleme karışmaz.
  K2: async (e) => {
    let go = (): void => undefined
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const stranger = new Promise<void>((r) => (go = r)).then(() => e.sync('yabancı')).catch((x: unknown) => x)
    await expect(sys(() => e.adb.tx(async () => { go(); for (let i = 0; i < 5; i++) await e.add('a'); throw new Error('geri') }))).rejects.toThrow('geri')
    expect(await stranger).toEqual(code('foreign_tx'))
  },
  // Veritabanı dışında bir şey bekleyen işlem geri alınır.
  K3: async (e) => {
    await expect(sys(() => e.adb.tx(async () => { await e.add('a'); await new Promise((r) => setTimeout(r, 5)) }))).rejects.toEqual(code('tx_crossed'))
    expect(e.rows()).toEqual([])
  },
  // Senkron `Uow` ve `db.transaction` açık async işleme katılır.
  K4: async (e) => {
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = sys(() => e.adb.tx(async () => {
      await e.add('a')
      e.uow.write(ctx, () => e.sync('b'))
      e.db.transaction(() => e.sync('c')).immediate()
      e.db.exec('BEGIN IMMEDIATE')
      e.sync('d')
      e.db.exec('ROLLBACK')
    }))
    await expect(p).resolves.toBeUndefined()
    expect(e.rows()).toEqual(['a', 'b', 'c'])
  },
  // Senkron `Uow`'a verilen async geri çağrı yazmadan önce reddedilir.
  K5: async (e) => {
    const wrong = e.uow.write as unknown as (c: typeof ctx, fn: () => Promise<void>) => unknown
    expect(() => wrong.call(e.uow, ctx, async () => { e.sync('a') })).toThrow(code('async_callback'))
    expect(e.rows()).toEqual([])
  },
  // Abone, yayanın akışını ve işlemini devralmaz; yayın en dış COMMIT'ten sonradır.
  K6: async (e) => {
    const seen: unknown[] = []
    e.events.subscribe(() => seen.push(currentAuthority()))
    await sys(() => e.adb.tx(async () => { e.events.record({ type: 'issue.updated' } as Parameters<EventService['record']>[0]); await e.add('a') }))
    expect(seen).toEqual([null])
  },
}

describe('K1-K6', () => {
  it.each(Object.keys(checks) as BridgeCondition[])('%s açıkken geçer, kapalıyken kırılır', async (k) => {
    await checks[k](env())
    const failure = await checks[k](env({ off: [k] })).then(() => null, (x: unknown) => x as Error)
    expect(failure?.name).toBe('AssertionError')
  })
})

describe('bağlantı bekçisi', () => {
  it('işlem bağlamı akışa özgüdür; ortak bağlam sonucu bozar', async () => {
    const scenario = async (e: E): Promise<string[]> => {
      let go = (): void => undefined
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const other = new Promise<void>((r) => (go = r)).then(() => sys(() => e.add('öteki'))).catch(() => undefined)
      await sys(() => e.adb.tx(async () => { go(); for (let i = 0; i < 9; i++) await e.add('x'); throw new Error('geri') })).catch(() => undefined)
      await other
      return e.rows()
    }
    expect(await scenario(env())).toEqual(['öteki'])
    expect(await scenario(env({ sharedContext: true }))).not.toEqual(['öteki'])
  })

  it('bağlantı başına tek örnek; test seçeneği production\'da reddedilir', () => {
    const e = env()
    expect(asyncOf(e.db)).toBe(e.adb)
    expect(() => new SqliteAsyncDb(e.db)).toThrow(/already exists/)
    vi.stubEnv('NODE_ENV', 'production')
    try {
      expect(() => new SqliteAsyncDb(e.db, { test: {} })).toThrow(/production/)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('gecikme eklenince de (K3 kapalı) paralel işlemler doğru sonuç verir', async () => {
    const e = env({ off: ['K3'], delay: () => new Promise((r) => setImmediate(r)) })
    await Promise.all(Array.from({ length: 8 }, (_, i) => sys(() => e.adb.tx(async () => {
      const { n } = (await e.adb.get('SELECT count(*) n FROM t')) as { n: number }
      await e.adb.tx(() => e.add(`${i}:${n}`))
    }))))
    expect(e.rows()).toEqual(Array.from({ length: 8 }, (_, i) => `${i}:${i}`))
  })
})

describe('karışık HTTP yükü', () => {
  it('senkron modüller ve async rotalar gerçek soket üstünden: kayıp satır ve katman hatası yok', async () => {
    const e = identityEnv({ WRITE_LIMIT_PER_MIN: '100000', READ_LIMIT_PER_MIN: '100000' })
    e.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
    addApiRoutes(e.app, [{
      method: 'POST',
      url: '/test-async',
      config: { action: 'addGlossaryTerm', recordType: 'glossary_term' },
      handler: async (request) => {
        const { v } = request.body as { v: string }
        return e.adb.tx(async () => { await e.adb.run('INSERT INTO t (v) VALUES (?)', [v]); return { n: await e.adb.get('SELECT count(*) n FROM t') } })
      },
    }])
    try {
      await e.seedAdmin()
      const { session } = await e.enroll()
      await e.app.listen({ port: 0, host: '127.0.0.1' })
      const base = `http://127.0.0.1:${(e.app.server.address() as AddressInfo).port}/api/v1`
      const headers = { host: new URL(e.config.origin).host, origin: e.config.origin, cookie: `${e.config.sessionCookie.name}=${session.cookie}`, 'x-csrf-token': session.csrf, 'content-type': 'application/json' }
      const send = async (method: string, path: string, body?: unknown) => (await fetch(base + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })).status
      const statuses: number[] = []
      for (let round = 0; round < 10; round++) {
        statuses.push(...(await Promise.all(Array.from({ length: 8 }, (_, i) => [
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          send('POST', '/test-async', { v: `${round}-${i}` }),
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          send('GET', '/projects'),
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          send('POST', '/projects', { code: `P${String.fromCharCode(65 + round)}${String.fromCharCode(65 + i)}`, title: 'Yük', startDate: '2026-01-01', targetDate: '2026-12-31' }),
        ]).flat())))
      }
      expect([...new Set(statuses)].sort()).toEqual([200, 201])
      expect(e.db.prepare('SELECT count(*) n FROM t').get()).toEqual({ n: 80 })
      expect(e.db.prepare('SELECT count(*) n FROM project').get()).toEqual({ n: 80 })
      expect(e.adb.counts).toEqual({})
    } finally {
      await e.close()
    }
  })
})
