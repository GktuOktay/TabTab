import { afterEach, describe, expect, it } from 'vitest'
import { domainClock } from '../../../src/clock.js'
import { ulidIdGen } from '../../../src/ids.js'
import { EventService } from '../../../src/events/service.js'
import { runInContext } from '../../../src/db/async.js'
import { fakeClock } from '../../helpers.js'
import { SYSTEM_TEST, tempDb } from '../testdb.js'
import { recEnv } from '../../records/env.js'

// Yarış satırları (spec-0031 Ek B): Y5 olay akışı, Y12 dış bildirim testi.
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
    const undone = Array.from({ length: 50 }, () => rollsBack())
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
      const results = await Promise.allSettled(
        undone.map(async (undo) => {
          return await sys(() =>
            t.adb.tx(async () => {
              await events.recordAsync({ type: 'counter' })
              if (undo) throw new Error('geri al')
            }),
          )
        }),
      )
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

describe('Y12: dış bildirim testi dakikada bir kez gönderilir', () => {
  const NTFY = { TABTAB_NTFY_URL: 'https://ntfy.example.com', TABTAB_NTFY_TOPIC: 'tabtab-test' }

  async function env() {
    const pushes: string[] = []
    const w = await recEnv(NTFY, { externalTransport: { sendMail: () => Promise.resolve(), sendNtfy: (_t, m) => Promise.resolve(void pushes.push(m.message)) } })
    cleanup = () => w.close()
    const count = (sql: string): number => (w.env.db.prepare(sql).get() as { c: number }).c
    return { w, pushes, count, test: () => w.ceo('POST', '/notification-external/test') }
  }

  it('10 eşzamanlı istek: 1 gönderim, 9 adet 429', async () => {
    const { pushes, count, test } = await env()
    const codes = (await Promise.all(Array.from({ length: 10 }, test))).map((r) => r.statusCode).sort()
    expect(codes).toEqual([200, 429, 429, 429, 429, 429, 429, 429, 429, 429])
    expect(pushes).toHaveLength(1)
    expect(count("SELECT COUNT(*) AS c FROM audit_event WHERE action = 'testExternalNotify'")).toBe(1)
  })

  it('denetim satırı yazılamazsa teslim satırı da açılmaz ve gönderilmez', async () => {
    const { w, pushes, count, test } = await env()
    w.env.db.exec("CREATE TRIGGER t_denetim BEFORE INSERT ON audit_event WHEN NEW.action = 'testExternalNotify' BEGIN SELECT RAISE(ABORT, 'dolu'); END")
    expect((await test()).statusCode).toBe(500)
    expect(count('SELECT COUNT(*) AS c FROM notify_delivery')).toBe(0)
    expect(pushes).toEqual([])
  })
})
