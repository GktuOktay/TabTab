import type { Logger } from 'pino'
import type { Clock as DomainClock, IdGen } from '@tabtab/domain'
import type { Clock } from '../clock.js'
import { asAsync, asyncOf, runInContext, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import type { NotificationEvent, NotificationService } from '../notifications/service.js'
import { addDays, zonedParts, zonedToUtc } from '../digest/tz.js'

// İş çalıştırıcı (spec-0001 §13, A-10, T-8b). Zamanlama UTC'dir. Her çalıştırma `job_run` satırı yazar; başarısızlıkta
// error log + CEO'ya `urgent` bildirim (KA-16). Çalıştırıcı kendi `tick()`'ini çağırır; testler sahte saatle tick sürer.

export type Schedule = { kind: 'hourly' } | { kind: 'every'; minutes: number } | { kind: 'daily'; hour: number; minute: number } | { kind: 'weekly'; day: number; hour: number; minute: number; /** IANA saat dilimi: verilirse gün/saat yerel duvar saatidir (varsayılan UTC). */ tz?: string }

export interface JobOutcome {
  ok: boolean
  /** `job_run.detail` içine JSON olarak yazılır. */
  detail: Record<string, unknown>
  /** ok=false iken bildirim olayı (varsayılan `job_failed`). */
  alarm?: NotificationEvent
  alarmTitle?: string
}

export interface JobContext {
  lastOk(jobNames: readonly string[]): Promise<{ startedAt: string; detail: Record<string, unknown> } | null>
}

export interface JobDef {
  name: string
  schedule: Schedule
  run(ctx: JobContext): Promise<JobOutcome> | JobOutcome
}

export interface JobRunRecord {
  id: string
  job: string
  startedAt: string
  finishedAt: string | null
  result: 'ok' | 'failed' | null
  detail: Record<string, unknown> | null
}

/** `now` itibarıyla programın en son geçmiş çalışma anı (UTC). Saatlikte null: son çalışmadan 1 saat sonra. */
export function latestScheduledAt(s: Schedule, now: Date): Date | null {
  if (s.kind === 'hourly' || s.kind === 'every') return null
  if (s.kind === 'weekly' && s.tz) {
    const z = zonedParts(now, s.tz)
    const at = (back: number): Date => {
      const [y, m, d] = addDays(`${z.y}-${String(z.m).padStart(2, '0')}-${String(z.d).padStart(2, '0')}`, -back).split('-').map(Number) as [number, number, number]
      return zonedToUtc(y, m, d, s.hour, s.minute, s.tz!)
    }
    const back = (z.wd - s.day + 7) % 7
    return at(back).getTime() > now.getTime() ? at(back + 7) : at(back)
  }
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), s.hour, s.minute))
  if (s.kind === 'daily') {
    if (d.getTime() > now.getTime()) d.setUTCDate(d.getUTCDate() - 1)
    return d
  }
  const back = (d.getUTCDay() - s.day + 7) % 7
  d.setUTCDate(d.getUTCDate() - back)
  if (d.getTime() > now.getTime()) d.setUTCDate(d.getUTCDate() - 7)
  return d
}

export function isDue(s: Schedule, lastStartedAt: string | null, now: Date): boolean {
  const last = lastStartedAt === null ? null : Date.parse(lastStartedAt)
  if (s.kind === 'hourly' || s.kind === 'every') return last === null || now.getTime() - last >= (s.kind === 'every' ? s.minutes : 60) * 60 * 1000
  const at = latestScheduledAt(s, now)!
  return last === null || last < at.getTime()
}

export interface JobRunnerDeps {
  db: Db
  clock: Clock
  domainClock: DomainClock
  ids: IdGen
  logger: Logger
  notifications: NotificationService
  jobs: readonly JobDef[]
}

export class JobRunner {
  private readonly running = new Set<string>()
  private ticking = false
  private stopped = false
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly d: JobRunnerDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private async lastStarted(job: string): Promise<string | null> {
    return ((await this.db.get('SELECT started_at AS s FROM job_run WHERE job = ? ORDER BY started_at DESC, id DESC LIMIT 1', [job])) as { s: string } | undefined)?.s ?? null
  }

  private ctx(): JobContext {
    return {
      lastOk: async (names) => {
        const r = (await this.db.get(`SELECT started_at, detail FROM job_run WHERE result = 'ok' AND job IN (${names.map(() => '?').join(',')}) ORDER BY started_at DESC, id DESC LIMIT 1`, [...names])) as
          | { started_at: string; detail: string | null }
          | undefined
        return r ? { startedAt: r.started_at, detail: r.detail ? (JSON.parse(r.detail) as Record<string, unknown>) : {} } : null
      },
    }
  }

  /** Bir işi hemen çalıştırır (zamanlama dışı). Aynı iş çalışıyorsa null. */
  async runJob(name: string): Promise<JobRunRecord | null> {
    const def = this.d.jobs.find((j) => j.name === name)
    if (!def) throw new Error(`unknown job: ${name}`)
    if (this.running.has(name)) return null
    this.running.add(name)
    try {
      return await runInContext({ kind: 'system', name }, () => this.execute(def))
    } finally {
      this.running.delete(name)
    }
  }

  private async execute(def: JobDef): Promise<JobRunRecord> {
    const { name } = def
    const id = this.d.ids.next('jr')
    const startedAt = this.d.domainClock.nowIso()
    await this.db.run('INSERT INTO job_run (id, job, started_at) VALUES (?, ?, ?)', [id, name, startedAt])
    let outcome: JobOutcome
    try {
      outcome = await def.run(this.ctx())
    } catch (e) {
      outcome = { ok: false, detail: { error: e instanceof Error ? e.message : String(e) } }
    }
    const finishedAt = this.d.domainClock.nowIso()
    await this.db.tx(async () => {
      await this.db.run('UPDATE job_run SET finished_at = ?, result = ?, detail = ? WHERE id = ?', [finishedAt, outcome.ok ? 'ok' : 'failed', JSON.stringify(outcome.detail), id])
      if (!outcome.ok) {
        await asAsync(this.d.notifications).notifyAsync({
          event: outcome.alarm ?? 'job_failed',
          title: outcome.alarmTitle ?? `İş başarısız: ${name}`,
          meta: 'sistem · iş çalıştırıcı',
          toPath: '/ayarlar/sistem',
          record: { type: 'job_run', id, visibility: 'internal' },
        })
      }
    })
    if (outcome.ok) this.d.logger.info({ job: name, jobRunId: id }, 'job ok')
    else this.d.logger.error({ job: name, jobRunId: id, detail: outcome.detail }, 'job failed')
    return { id, job: name, startedAt, finishedAt, result: outcome.ok ? 'ok' : 'failed', detail: outcome.detail }
  }

  /** Zamanı gelen işleri sırayla çalıştırır; çalıştırılanların adlarını döner. Önceki `tick` sürerken boş döner. */
  async tick(): Promise<string[]> {
    if (this.ticking) return []
    this.ticking = true
    try {
      const now = this.d.clock.now()
      const ran: string[] = []
      for (const j of this.d.jobs) {
        if (this.stopped) break
        if (this.running.has(j.name)) continue
        if (isDue(j.schedule, await this.lastStarted(j.name), now) && (await this.runJob(j.name))) ran.push(j.name)
      }
      return ran
    } finally {
      this.ticking = false
    }
  }

  start(intervalMs = 60_000): void {
    if (this.timer) return
    this.stopped = false
    this.timer = setInterval(() => {
      this.tick().catch((e: unknown) => this.d.logger.error({ err: e }, 'job tick failed'))
    }, intervalMs)
    this.timer.unref()
    this.tick().catch((e: unknown) => this.d.logger.error({ err: e }, 'job tick failed'))
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  /** Çalışan işlerin bitmesini bekler (kapanış). */
  async idle(timeoutMs = 30_000): Promise<void> {
    const end = Date.now() + timeoutMs
    while ((this.running.size > 0 || this.ticking) && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
  }
}
