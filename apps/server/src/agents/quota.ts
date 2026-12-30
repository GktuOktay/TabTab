import type { Clock as DomainClock } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { AuditService } from '../audit/service.js'
import { runInContext, type AsyncDb } from '../db/async.js'
import { AppError } from '../http/problem.js'
import type { NotificationService } from '../notifications/service.js'

// Ajan başına günlük (UTC) sayaçlar (spec-0041). İstek sayımı bellektedir; tabloya fark olarak yazılır. Sunucu tek süreçtir:
// karşılaştırma ile artırma arasında `await` olmadığı için eşzamanlı çağrılar sınırı aşamaz. Yazma sayımı ise yazmanın
// kendi işlemindedir (`Authority.charge`): tek yazıcı olduğu için iki çağrı aynı değeri göremez. Eşik bildirimi ve "doldu"
// denetim olayı sayacı yazan işlemdedir; eşik geçişi o işlemdeki eski ve yeni kalıcı değerden bulunur.

const FLUSH_EVERY_MS = 60_000
const DAY_MS = 86_400_000
const UPSERT = 'INSERT INTO agent_usage_day (agent_id, day, requests) VALUES (?, ?, ?) ON CONFLICT (agent_id, day) DO UPDATE SET requests = agent_usage_day.requests + excluded.requests'

const ADD_WRITE = 'INSERT INTO agent_usage_day (agent_id, day, writes) VALUES (?, ?, 1) ON CONFLICT (agent_id, day) DO UPDATE SET writes = agent_usage_day.writes + 1'
const WRITE_STATE = 'SELECT a.daily_write_limit AS l, COALESCE(u.writes, 0) AS w FROM agent a LEFT JOIN agent_usage_day u ON u.agent_id = a.id AND u.day = ? WHERE a.id = ?'

const REQUEST_STATE = 'SELECT a.daily_request_limit AS l, u.requests AS n FROM agent a JOIN agent_usage_day u ON u.agent_id = a.id AND u.day = ? WHERE a.id = ?'
const USAGE = 'SELECT day, requests, writes FROM agent_usage_day WHERE agent_id = ? AND day >= ? AND day <= ? ORDER BY day'

const KIND_NAME = { request: 'istek', write: 'yazma' } as const
type Kind = keyof typeof KIND_NAME

export interface UsageDay {
  day: string
  requests: number
  writes: number
}

/** Yüzde 80 (yukarı yuvarlanır) ve yüzde 100. */
const thresholds = (limit: number): [number, number] => [Math.ceil((limit * 4) / 5), limit]

/** Kota reddi: sonraki UTC gece yarısına kalan saniyeyle (en az 1). */
function refusal(kind: Kind, nowMs: number): AppError {
  const retry = Math.max(1, Math.ceil((DAY_MS - (nowMs % DAY_MS)) / 1000))
  return new AppError(429, 'rate_limited', 'Too many requests', `Daily ${kind} quota is used up; retry after UTC midnight.`, { subcode: `daily_${kind}_quota` }, { 'retry-after': String(retry) })
}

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

/** Eşiklerden biri henüz yazılmamış farkın içinde mi. */
const crossed = (c: Counter, limit: number | null): boolean => limit !== null && thresholds(limit).some((t) => c.saved < t && t <= c.used)

export class QuotaService {
  private readonly tallies = new Map<string, Tally>()

  constructor(private readonly d: { db: AsyncDb; clock: DomainClock; logger: Logger; audit: AuditService; notifications: NotificationService; timezone: string }) {}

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
    if (refused) throw refusal('request', now)
  }

  /** Açık yazma işleminde koşar: yazmayı sayar; sınır aşılıyorsa fırlatır, işlemle birlikte sayım da geri alınır. */
  async charge(agentId: string): Promise<void> {
    const now = this.d.clock.nowIso()
    const day = now.slice(0, 10)
    await this.d.db.run(ADD_WRITE, [agentId, day])
    const { l, w } = await this.writeState(agentId, day)
    if (l !== null && w > l) throw refusal('write', Date.parse(now))
    await this.announce('write', agentId, w - 1, w, l)
  }

  /** Ön denetim: kota doluysa yazma işaretli çağrı işe başlamadan reddedilir. Kesin karar `charge`'ındır. */
  async assertWriteLeft(agentId: string): Promise<void> {
    const now = this.d.clock.nowIso()
    const { l, w } = await this.writeState(agentId, now.slice(0, 10))
    if (l !== null && w >= l) throw refusal('write', Date.parse(now))
  }

  private async writeState(agentId: string, day: string): Promise<{ l: number | null; w: number }> {
    return (await this.d.db.get(WRITE_STATE, [day, agentId])) as { l: number | null; w: number }
  }

  /** Son 7 UTC günü; bugünün istek sayısı bellekteki henüz yazılmamış farkı da içerir. */
  async usage(agentId: string): Promise<UsageDay[]> {
    const now = Date.parse(this.d.clock.nowIso())
    const today = new Date(now).toISOString().slice(0, 10)
    const rows = (await this.d.db.all(USAGE, [agentId, new Date(now - 6 * DAY_MS).toISOString().slice(0, 10), today])) as UsageDay[]
    const used = this.tallies.get(agentId)?.days.get(today)?.used ?? 0
    const last = rows.at(-1)
    // `used` yazılmış kısmı da sayar: büyük olanı almak süren yazımda çift saymaz.
    if (last?.day === today) return [...rows.slice(0, -1), { ...last, requests: Math.max(last.requests, used) }]
    return used > 0 ? [...rows, { day: today, requests: used, writes: 0 }] : rows
  }

  /** Açık işlemde: `before` → `after` geçişinde aşılan eşiklerin bildirimi; dolunca bir denetim olayı. */
  private async announce(kind: Kind, agentId: string, before: number, after: number, limit: number | null): Promise<void> {
    if (limit === null) return
    const [near, full] = thresholds(limit)
    const passed = (t: number): boolean => before < t && t <= after
    const name = `${agentId} günlük ${KIND_NAME[kind]} kotası`
    const notify = async (title: string): Promise<void> => {
      await this.d.notifications.notifyAsync({ event: 'agent_quota', title, toPath: '/ayarlar/ajanlar' })
    }
    // İki eşik aynı sayıysa yalnız "doldu" gider.
    if (near < full && passed(near)) await notify(`${name}nın yüzde 80'ine ulaştı`)
    if (!passed(full)) return
    const midnight = (Math.floor(Date.parse(this.d.clock.nowIso()) / DAY_MS) + 1) * DAY_MS
    const at = new Intl.DateTimeFormat('tr-TR', { timeZone: this.d.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(midnight)
    // shortcut: ek "'te" varsayılan dilimin 03:00'üne göredir; başka dilim desteklenecekse ek saate göre seçilir.
    await notify(`${name} doldu; ${at}'te yenilenir`)
    await this.d.audit.appendAsync({ principal: { kind: 'system', job: 'quota' }, action: 'agentQuotaFull', recordType: 'agent', recordId: agentId, summary: `Günlük ${KIND_NAME[kind]} kotası doldu: ${agentId}`, payload: { kind, limit } })
  }

  /** Düzgün kapanış: süren yazım beklenir, kalan fark yazılır. */
  async close(): Promise<void> {
    for (const agentId of this.tallies.keys()) await this.settle(agentId)
  }

  /** Ajanın bekleyen istek farkını yazar. Sınır değişikliği bunu önce çağırır: fark eski sınırla değerlendirilir. */
  async settle(agentId: string): Promise<void> {
    const a = this.tallies.get(agentId)
    if (!a) return
    await a.flushing
    await this.flush(agentId, a)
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
          for (const b of batch) {
            await this.d.db.run(UPSERT, [agentId, b.day, b.delta])
            const { l, n } = (await this.d.db.get(REQUEST_STATE, [b.day, agentId])) as { l: number | null; n: number }
            await this.announce('request', agentId, n - b.delta, n, l)
          }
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
