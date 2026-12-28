import { afterEach, describe, expect, it } from 'vitest'
import { domainClock } from '../../src/clock.js'
import { asyncOf, currentAuthority } from '../../src/db/async.js'
import { ulidIdGen } from '../../src/ids.js'
import { isDue, JobRunner, latestScheduledAt, type JobDef } from '../../src/jobs/runner.js'
import { NotificationService } from '../../src/notifications/service.js'
import { tempDb } from '../db/testdb.js'
import { fakeClock, memoryLogger } from '../helpers.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const D = (s: string): Date => new Date(s)

describe('zamanlama (UTC)', () => {
  it('saatlik: hiç çalışmadıysa ya da 1 saat geçtiyse', () => {
    const s = { kind: 'hourly' } as const
    expect(isDue(s, null, D('2026-11-18T10:00:00Z'))).toBe(true)
    expect(isDue(s, '2026-11-18T09:30:00Z', D('2026-11-18T10:29:59Z'))).toBe(false)
    expect(isDue(s, '2026-11-18T09:30:00Z', D('2026-11-18T10:30:00Z'))).toBe(true)
  })
  it('günlük 02:30: saatten önce due değil, sonra bir kez due', () => {
    const s = { kind: 'daily', hour: 2, minute: 30 } as const
    expect(latestScheduledAt(s, D('2026-11-18T02:29:00Z'))!.toISOString()).toBe('2026-11-17T02:30:00.000Z')
    expect(isDue(s, '2026-11-17T02:31:00Z', D('2026-11-18T02:29:00Z'))).toBe(false)
    expect(isDue(s, '2026-11-17T02:31:00Z', D('2026-11-18T02:30:00Z'))).toBe(true)
    expect(isDue(s, '2026-11-18T02:30:05Z', D('2026-11-18T20:00:00Z'))).toBe(false)
  })
  it('haftalık Pazar 02:00', () => {
    const s = { kind: 'weekly', day: 0, hour: 2, minute: 0 } as const
    // 2026-11-22 Pazar
    expect(latestScheduledAt(s, D('2026-11-18T10:00:00Z'))!.toISOString()).toBe('2026-11-15T02:00:00.000Z')
    expect(latestScheduledAt(s, D('2026-11-22T01:00:00Z'))!.toISOString()).toBe('2026-11-15T02:00:00.000Z')
    expect(latestScheduledAt(s, D('2026-11-22T02:00:00Z'))!.toISOString()).toBe('2026-11-22T02:00:00.000Z')
    expect(isDue(s, '2026-11-15T02:00:10Z', D('2026-11-21T23:00:00Z'))).toBe(false)
    expect(isDue(s, '2026-11-15T02:00:10Z', D('2026-11-22T02:00:00Z'))).toBe(true)
  })
})

describe('JobRunner', () => {
  function make(jobs: JobDef[]) {
    const t = tempDb()
    cleanups.push(t.cleanup)
    const clock = fakeClock()
    const dc = domainClock(clock)
    const ids = ulidIdGen(() => clock.now().getTime())
    const notifications = new NotificationService(t.db, dc, ids)
    const { logger } = memoryLogger()
    return { ...t, clock, notifications, runner: new JobRunner({ db: asyncOf(t.db), clock, domainClock: dc, ids, logger, notifications, jobs }) }
  }

  it('tick yalnız zamanı gelen işleri çalıştırır ve job_run yazar', async () => {
    const calls: string[] = []
    const m = make([
      { name: 'h', schedule: { kind: 'hourly' }, run: () => (calls.push('h'), { ok: true, detail: { n: 1 } }) },
      { name: 'd', schedule: { kind: 'daily', hour: 2, minute: 30 }, run: () => (calls.push('d'), { ok: true, detail: {} }) },
    ])
    expect(await m.runner.tick()).toEqual(['h', 'd']) // 10:00 → daily 02:30 geçti ve hiç çalışmadı
    expect(await m.runner.tick()).toEqual([])
    m.clock.set('2026-11-18T11:00:00.000Z')
    expect(await m.runner.tick()).toEqual(['h'])
    m.clock.set('2026-11-19T02:30:00.000Z')
    expect(await m.runner.tick()).toEqual(['h', 'd'])
    const rows = m.db.prepare('SELECT job, result, finished_at FROM job_run ORDER BY started_at, job').all() as Array<{ job: string; result: string; finished_at: string }>
    expect(rows.every((r) => r.result === 'ok' && r.finished_at)).toBe(true)
    expect(calls).toEqual(['h', 'd', 'h', 'h', 'd'])
  })

  it('başarısız iş: failed + urgent bildirim; atılan hata da yakalanır', async () => {
    const m = make([
      { name: 'bad', schedule: { kind: 'hourly' }, run: () => ({ ok: false, detail: { why: 'x' } }) },
      { name: 'boom', schedule: { kind: 'hourly' }, run: () => { throw new Error('patladı') } },
    ])
    await m.runner.tick()
    const rows = m.db.prepare('SELECT job, result, detail FROM job_run ORDER BY job').all() as Array<{ job: string; result: string; detail: string }>
    expect(rows.map((r) => [r.job, r.result])).toEqual([['bad', 'failed'], ['boom', 'failed']])
    expect(JSON.parse(rows[1]!.detail)).toEqual({ error: 'patladı' })
    const urgent = await m.notifications.list({ kind: 'ceo' })
    expect(urgent).toHaveLength(2)
    expect(urgent.every((n) => n.urgent && n.visibility === 'internal')).toBe(true)
  })

  it('aynı iş çakışmaz (çalışırken ikinci tetik null)', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const m = make([{ name: 'slow', schedule: { kind: 'hourly' }, run: async () => (await gate, { ok: true, detail: {} }) }])
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const first = m.runner.runJob('slow')
    expect(await m.runner.runJob('slow')).toBeNull()
    release()
    expect((await first)!.result).toBe('ok')
    await expect(m.runner.runJob('yok')).rejects.toThrow(/unknown job/)
  })

  it('iş system:<ad> yetkisiyle koşar; süren tick bitmeden yenisi başlamaz; durdurulan tur yeni iş açmaz', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let seen: unknown
    const calls: string[] = []
    const m = make([
      { name: 'slow', schedule: { kind: 'hourly' }, run: async () => ((seen = currentAuthority()), await gate, { ok: true, detail: {} }) },
      { name: 'next', schedule: { kind: 'hourly' }, run: () => (calls.push('next'), { ok: true, detail: {} }) },
    ])
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const first = m.runner.tick()
    expect(await m.runner.tick()).toEqual([])
    m.runner.stop()
    release()
    await m.runner.idle()
    expect(await first).toEqual(['slow'])
    expect(calls).toEqual([])
    expect(seen).toEqual({ kind: 'system', name: 'slow' })
  })
})
