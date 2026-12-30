import type { Clock as DomainClock } from '@tabtab/domain'
import type { Logger } from 'pino'
import { runInContext, type AsyncDb } from '../db/async.js'
import { AppError } from '../http/problem.js'

// Ajan başına günlük (UTC) istek sayacı (spec-0041). Sayım bellektedir; tabloya fark olarak yazılır. Sunucu tek süreçtir:
// karşılaştırma ile artırma arasında `await` olmadığı için eşzamanlı çağrılar sınırı aşamaz.

const FLUSH_EVERY_MS = 60_000
const DAY_MS = 86_400_000
const UPSERT = 'INSERT INTO agent_usage_day (agent_id, day, requests) VALUES (?, ?, ?) ON CONFLICT (agent_id, day) DO UPDATE SET requests = agent_usage_day.requests + excluded.requests'

/** `used`: bellekteki sayı; `saved`: COMMIT olmuş kısmı. */
interface Counter {
  used: number
  saved: number
}

interface Tally {
  days: Map<string, Counter>
  loading: Map<string, Promise<void>>
  /** Son sayımın günü ve o an okunan sınır. */
  day: string
  limit: number | null
  flushedAt: number
  flushing: Promise<void> | null
  /** Son yazım hata verdi: yeniden deneme yalnız süreye bağlıdır. */
  failed: boolean
}

/** Yüzde 80 (yukarı yuvarlanır) ya da yüzde 100 eşiği henüz yazılmamış farkın içinde mi. */
const crossed = (c: Counter, limit: number | null): boolean => limit !== null && [Math.ceil((limit * 4) / 5), limit].some((t) => c.saved < t && t <= c.used)

export class QuotaService {
  private readonly tallies = new Map<string, Tally>()

  constructor(private readonly d: { db: AsyncDb; clock: DomainClock; logger: Logger }) {}

  /** `n` isteği sayar; kota yetmiyorsa hiçbirini saymadan 429 fırlatır. Sınır ya da sayaç okunamazsa hata çağırana gider. */
  async count(agentId: string, n: number): Promise<void> {
    const row = (await this.d.db.get('SELECT daily_request_limit AS l FROM agent WHERE id = ?', [agentId])) as { l: number | null } | undefined
    const limit = row?.l ?? null
    const day = this.d.clock.nowIso().slice(0, 10)
    let a = this.tallies.get(agentId)
    if (!a) this.tallies.set(agentId, (a = { days: new Map(), loading: new Map(), day: '', limit: null, flushedAt: 0, flushing: null, failed: false }))
    let c: Counter | undefined
    while (!(c = a.days.get(day))) await this.load(agentId, a, day)

    // Buradan artırmaya kadar bekleme yok.
    const rolled = a.day !== day
    a.day = day
    a.limit = limit
    const refused = limit !== null && c.used + n > limit
    if (!refused) c.used += n
    const now = Date.parse(this.d.clock.nowIso())
    const since = now - a.flushedAt
    // Saat geri gittiyse de yazılır.
    // eslint-disable-next-line tabtab/promise-handled -- tetikleyen çağrı yazımı beklemez; söz reddedilmez, kapanış bekler
    if (since >= FLUSH_EVERY_MS || since < 0 || (!a.failed && (rolled || crossed(c, limit)))) void this.flush(agentId, a)
    if (refused) {
      const retry = Math.max(1, Math.ceil((DAY_MS - (now % DAY_MS)) / 1000))
      throw new AppError(429, 'rate_limited', 'Too many requests', 'Daily request quota is used up; retry after UTC midnight.', { subcode: 'daily_request_quota' }, { 'retry-after': String(retry) })
    }
  }

  /** Düzgün kapanış: süren yazım beklenir, kalan fark yazılır. */
  async close(): Promise<void> {
    for (const [agentId, a] of this.tallies) {
      await a.flushing
      await this.flush(agentId, a)
    }
  }

  private load(agentId: string, a: Tally, day: string): Promise<void> {
    // eslint-disable-next-line tabtab/promise-handled -- uçuştaki okuma paylaşılır; çağıran bekler
    let p = a.loading.get(day)
    if (!p) {
      // eslint-disable-next-line tabtab/promise-handled -- uçuştaki okuma haritada tutulur; çağıran bekler
      p = this.d.db
        .get('SELECT requests FROM agent_usage_day WHERE agent_id = ? AND day = ?', [agentId, day])
        .then((row) => {
          const stored = (row as { requests: number } | undefined)?.requests ?? 0
          a.days.set(day, { used: stored, saved: stored })
        })
        // Başarısız okuma da düşer: sonraki çağrı yeniden dener.
        .finally(() => a.loading.delete(day))
      a.loading.set(day, p)
    }
    return p
  }

  /** Ajanın bekleyen bütün günlerini yazar; ajan başına aynı anda bir yazım. Söz reddedilmez. */
  private flush(agentId: string, a: Tally): Promise<void> {
    if (a.flushing) return a.flushing
    const batch = [...a.days].flatMap(([day, c]) => (c.used > c.saved ? [{ day, c, delta: c.used - c.saved }] : []))
    if (batch.length === 0) return Promise.resolve()
    a.flushedAt = Date.parse(this.d.clock.nowIso())
    // eslint-disable-next-line tabtab/promise-handled -- süren yazım saklanır ve aynen döner; hata alttaki then ile işlenir
    a.flushing = runInContext({ kind: 'system', name: 'quota' }, () =>
      this.d.db.tx(
        async () => {
          for (const b of batch) await this.d.db.run(UPSERT, [agentId, b.day, b.delta])
        },
        { aux: true, cls: 'istek' },
      ),
    ).then(
      () => {
        a.flushing = null
        a.failed = false
        for (const b of batch) b.c.saved += b.delta
        for (const [day, c] of a.days) if (day !== a.day && c.used === c.saved) a.days.delete(day)
        // Yazım sürerken gün dönmüş ya da eşik geçilmiş olabilir.
        const current = a.days.get(a.day)
        if ([...a.days].some(([day, c]) => day !== a.day && c.used > c.saved) || (current && crossed(current, a.limit))) return this.flush(agentId, a)
      },
      (err: unknown) => {
        a.flushing = null
        a.failed = true
        this.d.logger.warn({ err, agentId }, 'usage counter write failed')
      },
    )
    return a.flushing
  }
}
