import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditService } from '../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { domainClock } from '../../src/clock.js'
import { Uow } from '../../src/core/tx.js'
import { currentAuthority, runInContext, SqliteAsyncDb, type AsyncDbTestOptions, type BridgeCondition } from '../../src/db/async.js'
import { EventService } from '../../src/events/service.js'
import { ulidIdGen } from '../../src/ids.js'
import { identityEnv } from '../auth/env.js'
import { fakeClock, memoryLogger } from '../helpers.js'
import { addApiRoutes, tempDb } from './testdb.js'

// Kalan köprü koşulları K2, K4, K5, K6 (spec-0031 R-2, AC-1, Ek B): her denetim koşul açıkken geçer, yalnız o koşul kapatılınca kırılır.

function sys<R>(fn: () => Promise<R>): Promise<R>
function sys<R>(fn: () => R): R
function sys(fn: () => unknown): unknown {
  return runInContext({ kind: 'system', name: 'test' }, fn)
}
const code = (c: string) => expect.objectContaining({ code: c })
const ctx = { principal: { kind: 'ceo', name: 'CEO' }, via: 'cli' } as unknown as Parameters<Uow['writeAsync']>[0]

const open: Array<() => void> = []
afterEach(() => { while (open.length) open.pop()!() })

function env(test: AsyncDbTestOptions = {}) {
  const t = tempDb({ async: { test } })
  open.push(t.cleanup)
  t.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  const clock = domainClock(fakeClock())
  const ids = ulidIdGen(() => 0)
  const events = new EventService(t.adb, clock, ids)
  const audit = new AuditService({ db: t.adb, clock, ids, spool: new MemoryAnchorSpool() })
  return {
    ...t,
    events,
    uow: new Uow(t.adb, audit, memoryLogger().logger, events),
    add: (v: string) => t.adb.run('INSERT INTO t (v) VALUES (?)', [v]),
    rows: () => (t.db.prepare('SELECT v FROM t ORDER BY id').all() as Array<{ v: string }>).map((r) => r.v),
  }
}
type E = ReturnType<typeof env>

const checks: Record<Exclude<BridgeCondition, 'K2'>, (e: E) => Promise<void>> = {
  // `Uow` açık async işlemi görür: içindeki hata yalnız kendi savepoint'ini geri alır.
  K4: async (e) => {
    let seen: object | null = null
    await sys(() => e.adb.tx(async () => {
      await e.add('a')
      await e.uow.writeAsync(ctx, async () => { seen = e.adb.bridgedTx(); await e.add('b') })
      await e.uow.writeAsync(ctx, async () => { await e.add('c'); throw new Error('iç') }).catch(() => undefined)
    }))
    expect(seen).not.toBeNull()
    expect(e.rows()).toEqual(['a', 'b'])
  },
  // `writeAsync`'e verilen Promise dönmeyen geri çağrı reddedilir, hiçbir şey yazılmaz.
  K5: async (e) => {
    const wrong = e.uow.writeAsync.bind(e.uow) as unknown as (c: typeof ctx, fn: () => void) => Promise<unknown>
    await expect(sys(() => wrong(ctx, () => undefined))).rejects.toEqual(code('sync_callback'))
    expect(e.rows()).toEqual([])
  },
  // Abone, yayanın akışını ve işlemini devralmaz; yayın en dış COMMIT'ten sonradır.
  K6: async (e) => {
    const seen: unknown[] = []
    e.events.subscribe(() => seen.push(currentAuthority()))
    await sys(() => e.adb.tx(async () => { await e.events.recordAsync({ type: 'issue.updated' } as Parameters<EventService['recordAsync']>[0]); await e.add('a') }))
    expect(seen).toEqual([null])
  },
}

// K2'nin öteki iki reddi ayrı sınanır: tek denetimde toplansa ilk kırılan ötekileri kanıtsız bırakırdı.
const k2Refusals = {
  // Kapanmış işlemden kalan akış yazamaz.
  tx_closed: async (e: E) => {
    let late: Promise<unknown> | undefined
    await sys(() => e.adb.tx(async () => {
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      late = new Promise((r) => setImmediate(r)).then(() => e.add('geç').catch((x: unknown) => x))
    }))
    expect(await late).toEqual(code('tx_closed'))
    expect(e.rows()).toEqual([])
  },
  // İç işlem açıkken kapsayan bağlamdan komut reddedilir.
  sibling_savepoint: async (e: E) => {
    let refused: unknown
    await expect(sys(() => e.adb.tx(async () => {
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const inner = e.adb.tx(() => e.add('iç'))
      refused = await e.add('kardeş').catch((x: unknown) => x)
      await inner
    }))).rejects.toEqual(code('tx_aborted'))
    expect(refused).toEqual(code('sibling_savepoint'))
  },
}

/** Sıradaki komutun hemen önünde koşar (test gecikmesi içinden). */
let beforeCommand: (() => void) | null = null
/** İşlem, sıradaki iş beklerken kapanır: o iş sonradan koşamaz. */
const closesWhileQueued = (queue: (e: E) => Promise<unknown>) => async (e: E): Promise<void> => {
  let queued: Promise<unknown> | undefined
  await expect(sys(() => e.adb.tx(async () => {
    const tx = e.adb.bridgedTx()!
    beforeCommand = () => (e.adb as unknown as { rollback: (t: object) => void }).rollback(tx)
    // eslint-disable-next-line tabtab/promise-handled -- hata sonuç olarak toplanır
    queued = queue(e).catch((x: unknown) => x)
    await queued
  }))).rejects.toThrow('no transaction is active')
  expect(await queued).toEqual(code('tx_closed'))
  // Kapanmış işlemden sonra açılan SAVEPOINT bağlantıda açık işlem bırakırdı.
  expect(e.db.inTransaction).toBe(false)
  expect(e.rows()).toEqual([])
}
describe('K2, K4-K6', () => {
  it.each(Object.keys(checks) as BridgeCondition[])('%s açıkken geçer, kapalıyken kırılır', async (k) => {
    await checks[k](env())
    const failure = await checks[k](env({ off: [k] })).then(() => null, (x: unknown) => x as Error)
    expect(failure?.name).toBe('AssertionError')
  })

  // Tablo düz dizi kalır: `scripts/count-tests.ts` yayılmış ya da hesaplanmış tablonun satırlarını sayamaz.
  const delayed: AsyncDbTestOptions = {
    delay: async () => {
      await new Promise<void>((r) => setImmediate(r))
      const run = beforeCommand
      beforeCommand = null
      run?.()
    },
  }
  it.each([
    ['tx_closed', k2Refusals.tx_closed, {}],
    ['sibling_savepoint', k2Refusals.sibling_savepoint, {}],
    ['tx_closed sıradaki komut', closesWhileQueued((e) => e.add('a')), delayed],
    ['tx_closed sıradaki iç işlem', closesWhileQueued((e) => e.adb.tx(() => e.add('a'))), delayed],
  ] as const)('K2 %s açıkken geçer, kapalıyken kırılır', async (_name, check, options: AsyncDbTestOptions) => {
    await check(env(options))
    const failure = await check(env({ ...options, off: ['K2'] })).then(() => null, (x: unknown) => x as Error)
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
    const e = env({ off: ['K6'] })
    expect(e.adb.isOff('K6')).toBe(true)
    expect(() => new SqliteAsyncDb(e.db)).toThrow(/already exists/)
    vi.stubEnv('NODE_ENV', 'production')
    try {
      expect(() => new SqliteAsyncDb(e.db, { test: {} })).toThrow(/production/)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('1 sn\'yi aşan işlem günlüğe yazılır', async () => {
    const mem = memoryLogger()
    const t = tempDb({ async: { logger: mem.logger } })
    open.push(t.cleanup)
    const slow = vi.spyOn(performance, 'now')
    slow.mockReturnValueOnce(0).mockReturnValue(1_500)
    try {
      await sys(() => t.adb.tx(async () => undefined))
    } finally {
      slow.mockRestore()
    }
    expect(mem.lines.map((l) => l.msg)).toContain('slow transaction')
  })

  it('art arda 200 yazma döngüsü sürerken zamanlayıcı koşar', async () => {
    const e = env()
    let written = 0
    let at: number | null = null
    setTimeout(() => (at = written), 0)
    for (; written < 200; written++) await sys(() => e.add('x'))
    expect(at).not.toBeNull()
    expect(at).toBeLessThan(200)
  })

  it('gecikme eklenince de paralel işlemler doğru sonuç verir', async () => {
    const e = env({ delay: () => new Promise((r) => setImmediate(r)) })
    await Promise.all(Array.from({ length: 8 }, (_, i) => sys(() => e.adb.tx(async () => {
      const { n } = (await e.adb.get('SELECT count(*) n FROM t')) as { n: number }
      await e.adb.tx(() => e.add(`${i}:${n}`))
    }))))
    expect(e.rows()).toEqual(Array.from({ length: 8 }, (_, i) => `${i}:${i}`))
  })
})

describe('karışık HTTP yükü', () => {
  it('modül ve test rotaları gerçek soket üstünden: kayıp satır ve katman hatası yok', async () => {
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
      const headers = { host: new URL(e.config.origin).host, origin: e.config.origin, cookie: `${e.config.sessionCookie.name}=${session.cookie}`, 'x-csrf-token': session.csrf }
      // Gövdesiz DELETE'te `content-type` gönderilirse Fastify 400 döner.
      const send = async (method: string, path: string, body?: unknown) => (await fetch(base + path, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })).status
      const statuses: Record<string, number[]> = {}
      const hit = async (kind: string, method: string, path: string, body?: unknown) => { (statuses[kind] ??= []).push(await send(method, path, body)) }
      const idOf = (sql: string, v: string) => (e.db.prepare(sql).get(v) as { id: string }).id
      let projectId = ''
      // Tur başına en çok iki sözlük yazması: `/test-async` ile birlikte çağıran başına kuyruk sınırı 10'dur, fazlası `write_busy` alır.
      /** İlk turda açılan projeye yazar; güncelleme (çift tur) ve silme (tek tur) bir önceki turun terimine gider. */
      const glossary = (round: number) => {
        if (round === 0) return []
        const out = [
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          hit('sözlük ekle', 'POST', '/glossary', { projectId, term: `t${round}`, definition: 'ilk' }),
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          hit('sözlük listele', 'GET', '/glossary'),
        ]
        if (round > 1) {
          const path = `/glossary/${idOf('SELECT id FROM glossary_term WHERE term = ?', `t${round - 1}`)}`
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          out.push(round % 2 === 0 ? hit('sözlük güncelle', 'PATCH', path, { definition: 'yeni' }) : hit('sözlük sil', 'DELETE', path))
        }
        return out
      }
      for (let round = 0; round < 10; round++) {
        const pairOf = (i: number) => [
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          hit('async', 'POST', '/test-async', { v: `${round}-${i}` }),
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          hit('proje listele', 'GET', '/projects'),
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          hit('proje ekle', 'POST', '/projects', { code: `P${String.fromCharCode(65 + round)}${String.fromCharCode(65 + i)}`, title: 'Yük', startDate: '2026-01-01', targetDate: '2026-12-31' }),
        ]
        const half = (from: number) => Array.from({ length: 4 }, (_, i) => pairOf(from + i)).flat()
        // Proje ekleme de sıraya girer: çağıran sınırı 10'u aşmamak için tur iki yarıda koşar.
        await Promise.all([...glossary(round), ...half(0)])
        await Promise.all(half(4))
        if (round === 0) projectId = idOf('SELECT id FROM project WHERE code = ?', 'PAA')
      }
      const all = (status: number, times: number) => Array<number>(times).fill(status)
      expect(statuses).toEqual({
        async: all(200, 80), 'proje listele': all(200, 80), 'proje ekle': all(201, 80),
        'sözlük ekle': all(201, 9), 'sözlük listele': all(200, 9), 'sözlük güncelle': all(200, 4), 'sözlük sil': all(204, 4),
      })
      expect(e.db.prepare('SELECT term, definition FROM glossary_term ORDER BY term').all()).toEqual(
        [1, 3, 5, 7, 9].map((r) => ({ term: `t${r}`, definition: r < 9 ? 'yeni' : 'ilk' })),
      )
      // 9 ekleme, 4 güncelleme, 4 silme.
      expect(e.db.prepare("SELECT count(*) n FROM audit_event WHERE record_type = 'glossary_term' AND result = 'ok'").get()).toEqual({ n: 17 })
      expect(e.db.prepare("SELECT count(*) n FROM event_log WHERE type = 'record.changed' AND payload_json LIKE '%glossary_term%'").get()).toEqual({ n: 17 })
      expect(e.db.prepare('SELECT count(*) n FROM t').get()).toEqual({ n: 80 })
      expect(e.db.prepare('SELECT count(*) n FROM project').get()).toEqual({ n: 80 })
      expect(e.adb.counts).toEqual({})
    } finally {
      await e.close()
    }
  })
})

// İlk gerçek async modül (spec-0031 T1d-3): sözlük akışı, senkron modül istekleriyle aynı anda.
describe('sözlük HTTP akışı (async), proje yüküyle iç içe', () => {
  it('ekle, listele, güncelle, sil, 404, duplicate, arşiv 409, müşteri boş; satır, denetim ve olay sayıları', async () => {
    const e = identityEnv({ WRITE_LIMIT_PER_MIN: '100000', READ_LIMIT_PER_MIN: '100000' })
    try {
      await e.seedAdmin()
      const { session } = await e.enroll()
      const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object) => e.req(method, url, { session, ...(body ? { body } : {}) })
      const project = async (code: string): Promise<{ id: string }> => {
        const r = await req('POST', '/projects', { code, title: code, startDate: '2026-01-01', targetDate: '2026-12-31' })
        expect(r.statusCode, r.body).toBe(201)
        return r.json() as { id: string }
      }
      const p = await project('GA')
      const closed = await project('GB')
      const n = (sql: string): number => (e.db.prepare(sql).get() as { n: number }).n
      const audits = () => n("SELECT count(*) n FROM audit_event WHERE record_type = 'glossary_term' AND result = 'ok'")
      const events = () => n("SELECT count(*) n FROM event_log WHERE type = 'record.changed' AND payload_json LIKE '%glossary_term%'")
      let loads = 0
      /** Sözlük isteği, başka bir modülün okuması ve yazmasıyla birlikte gider. */
      const mixed = async <T>(glossary: () => Promise<T>): Promise<T> => {
        const code = `L${String.fromCharCode(65 + loads++)}`
        const [out, read] = await Promise.all([glossary(), req('GET', '/projects'), project(code)])
        expect(read.statusCode).toBe(200)
        return out
      }
      const add = (projectId: string, term: string) => req('POST', '/glossary', { projectId, term, definition: `${term} tanımı` })

      const made = await mixed(() => add(p.id, 'Pano'))
      expect(made.statusCode, made.body).toBe(201)
      const id = (made.json() as { id: string }).id
      expect(made.headers['x-audit-id']).toBeTruthy()
      const old = (await add(closed.id, 'Eski')).json() as { id: string }

      const listed = await mixed(() => req('GET', `/glossary?project=${p.id}`))
      expect([listed.statusCode, listed.headers['cache-control']]).toEqual([200, 'no-store'])
      expect((listed.json() as { items: Array<{ term: string }> }).items.map((t) => t.term)).toEqual(['Pano'])

      const patched = await mixed(() => req('PATCH', `/glossary/${id}`, { definition: 'yeni' }))
      expect([patched.statusCode, (patched.json() as { definition: string }).definition]).toEqual([200, 'yeni'])

      const dup = await mixed(() => add(p.id, ' pano '))
      expect([dup.statusCode, dup.body.includes('duplicate')]).toEqual([422, true])

      const missing = '0'.repeat(26)
      expect((await mixed(() => req('PATCH', `/glossary/${missing}`, { definition: 'x' }))).statusCode).toBe(404)
      expect((await mixed(() => req('DELETE', `/glossary/${missing}`))).statusCode).toBe(404)

      e.db.prepare("UPDATE project SET archived_at = '2026-01-01' WHERE id = ?").run(closed.id)
      for (const send of [() => add(closed.id, 'Yeni'), () => req('PATCH', `/glossary/${old.id}`, { definition: 'x' }), () => req('DELETE', `/glossary/${old.id}`)]) {
        const r = await mixed(send)
        expect([r.statusCode, r.body.includes('project_archived')]).toEqual([409, true])
      }

      expect((await req('PUT' as 'PATCH', '/me/customer-view', { on: true })).statusCode).toBe(200)
      const customer = await req('GET', '/glossary')
      expect([customer.statusCode, customer.json()]).toEqual([200, { items: [] }])

      expect((await req('PUT' as 'PATCH', '/me/customer-view', { on: false })).statusCode).toBe(200)
      expect((await mixed(() => req('DELETE', `/glossary/${id}`))).statusCode).toBe(204)
      expect(n('SELECT count(*) n FROM glossary_term')).toBe(1)
      expect(n('SELECT count(*) n FROM project')).toBe(2 + loads)
      // İki ekleme, bir güncelleme, bir silme.
      expect(audits()).toBe(4)
      expect(events()).toBe(4)
      expect(e.adb.counts).toEqual({})
    } finally {
      await e.close()
    }
  })
})
