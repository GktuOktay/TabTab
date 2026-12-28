import { afterEach, describe, expect, it } from 'vitest'
import { domainClock } from '../../../src/clock.js'
import { ulidIdGen } from '../../../src/ids.js'
import { EventService } from '../../../src/events/service.js'
import { runInContext } from '../../../src/db/async.js'
import { fakeClock } from '../../helpers.js'
import { SYSTEM_TEST, tempDb } from '../testdb.js'

// Yarış satırları (spec-0031 Ek B): Y5 olay akışı.
let cleanup: (() => unknown) | undefined
afterEach(async () => {
  await cleanup?.()
  cleanup = undefined
})

const sys = <R>(fn: () => Promise<R>): Promise<R> => runInContext(SYSTEM_TEST, fn)

describe('Y5: olay sırası COMMIT sırasıdır', () => {
  it('50 yazmanın bir kısmı geri alınırken okuyucu hiçbir olayı atlamaz, iki kez almaz', async () => {
    const t = tempDb()
    cleanup = t.cleanup
    const events = new EventService(t.adb, domainClock(fakeClock()), ulidIdGen(() => Date.parse('2026-11-18T10:00:00.000Z')))
    const first = await sys(() => events.recordAsync({ type: 'counter' }))
    const live: string[] = []
    events.subscribe((e) => live.push(e.id))

    // Sabit tohum: hangi yazmaların geri alındığı her koşuda aynıdır.
    let seed = 31
    const rollsBack = (): boolean => (seed = (seed * 48271) % 2147483647) % 3 === 0
    const writes = Array.from({ length: 50 }, rollsBack).map(async (undo) => {
      return await sys(() =>
        t.adb.tx(async () => {
          await events.recordAsync({ type: 'counter' })
          if (undo) throw new Error('geri al')
        }),
      )
    })

    const read: string[] = []
    let done = false
    const readAll = async (): Promise<void> => {
      for (let cursor = first.id; ; ) {
        const last = done
        const batch = (await sys(() => events.since(cursor))).events.map((e) => e.id)
        read.push(...batch)
        cursor = batch.at(-1) ?? cursor
        if (last) return
        await new Promise((r) => setImmediate(r))
      }
    }
    const written = async () => {
      const results = await Promise.allSettled(writes)
      done = true
      return results
    }
    const [results] = await Promise.all([written(), readAll()])

    const rows = (t.db.prepare('SELECT id FROM event_log ORDER BY rowid').all() as Array<{ id: string }>).map((r) => r.id).slice(1)
    const rolled = results.filter((r) => r.status === 'rejected').length
    expect(rolled).toBeGreaterThan(0)
    expect(rows).toHaveLength(50 - rolled)
    expect(read).toEqual(rows)
    expect(live).toEqual(rows)
  })
})
