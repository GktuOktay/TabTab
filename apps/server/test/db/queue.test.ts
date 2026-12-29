import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '../../src/http/problem.js'
import { declareAuthority, runInContext, type AsyncDbTestOptions, type Authority } from '../../src/db/async.js'
import { identityEnv } from '../auth/env.js'
import { memoryLogger } from '../helpers.js'
import { addApiRoutes, anchorsSpooled, holdLock, queued, tempDb, until } from './testdb.js'

// Yazma sırası (spec-0031 R-3, AC-3, Ek G "Sıra").

const caller = (name: string): Authority => ({ kind: 'recheck', caller: name, run: async () => undefined })
const busy = expect.objectContaining({ status: 503, code: 'write_busy', headers: expect.objectContaining({ 'retry-after': '1' }) })
const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e as AppError).code)

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  while (cleanups.length) await cleanups.pop()!()
})

function env(test?: AsyncDbTestOptions) {
  const mem = memoryLogger()
  const t = tempDb({ async: { logger: mem.logger, ...(test && { test }) } })
  cleanups.push(t.cleanup)
  t.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  return { ...t, mem, add: (v: string) => t.adb.run('INSERT INTO t (v) VALUES (?)', [v]), rows: () => (t.db.prepare('SELECT v FROM t ORDER BY id').all() as Array<{ v: string }>).map((r) => r.v) }
}

/** Gerçek uygulama + teste özgü yazma rotaları. */
async function httpEnv() {
  const e = identityEnv()
  e.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  const add = (v: string) => e.adb.run('INSERT INTO t (v) VALUES (?)', [v])
  const config = { action: 'addGlossaryTerm', recordType: 'glossary_term' }
  addApiRoutes(e.app, [
    { method: 'POST', url: '/test-write', config, handler: async () => { await add('istek'); return { ok: true } } },
    { method: 'POST', url: '/test-revoke', config, handler: async () => { await e.adb.tx(() => add('iptal'), { cls: 'guvenlik', critical: true }); return { ok: true } } },
    { method: 'POST', url: '/test-last', config, handler: async (request) => {
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const last = await outcome(e.adb.tx(() => add('last'), { aux: true, cls: 'istek' }))
      request.log.warn({ last }, 'last')
      return { last }
    } },
  ])
  cleanups.push(e.close)
  await e.seedAdmin()
  const { session } = await e.enroll()
  await anchorsSpooled(e.db)
  await e.app.listen({ port: 0, host: '127.0.0.1' })
  return { e, session, port: (e.app.server.address() as AddressInfo).port, rows: () => (e.db.prepare('SELECT v FROM t ORDER BY id').all() as Array<{ v: string }>).map((r) => r.v) }
}

describe('sıra sınırları', () => {
  it('ilk giren ilk çıkar', async () => {
    const e = env()
    await Promise.all(['a', 'b', 'c', 'd'].map((v) => runInContext(caller(v), () => e.add(v))))
    expect(e.rows()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('çağıran başına 10 bekleyen: 11. hemen write_busy; anahtar açma da sayılır; öteki çağıran ve 60 sn sınıfı girer', async () => {
    const e = env()
    const lock = holdLock(e.path)
    const key = () => runInContext(caller('ceo'), () => e.adb.tx(() => e.add('anahtar'), { aux: true, cls: 'istek' }))
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const waiting = Array.from({ length: 10 }, (_, i) => (i % 2 ? key() : runInContext(caller('ceo'), () => e.add('kayıt'))))
    await expect(runInContext(caller('ceo'), () => e.add('fazla'))).rejects.toEqual(busy)
    await expect(key()).rejects.toEqual(busy)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const others = [runInContext(caller('agent:x'), () => e.add('ajan')), runInContext(caller('ceo'), () => e.adb.tx(() => e.add('iptal'), { cls: 'guvenlik' }))]
    lock.release()
    await Promise.all([...waiting, ...others])
    expect(e.rows()).toHaveLength(12)
    expect(e.rows()).not.toContain('fazla')
  })

  it('close, sıradaki yazmalar bitmeden tamamlanmaz', async () => {
    const e = env()
    const lock = holdLock(e.path)
    let closed = false
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const writes = ['a', 'b'].map((v) => runInContext(caller(v), () => e.add(v)))
    await until(() => queued(e.adb) === 2)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const closing = e.adb.close().then(() => {
      closed = true
      return e.rows()
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(closed).toBe(false)
    lock.release()
    expect(await closing).toEqual(['a', 'b'])
    await Promise.all(writes)
  })

  it('toplam 500 bekleyen; aşan hemen write_busy', async () => {
    const e = env()
    const lock = holdLock(e.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const waiting = Array.from({ length: 500 }, (_, i) => runInContext(caller(`agent:${i}`), () => e.add('x')))
    await expect(runInContext(caller('agent:500'), () => e.add('fazla'))).rejects.toEqual(busy)
    lock.release()
    await Promise.all(waiting)
    expect(e.rows()).toHaveLength(500)
  })
})

describe('olay döngüsü turu', () => {
  // Komut gecikmesi kendisi tur verir; ölçülen yazmalar arasındaki turdur, bu yüzden `DB_DELAY` burada kapatılır.
  const noDelay = { delay: async () => undefined }
  const fakeClock = () => {
    const clock = { ms: 0 }
    vi.spyOn(performance, 'now').mockImplementation(() => clock.ms)
    return clock
  }

  it('sıradaki kısa yazmaların arasına tur girmez', async () => {
    const e = env(noDelay)
    fakeClock()
    let turned = false
    setImmediate(() => (turned = true))
    await Promise.all(['a', 'b', 'c', 'd'].map((v) => runInContext(caller(v), () => e.add(v))))
    expect(turned).toBe(false)
    expect(e.rows()).toHaveLength(4)
  })

  it('kesintisiz yazma zinciri süre doldukça bekleyen geri çağrıya sıra verir', async () => {
    const e = env(noDelay)
    const clock = fakeClock()
    const seen: number[] = []
    const probe = () => {
      seen.push(e.rows().length)
      if (seen.length < 2) setImmediate(probe)
    }
    setImmediate(probe)
    await runInContext(caller('ceo'), async () => {
      for (let i = 0; i < 12; i++) await e.adb.tx(async () => { clock.ms += 3; await e.add('x') })
    })
    expect(seen).toEqual([4, 8])
  })

  it('işlem sürerken tur döndüyse sonunda yine tur verilir', async () => {
    const e = env(noDelay)
    fakeClock()
    let turned = false
    await runInContext(caller('ceo'), () => e.adb.tx(async () => {
      await new Promise((r) => setImmediate(r))
      setImmediate(() => (turned = true))
    }))
    expect(turned).toBe(true)
  })
})

describe('süre', () => {
  it('60 sn sınıfı 5 sn\'de düşmez; dolunca günlük ve sayaç', async () => {
    const e = env()
    const lock = holdLock(e.path)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const quick = outcome(runInContext(caller('ceo'), () => e.add('istek')))
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const slow = outcome(runInContext({ kind: 'system', name: 'job' }, () => e.add('iş')))
    await vi.advanceTimersByTimeAsync(5_100)
    expect(await quick).toBe('write_busy')
    expect(queued(e.adb)).toBe(1)
    await vi.advanceTimersByTimeAsync(55_000)
    expect(await slow).toBe('write_busy')
    expect(e.adb.counts.write_busy).toBe(2)
    expect(e.mem.lines.map((l) => l.msg)).toContain('write queue refused a write')
    lock.release()
    expect(e.rows()).toEqual([])
    expect(e.db.pragma('busy_timeout', { simple: true })).toBe(0)
  })

  it('ilk COMMIT\'ten sonraki yazma 60 sn sınıfındadır ve write_busy dönmez', async () => {
    const e = env()
    let lock: ReturnType<typeof holdLock> | undefined
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const second = runInContext(caller('ceo'), async () => {
      await e.add('ilk')
      lock = holdLock(e.path)
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      return outcome(e.adb.tx(() => e.add('ikinci'), { cls: 'istek' }))
    })
    await until0(() => queued(e.adb) === 1 && lock !== undefined)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(queued(e.adb)).toBe(1)
    await vi.advanceTimersByTimeAsync(55_000)
    expect(await second).toBe('queue_timeout')
    lock!.release()
    expect(e.rows()).toEqual(['ilk'])
  })

  it('kilidi başka süreç tutarken olay döngüsü durmaz', async () => {
    const e = env()
    const lock = holdLock(e.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = runInContext(caller('ceo'), () => e.add('a'))
    let worst = 0
    let at = performance.now()
    const beat = setInterval(() => { worst = Math.max(worst, performance.now() - at); at = performance.now() }, 10)
    await new Promise((r) => setTimeout(r, 1_000))
    clearInterval(beat)
    lock.release()
    await p
    expect(worst).toBeLessThan(500)
    expect(e.rows()).toEqual(['a'])
  })
})

describe('HTTP', () => {
  it('5 sn dolunca 503 + Retry-After, 0 satır; aynı anda iptal (60 sn) başarır; last_* düşse istek sürer', async () => {
    const { e, session, rows } = await httpEnv()
    const lock = holdLock(e.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const [write, last] = [e.req('POST', '/test-write', { session, body: {} }), e.req('POST', '/test-last', { session, body: {} })]
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const revoke = e.req('POST', '/test-revoke', { session, body: {} })
    const r = await write
    expect([r.statusCode, r.headers['retry-after'], (r.json() as { code: string }).code]).toEqual([503, '1', 'write_busy'])
    expect([(await last).statusCode, (await last).json()]).toEqual([200, { last: 'write_busy' }])
    lock.release()
    expect((await revoke).statusCode).toBe(200)
    expect(rows()).toEqual(['iptal'])
  })

  it('bağlantısı kopan istek sıradan çıkar; kapanışta sıradaki istek biter, sonrası write_busy', async () => {
    const { e, session, port, rows } = await httpEnv()
    const lock = holdLock(e.path)
    const headers = { host: new URL(e.config.origin).host, origin: e.config.origin, cookie: `${e.config.sessionCookie.name}=${session.cookie}`, 'x-csrf-token': session.csrf, 'content-type': 'application/json' }
    const send = () => {
      let status = 0
      const req = httpRequest({ port, host: '127.0.0.1', method: 'POST', path: '/api/v1/test-write', headers: { ...headers, connection: 'close' } }, (res) => { status = res.statusCode ?? 0; res.resume() })
      const ended = new Promise<number>((resolve) => { req.on('error', () => undefined); req.on('close', () => resolve(status)) })
      req.end('{}')
      return { req, ended }
    }
    const kept = send()
    await until(() => queued(e.adb) === 1)
    const dropped = send()
    await until(() => queued(e.adb) === 2)
    dropped.req.destroy()
    await until(() => queued(e.adb) === 1)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const closing = e.app.close()
    lock.release()
    expect(await kept.ended).toBe(200)
    await closing
    await e.adb.close()
    await expect(runInContext(caller('ceo'), () => e.adb.run("INSERT INTO t (v) VALUES ('geç')"))).rejects.toEqual(busy)
    expect(rows()).toEqual(['istek'])
  })
})

it('bildirim akışa aittir: declareAuthority sonrası sıra çağıranı odur', async () => {
  const e = env()
  await runInContext(null, async () => { declareAuthority(caller('ceo')); await e.add('a') })
  expect(e.rows()).toEqual(['a'])
})

/** Sahte `setTimeout` altında yoklama. */
async function until0(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 1_000 && !ok(); i++) await new Promise((r) => setImmediate(r))
  expect(ok()).toBe(true)
}
