import type { FastifyInstance, FastifyRequest } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import type { Clock } from '../clock.js'
import { AppError } from './problem.js'

// Kayan pencere hız sınırı (spec-0001 §8.3). `@fastify/rate-limit` yalnız çerçeve olarak kullanılır (anahtar üretimi,
// `createRateLimit`); sayım, sunucu `Clock`'unu kullanan kayan pencere deposunda yapılır (sabit pencere sınır
// patlaması yok, testlerde sahte saatle sınanabilir). Reddedilen istekler pencereye yazılmaz: sınır dolunca
// sürekli deneyen kendini sonsuza dek kilitlemez, en eski istek düşünce yer açılır.

const MAX_KEYS = 20_000

interface StoreResult {
  current: number
  ttl: number
}

export function slidingWindowStore(clock: Clock) {
  return class SlidingWindowStore {
    readonly hits = new Map<string, number[]>()

    incr(key: string, cb: (err: Error | null, res: StoreResult) => void, timeWindow: number, max: number): void {
      const now = clock.now().getTime()
      const list = (this.hits.get(key) ?? []).filter((t) => now - t < timeWindow)
      let current: number
      let ttl: number
      if (list.length >= max) {
        current = max + 1
        ttl = Math.max(1, list[0]! + timeWindow - now)
      } else {
        list.push(now)
        current = list.length
        ttl = list[0]! + timeWindow - now
      }
      // LRU: yeniden eklemek anahtarı en yeni konuma taşır.
      this.hits.delete(key)
      this.hits.set(key, list)
      if (this.hits.size > MAX_KEYS) this.hits.delete(this.hits.keys().next().value!)
      cb(null, { current, ttl })
    }

    read(key: string, cb: (err: Error | null, res: StoreResult) => void, timeWindow: number): void {
      const now = clock.now().getTime()
      const list = (this.hits.get(key) ?? []).filter((t) => now - t < timeWindow)
      cb(null, { current: list.length, ttl: list.length ? list[0]! + timeWindow - now : 0 })
    }

    child(): SlidingWindowStore {
      return new SlidingWindowStore()
    }
  }
}

export interface LimitSpec {
  name: string
  max: number
  /** ms */
  windowMs: number
}

export interface RateLimiters {
  /** Verilen kural için sayaç artırır; sınır aşılırsa `429 rate_limited` + `Retry-After` fırlatır. */
  make(spec: LimitSpec): (request: FastifyRequest, key: string) => Promise<void>
}

/** Kök örneğe eklentiyi kurar. `createRateLimit` kayıttan sonra hazırdır; `make` çağrıları eklenti yüklenirken yapılır. */
export function registerRateLimit(app: FastifyInstance, clock: Clock): void {
  void app.register(rateLimit, { global: false, store: slidingWindowStore(clock) as never })
}

export function rateLimiters(app: FastifyInstance): RateLimiters {
  return {
    make(spec) {
      // Anahtar çağıranın verdiği değerdir (IP, token, credential kovası); eklenti yalnız sayaç ve Retry-After hesabı yapar.
      const keys = new WeakMap<object, string>()
      const run = app.createRateLimit({ max: spec.max, timeWindow: spec.windowMs, keyGenerator: (req: FastifyRequest) => keys.get(req) ?? req.ip })
      return async (request, key) => {
        keys.set(request, key)
        const res = await run(request)
        if (!res.isAllowed && 'isExceeded' in res && res.isExceeded) {
          const retry = Math.max(1, res.ttlInSeconds)
          request.log.warn({ limit: spec.name, retryAfter: retry }, 'rate limited')
          throw new AppError(429, 'rate_limited', 'Too many requests', 'Rate limit exceeded; retry later.', {}, { 'retry-after': String(retry) })
        }
      }
    },
  }
}
