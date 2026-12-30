import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { AuditService } from '../../src/audit/service.js'
import { domainClock } from '../../src/clock.js'
import { openDatabase } from '../../src/db/connection.js'
import { ulidIdGen } from '../../src/ids.js'
import { NotificationService } from '../../src/notifications/service.js'
import { createServices } from '../../src/services.js'
import { testAdb } from '../db/testdb.js'
import { asSystem, memoryLogger, testConfig } from '../helpers.js'
import { idemKey, recEnv, type Agent, type RecEnv } from '../records/env.js'

// spec-0041 AC-9, AC-10: fark yazımı, okuma ve yazım hataları, kapanış (iki sayaç).
let m: RecEnv
afterEach(async () => m?.close())

async function setup(): Promise<Agent> {
  m = await recEnv()
  return m.agent('counter-a', ['read'])
}
const read = async (a: Agent, times = 1): Promise<number[]> => {
  const out: number[] = []
  for (let i = 0; i < times; i++) out.push((await a.req('GET', '/projects')).statusCode)
  return out
}
/** Yazma sırası FIFO'dur: bu boş işlem bittiğinde önceden sıraya giren sayaç yazımı da bitmiştir. */
const settled = (adb = m.env.adb): Promise<void> => asSystem(() => adb.tx(async () => {}))
const rows = (): unknown[] => m.env.db.prepare('SELECT day, requests FROM agent_usage_day ORDER BY day').all()
const stored = async (): Promise<number> => {
  await settled()
  return (m.env.db.prepare('SELECT COALESCE(SUM(requests), 0) AS n FROM agent_usage_day').get() as { n: number }).n
}
const later = (seconds: number): void => void m.env.clock.set(new Date(m.env.clock.now().getTime() + seconds * 1000).toISOString())
/** Sayaç tablosuna yapılan her yazımı sayar. */
const countWrites = (): (() => number) => {
  m.env.db.exec(`CREATE TABLE _writes (n INTEGER);
    CREATE TRIGGER t_ins AFTER INSERT ON agent_usage_day BEGIN INSERT INTO _writes VALUES (1); END;
    CREATE TRIGGER t_upd AFTER UPDATE ON agent_usage_day BEGIN INSERT INTO _writes VALUES (1); END`)
  return () => (m.env.db.prepare('SELECT COUNT(*) AS n FROM _writes').get() as { n: number }).n
}
const FAIL = "CREATE TRIGGER t_fail BEFORE INSERT ON agent_usage_day BEGIN SELECT RAISE(ABORT, 'test_fail'); END"

describe('fark yazımı', () => {
  it('60 saniye içindeki 100 okuma en çok iki sayaç işlemi yazar', async () => {
    const a = await setup()
    const writes = countWrites()
    for (let i = 0; i < 100; i++) {
      expect(await read(a)).toEqual([200])
      m.env.clock.set(new Date(m.env.clock.now().getTime() + 500).toISOString())
    }
    await settled()
    expect(writes()).toBeLessThanOrEqual(2)
    later(60)
    await read(a)
    expect(await stored()).toBe(101)
  })

  it('yazım hatasında çağrılar 200 döner; 60 saniye sonraki yazım birikeni eksiksiz işler', async () => {
    const a = await setup()
    m.env.db.exec(FAIL)
    expect(await read(a, 3)).toEqual([200, 200, 200])
    expect(await stored()).toBe(0)
    expect(m.env.logs.lines.filter((l) => l.msg === 'usage counter write failed')).toHaveLength(1)
    m.env.db.exec('DROP TRIGGER t_fail')
    later(59)
    await read(a)
    expect(await stored()).toBe(0)
    later(1)
    await read(a)
    expect(await stored()).toBe(5)
  })

  it('sayaç okunamayınca 500; sonraki çağrı yeniden yükleyip doğru sayar', async () => {
    const a = await setup()
    m.env.db.prepare("INSERT INTO agent_usage_day (agent_id, day, requests) VALUES (?, '2026-11-18', 7)").run(a.id)
    m.env.db.exec('ALTER TABLE agent_usage_day RENAME TO _gone')
    expect(await read(a)).toEqual([500])
    m.env.db.exec('ALTER TABLE _gone RENAME TO agent_usage_day')
    expect(await read(a)).toEqual([200])
    expect(await stored()).toBe(8)
  })

  it('sınır okunamayınca 500; sonraki çağrı doğru sayar', async () => {
    const a = await setup()
    m.env.db.exec('ALTER TABLE agent RENAME COLUMN daily_request_limit TO _limit')
    expect(await read(a)).toEqual([500])
    m.env.db.exec('ALTER TABLE agent RENAME COLUMN _limit TO daily_request_limit')
    expect(await read(a)).toEqual([200])
    expect(await stored()).toBe(1)
  })

  it('yüzde 80 ve yüzde 100 eşiği 60 saniye beklemeden yazılır', async () => {
    const a = await setup()
    m.env.db.prepare('UPDATE agent SET daily_request_limit = 10 WHERE id = ?').run(a.id)
    const seen: number[] = []
    for (let i = 0; i < 11; i++) {
      await read(a)
      seen.push(await stored())
    }
    expect(seen).toEqual([1, 1, 1, 1, 1, 1, 1, 8, 8, 10, 10])
  })

  it('gün dönünce önceki günün kalan farkı 60 saniye beklemeden yazılır', async () => {
    const a = await setup()
    m.env.clock.set('2026-11-18T23:59:30.000Z')
    await read(a, 3)
    expect(await stored()).toBe(1)
    m.env.clock.set('2026-11-19T00:00:05.000Z')
    await read(a)
    await settled()
    expect(rows()).toEqual([
      { day: '2026-11-18', requests: 3 },
      { day: '2026-11-19', requests: 1 },
    ])
  })
})

/** Aynı veritabanı dosyasında ikinci sunucu; kapanış kancası `main.ts` gibi veri katmanını kapatır. */
function server() {
  const db = openDatabase(m.env.path)
  const adb = testAdb(db)
  const clock = domainClock(m.env.clock)
  const ids = ulidIdGen(() => m.env.clock.now().getTime())
  const { logger, lines } = memoryLogger()
  const audit = new AuditService({ db: adb, clock, ids, spool: new MemoryAnchorSpool() })
  const config = testConfig()
  const services = createServices({ db, adb, config, clock, ids, logger, audit, notifications: new NotificationService(adb, clock, ids) })
  const app = buildApp({ config, logger, clock: m.env.clock, services })
  app.addHook('onClose', async () => {
    await adb.close()
    db.close()
  })
  const get = async (a: Agent): Promise<number> => (await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { authorization: `Bearer ${a.token}` } })).statusCode
  return { app, adb, lines, get }
}

describe('kapanış', () => {
  it('düzgün kapanıp açılan sunucuda istek sayacı eksiksizdir', async () => {
    const a = await setup()
    const first = server()
    for (let i = 0; i < 5; i++) expect(await first.get(a)).toBe(200)
    await first.app.close()
    expect(first.lines.filter((l) => l.msg === 'usage counter write failed')).toEqual([])
    expect(await stored()).toBe(5)
    const second = server()
    expect(await second.get(a)).toBe(200)
    await second.app.close()
    expect(await stored()).toBe(6)
  })

  it('kapanmadan açılan sunucuda yalnız son yazımdan sonraki çağrılar eksiktir', async () => {
    const a = await setup()
    const first = server()
    for (let i = 0; i < 5; i++) await first.get(a)
    await settled(first.adb)
    const second = server()
    expect(await second.get(a)).toBe(200)
    await settled(second.adb)
    expect(await stored()).toBe(2)
    await second.app.close()
    await first.app.close()
  })
})

describe('yazma sayacı ve yeniden açılış', () => {
  it('yazma sayacı kapanışla da kapanışsız da eksiksizdir', async () => {
    m = await recEnv()
    const a = await m.agent('counter-a', ['read', 'write:issues'])
    const projectId = (await m.project('SR')).id
    const write = async (s: ReturnType<typeof server>): Promise<number> =>
      (await s.app.inject({ method: 'POST', url: '/api/v1/issues', headers: { authorization: `Bearer ${a.token}`, 'idempotency-key': idemKey() }, payload: { projectId, title: 'x' } })).statusCode
    const writes = (): unknown => m.env.db.prepare('SELECT SUM(writes) AS n FROM agent_usage_day').get()
    const first = server()
    expect(await write(first)).toBe(201)
    const second = server()
    expect(await write(second)).toBe(201)
    expect(writes()).toEqual({ n: 2 })
    await second.app.close()
    await first.app.close()
    expect(writes()).toEqual({ n: 2 })
  })
})

describe('ajan silme', () => {
  it('token’ı olmayan ajan sayaç satırlarıyla birlikte silinir', async () => {
    m = await recEnv()
    expect((await m.ceo('POST', '/agents', { body: { id: 'bos-ajan', displayName: 'x' } })).statusCode).toBe(201)
    m.env.db.prepare("INSERT INTO agent_usage_day (agent_id, day, requests) VALUES ('bos-ajan', '2026-11-18', 1)").run()
    expect((await m.ceo('DELETE', '/agents/bos-ajan')).statusCode).toBe(204)
    expect(rows()).toEqual([])
  })
})
