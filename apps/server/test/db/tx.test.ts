import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Uow } from '../../src/core/tx.js'
import { AuditService } from '../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { EventService } from '../../src/events/service.js'
import { domainClock } from '../../src/clock.js'
import { ulidIdGen } from '../../src/ids.js'
import { assertOutsideTx, currentAuthority, declareAuthority, runInContext, type Authority, type TxOptions } from '../../src/db/async.js'
import { fakeClock, memoryLogger } from '../helpers.js'
import { tempDb } from './testdb.js'

// Ek G durum tablosu (spec-0031 R-2): her satırın en az bir sınaması burada.

const SYSTEM: Authority = { kind: 'system', name: 'test' }
function sys<R>(fn: () => Promise<R>): Promise<R>
function sys<R>(fn: () => R): R
function sys(fn: () => unknown): unknown {
  return runInContext(SYSTEM, fn)
}
const code = (c: string) => expect.objectContaining({ code: c })
const add = (v: string) => adb.run('INSERT INTO t (v) VALUES (?)', [v])

let t: ReturnType<typeof tempDb>
let adb: ReturnType<typeof tempDb>['adb']
const rows = (): string[] => (t.db.prepare('SELECT v FROM t ORDER BY id').all() as Array<{ v: string }>).map((r) => r.v)

beforeEach(() => {
  t = tempDb()
  adb = t.adb
  t.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL UNIQUE)')
  t.db.exec('CREATE TABLE c (id INTEGER PRIMARY KEY, t_id INTEGER NOT NULL REFERENCES t(id))')
})
afterEach(() => t.cleanup())

describe('sorgu ve en dış işlem', () => {
  it('konumlu ve adlı parametre; run kendi başına bir işlemdir', async () => {
    await sys(async () => {
      expect(await adb.run('INSERT INTO t (v) VALUES (?)', ['a'])).toEqual({ changes: 1 })
      await adb.run('INSERT INTO t (v) VALUES (@v)', { v: 'b' })
    })
    expect(await adb.get('SELECT v FROM t WHERE v = @v', { v: 'b' })).toEqual({ v: 'b' })
    expect(await adb.get('SELECT v FROM t WHERE v = ?', ['yok'])).toBeUndefined()
    expect(await adb.all('SELECT v FROM t ORDER BY id')).toEqual([{ v: 'a' }, { v: 'b' }])
  })

  it('fn hatası aynen çıkar, her şey geri alınır', async () => {
    const boom = new Error('boom')
    await expect(sys(() => adb.tx(async () => { await add('a'); throw boom }))).rejects.toBe(boom)
    expect(rows()).toEqual([])
    expect(t.db.inTransaction).toBe(false)
  })

  it('bildirilmemiş yetki ve bağlamsız çağrı: no_authority, 0 satır', async () => {
    await expect(add('a')).rejects.toEqual(code('no_authority'))
    await expect(runInContext(null, () => add('a'))).rejects.toEqual(code('no_authority'))
    await expect(runInContext(null, () => adb.tx(() => add('a')))).rejects.toEqual(code('no_authority'))
    expect(rows()).toEqual([])
    expect(adb.counts.no_authority).toBe(3)
  })

  it('yetki akış başına bir kez bildirilir; system bildirilemez', async () => {
    runInContext(null, () => {
      expect(currentAuthority()).toBeNull()
      expect(() => declareAuthority(SYSTEM)).toThrow(code('authority_misuse'))
      declareAuthority({ kind: 'public', caller: 'x' })
      expect(() => declareAuthority({ kind: 'public', caller: 'y' })).toThrow(code('authority_misuse'))
      expect(currentAuthority()).toEqual({ kind: 'public', caller: 'x' })
    })
    expect(() => declareAuthority({ kind: 'public', caller: 'x' })).toThrow(code('authority_misuse'))
  })

  it('işlem dışında yazan get/all koşmaz', async () => {
    await expect(sys(() => adb.get("INSERT INTO t (v) VALUES ('a') RETURNING id"))).rejects.toEqual(code('write_outside_tx'))
    await expect(sys(() => adb.all("INSERT INTO t (v) VALUES ('a') RETURNING id"))).rejects.toEqual(code('write_outside_tx'))
    expect(rows()).toEqual([])
    expect(await sys(() => adb.tx(() => adb.get("INSERT INTO t (v) VALUES ('a') RETURNING v")))).toEqual({ v: 'a' })
  })

  it('işlem denetim komutu veri komutu olarak koşmaz', async () => {
    for (const sql of ['COMMIT', ' rollback', 'SAVEPOINT x', 'BEGIN IMMEDIATE']) await expect(sys(() => adb.run(sql))).rejects.toEqual(code('tx_nesting'))
    expect(t.db.inTransaction).toBe(false)
  })

  it('işlem dışı okuma açık işlemi beklemez ve eski değeri görür', async () => {
    let open = (): void => undefined
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const read = new Promise<void>((r) => (open = r)).then(() => adb.all('SELECT v FROM t'))
    await sys(() => adb.tx(async () => { await add('a'); open(); for (const v of ['b', 'c', 'd']) await add(v) }))
    expect(await read).toHaveLength(0)
    expect(await adb.all('SELECT v FROM t')).toHaveLength(4)
  })
})

describe('iç içe işlem', () => {
  it('tx içinde tx savepoint: yakalanan iç hata yalnız içi geri alır', async () => {
    await sys(() =>
      adb.tx(async () => {
        await add('a')
        await adb.tx(async () => { await add('b'); throw new Error('iç') }).catch(() => undefined)
        await adb.tx(() => add('c'))
      }),
    )
    expect(rows()).toEqual(['a', 'c'])
  })

  const nesting: Array<[string, TxOptions, TxOptions]> = [
    ['critical olmayan içinde critical', {}, { critical: true }],
    ['aux içinde aux olmayan', { aux: true }, {}],
    ['iç tx içinde deferForeignKeys', {}, { deferForeignKeys: true }],
  ]
  it.each(nesting)('%s: tx_nesting ve yutulsa da 0 satır', async (_n, outer, inner) => {
    await expect(
      sys(() => adb.tx(async () => {
        await add('a')
        await expect(adb.tx(() => add('b'), inner)).rejects.toEqual(code('tx_nesting'))
      }, outer)),
    ).rejects.toEqual(code('tx_aborted'))
    expect(rows()).toEqual([])
  })

  it('izinli iç içe biçimler geçer', async () => {
    await sys(() => adb.tx(() => adb.tx(() => add('a'), { critical: true }), { critical: true }))
    await sys(() => adb.tx(() => adb.tx(() => add('b'), { aux: true }), { aux: true }))
    await sys(() => adb.tx(() => adb.tx(() => add('c'), { aux: true })))
    expect(rows()).toEqual(['a', 'b', 'c'])
  })

  it('paralel düz komutlar çağrı sırasıyla koşar', async () => {
    await sys(() => adb.tx(() => Promise.all(['a', 'b', 'c', 'd'].map(add))))
    expect(rows()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('iç tx açıkken kapsayan bağlamdan ikinci tx ya da komut: hemen sibling_savepoint', async () => {
    for (const second of [() => adb.tx(async () => undefined), () => add('y')]) {
      await expect(
        sys(() => adb.tx(async () => {
          // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
          const inner = adb.tx(() => add('x'))
          await expect(second()).rejects.toEqual(code('sibling_savepoint'))
          await inner
        })),
      ).rejects.toEqual(code('tx_aborted'))
    }
    expect(rows()).toEqual([])
  })

  it('probe kilitlenmesi: iç tx kapsayan bağlamda başlatılmış komutu beklerse 1 sn içinde hata', async () => {
    const start = performance.now()
    await expect(
      sys(() => adb.tx(async () => {
        let go = (): void => undefined
        const gate = new Promise<void>((r) => (go = r))
        // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
        const late = gate.then(() => add('dış'))
        await adb.tx(async () => { go(); await late })
      })),
    ).rejects.toEqual(code('sibling_savepoint'))
    expect(performance.now() - start).toBeLessThan(1_000)
    expect(rows()).toEqual([])
  })

  it('kapsayan fn biterken ya da düşerken iç tx açıksa geri alma onu bekler, sonuç hatadır', async () => {
    let innerDone = 0
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const inner = (): void => { void adb.tx(async () => { await add('x'); await add('y') }).then(() => innerDone++, () => innerDone++) }
    await expect(sys(() => adb.tx(async () => inner()))).rejects.toEqual(code('tx_aborted'))
    expect(innerDone).toBe(1)
    await expect(sys(() => adb.tx(async () => { inner(); throw new Error('dış') }))).rejects.toThrow('dış')
    expect(innerDone).toBe(2)
    expect(rows()).toEqual([])
    expect(adb.counts.tx_closed).toBeUndefined()
  })

  it('açık işlemin içinden başlayan yeni akış sırayı beklemez: hata', async () => {
    await expect(sys(() => adb.tx(async () => { await sys(() => add('x')) }))).rejects.toEqual(code('tx_nesting'))
    await expect(sys(() => adb.tx(async () => { await sys(() => add('x')).catch(() => undefined) }))).rejects.toEqual(code('tx_aborted'))
    expect(rows()).toEqual([])
  })
})

describe('bozuk çerçeve', () => {
  it('yutulan veritabanı hatası: sonraki komut ve normal dönüş tx_aborted, cause ilk hata', async () => {
    let first: unknown
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = sys(() =>
      adb.tx(async () => {
        await add('a')
        await add('a').catch((e: unknown) => (first = e))
        await expect(add('b')).rejects.toEqual(code('tx_aborted'))
      }),
    )
    const e = await p.catch((x: unknown) => x as Error)
    expect(e).toEqual(code('tx_aborted'))
    expect((e as Error).cause).toBe(first)
    expect(String(e)).not.toContain('INSERT')
    expect(rows()).toEqual([])
  })

  it('katmanın kendi hataları da bozar', async () => {
    const swallow: Array<() => Promise<unknown> | void> = [
      () => assertOutsideTx('git'),
      () => adb.readTx(() => add('x')).then(() => sys(() => add('y'))),
      () => adb.tx(async () => undefined, { deferForeignKeys: true }),
    ]
    for (const bad of swallow) {
      await expect(sys(() => adb.tx(async () => { try { await bad() } catch { /* yutuldu */ } }))).rejects.toEqual(code('tx_aborted'))
    }
    expect(rows()).toEqual([])
    expect(() => assertOutsideTx('git')).not.toThrow()
  })

  it('açık async işlemdeki senkron komut hatası da bozar', async () => {
    await expect(
      sys(() => adb.tx(async () => {
        await add('a')
        try { t.db.prepare('INSERT INTO t (v) VALUES (?)').run('a') } catch { /* yutuldu */ }
      })),
    ).rejects.toEqual(code('tx_aborted'))
    expect(rows()).toEqual([])
  })
})

describe('Uow köprüde', () => {
  const ctx = { principal: { kind: 'ceo', name: 'CEO' }, via: 'cli' } as unknown as Parameters<Uow['writeAsync']>[0]
  function uowEnv() {
    const clock = domainClock(fakeClock())
    const ids = ulidIdGen(() => 0)
    const events = new EventService(t.adb, clock, ids)
    const audit = new AuditService({ db: t.adb, clock, ids, spool: new MemoryAnchorSpool() })
    return { events, uow: new Uow(t.adb, audit, memoryLogger().logger, events) }
  }
  const sync = (v: string) => t.db.prepare('INSERT INTO t (v) VALUES (?)').run(v)

  it('düz tx içinde Uow savepoint; attempt kendi çerçevesini açar', async () => {
    const { uow } = uowEnv()
    await sys(() =>
      adb.tx(async () => {
        await add('a')
        await uow.writeAsync(ctx, async (tx) => {
          sync('b')
          expect((await tx.attempt(async () => sync('b'))).ok).toBe(false)
          await uow.writeAsync(ctx, async () => sync('c'))
        })
        await expect(uow.writeAsync(ctx, async () => { sync('d'); throw new Error('iç') })).rejects.toThrow('iç')
        await add('e')
      }),
    )
    expect(rows()).toEqual(['a', 'b', 'c', 'e'])
  })

  it('Uow olayları yalnız en dış COMMIT sonrası yayılır; geri alınırsa atılır', async () => {
    const { uow, events } = uowEnv()
    const seen: boolean[] = []
    events.subscribe(() => seen.push(t.db.inTransaction))
    const record = () => uow.writeAsync(ctx, async () => { await events.recordAsync({ type: 'issue.updated' } as Parameters<EventService['recordAsync']>[0]) })
    await sys(() => adb.tx(async () => { await record(); await add('a'); expect(seen).toEqual([]) }))
    expect(seen).toEqual([false])
    await expect(sys(() => adb.tx(async () => { await record(); throw new Error('x') }))).rejects.toThrow('x')
    await sys(record)
    expect(seen).toEqual([false, false])
  })
})

describe('readTx', () => {
  it('tek anlık görüntü, sıraya girmez, yetki istemez; yazma ve tx hata verir', async () => {
    await sys(() => add('a'))
    expect(await adb.readTx(async () => [await adb.get('SELECT count(*) n FROM t'), await adb.get('SELECT count(*) n FROM t')])).toEqual([{ n: 1 }, { n: 1 }])
    await expect(sys(() => adb.readTx(() => add('b')))).rejects.toEqual(code('write_outside_tx'))
    await expect(sys(() => adb.readTx(() => adb.tx(() => add('b'))))).rejects.toEqual(code('tx_nesting'))
    await expect(sys(() => adb.readTx(async () => { t.db.prepare("INSERT INTO t (v) VALUES ('c')").run() }))).rejects.toEqual(code('write_outside_tx'))
    expect(rows()).toEqual(['a'])
  })

  it('tx içinde readTx aynı işlemdir: kendi yazdığını görür, yazmayı engellemez', async () => {
    await sys(() => adb.tx(async () => {
      await add('a')
      await adb.readTx(async () => { expect(await adb.all('SELECT v FROM t')).toHaveLength(1); await add('b') })
    }))
    expect(rows()).toEqual(['a', 'b'])
  })
})

describe('kapanmış işlem', () => {
  it('işlemde kurulan zamanlayıcı, olay abonesi ve paylaşılan söz kapanmış işleme yazamaz', async () => {
    const late: Array<Promise<unknown>> = []
    let shared: Promise<unknown> | undefined
    await sys(() => adb.tx(async () => {
      await add('a')
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      late.push(new Promise((resolve) => setTimeout(() => resolve(add('z').catch((e: unknown) => e)), 5)))
      late.push(new Promise((resolve) => setImmediate(() => { try { t.db.prepare("INSERT INTO t (v) VALUES ('s')").run(); resolve('yazdı') } catch (e) { resolve(e) } })))
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      shared = new Promise((r) => setTimeout(r, 5)).then(() => adb.tx(() => add('p'))).catch((e: unknown) => e)
    }))
    for (const r of [...(await Promise.all(late)), await shared]) expect(r).toEqual(code('tx_closed'))
    expect(rows()).toEqual(['a'])
  })
})

describe('deferForeignKeys', () => {
  it('en dış işlemde denetim COMMIT\'te; ihlal kalırsa 0 satır', async () => {
    const child = () => adb.run('INSERT INTO c (t_id) VALUES (1)')
    await expect(sys(() => adb.tx(child))).rejects.toThrow(/FOREIGN KEY/)
    await sys(() => adb.tx(async () => { await child(); await add('a') }, { deferForeignKeys: true }))
    expect(rows()).toEqual(['a'])
    await expect(sys(() => adb.tx(() => adb.run('INSERT INTO c (t_id) VALUES (99)'), { deferForeignKeys: true }))).rejects.toThrow(/FOREIGN KEY/)
    expect(await adb.all('SELECT * FROM c')).toHaveLength(1)
    expect(t.db.inTransaction).toBe(false)
  })
})

describe('yeniden denetim', () => {
  function flow(opts: { deny?: () => boolean } = {}) {
    let runs = 0
    const authority: Authority = { kind: 'recheck', caller: 'ceo', run: async () => { runs++; expect(adb.inTx()).toBe(true); if (opts.deny?.()) throw new Error('ret') } }
    return { authority, runs: () => runs }
  }

  it('ilk COMMIT\'e kadar her işlemde koşar, sonra yalnız critical\'de', async () => {
    const f = flow()
    await runInContext(f.authority, async () => {
      await adb.tx(() => add('aux'), { aux: true })
      expect([f.runs(), adb.hasCommitted()]).toEqual([0, false])
      await add('a')
      expect([f.runs(), adb.hasCommitted()]).toEqual([1, true])
      await add('b')
      expect(f.runs()).toBe(1)
      await adb.tx(() => add('c'), { critical: true })
      expect(f.runs()).toBe(2)
    })
  })

  it('externalEffect ilk COMMIT gibi sayılır; readTx sayılmaz', async () => {
    const f = flow()
    await runInContext(f.authority, async () => {
      await adb.readTx(async () => undefined)
      expect(adb.hasCommitted()).toBe(false)
      adb.externalEffect()
      expect(adb.hasCommitted()).toBe(true)
      await add('a')
      expect(f.runs()).toBe(0)
    })
  })

  it('önceki COMMIT\'ten sonra critical reddedilirse kendi hatası, 0 satır; önceki satır kalır', async () => {
    let deny = false
    const f = flow({ deny: () => deny })
    await runInContext(f.authority, async () => {
      await add('a')
      deny = true
      await expect(adb.tx(() => add('b'), { critical: true })).rejects.toThrow('ret')
      await add('c')
    })
    expect(rows()).toEqual(['a', 'c'])
  })
})
