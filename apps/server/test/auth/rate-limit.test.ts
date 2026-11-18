import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { AppError } from '../../src/http/problem.js'
import { registerRateLimit, rateLimiters, slidingWindowStore } from '../../src/http/rate-limit.js'
import { fakeClock } from '../helpers.js'

describe('kayan pencere deposu (§8.3)', () => {
  it('sabit pencere sınır patlaması yok: pencere kayar', () => {
    const clock = fakeClock('2026-11-18T10:00:00.000Z')
    const Store = slidingWindowStore(clock)
    const s = new Store()
    const hit = (): { current: number; ttl: number } => {
      let out!: { current: number; ttl: number }
      s.incr('k', (_e, r) => (out = r), 60_000, 3)
      return out
    }
    expect(hit().current).toBe(1)
    clock.set('2026-11-18T10:00:30.000Z')
    expect(hit().current).toBe(2)
    expect(hit().current).toBe(3)
    const over = hit()
    expect(over.current).toBe(4) // aşıldı
    expect(over.ttl).toBe(30_000) // en eski istek 30 sn sonra düşer
    clock.set('2026-11-18T10:01:00.000Z') // ilk istek düştü, diğer ikisi (10:00:30) duruyor
    expect(hit().current).toBe(3)
    expect(hit().current).toBe(4)
  })

  it('reddedilen istekler pencereye yazılmaz (kendini sonsuza dek kilitlemez)', () => {
    const clock = fakeClock()
    const s = new (slidingWindowStore(clock))()
    const r: number[] = []
    for (let i = 0; i < 50; i++) s.incr('k', (_e, x) => r.push(x.current), 60_000, 2)
    clock.set('2026-11-18T10:01:01.000Z')
    s.incr('k', (_e, x) => r.push(x.current), 60_000, 2)
    expect(r.at(-1)).toBe(1)
  })

  it('anahtarlar bağımsız kovalardır', () => {
    const s = new (slidingWindowStore(fakeClock()))()
    const out: Record<string, number> = {}
    for (const k of ['a', 'b', 'a']) s.incr(k, (_e, r) => (out[k] = r.current), 60_000, 5)
    expect(out).toEqual({ a: 2, b: 1 })
  })
})

describe('@fastify/rate-limit entegrasyonu', () => {
  let app: FastifyInstance
  afterEach(() => app.close())

  it('aşımda 429 rate_limited + Retry-After; farklı anahtar etkilenmez', async () => {
    const clock = fakeClock()
    app = Fastify()
    app.setErrorHandler((e, _q, reply) => {
      const err = e as AppError
      for (const [k, v] of Object.entries(err.headers)) reply.header(k, v)
      return reply.code(err.status).send({ code: err.code })
    })
    registerRateLimit(app, clock)
    const l = rateLimiters(app)
    await app.register(async (api) => {
      const lim = l.make({ name: 't', max: 2, windowMs: 60_000 })
      api.get('/x/:k', async (req) => {
        await lim(req, (req.params as { k: string }).k)
        return 'ok'
      })
    })
    const get = (k: string) => app.inject(`/x/${k}`)
    expect((await get('a')).statusCode).toBe(200)
    expect((await get('a')).statusCode).toBe(200)
    const r = await get('a')
    expect(r.statusCode).toBe(429)
    expect(r.json()).toEqual({ code: 'rate_limited' })
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0)
    expect((await get('b')).statusCode).toBe(200)
    clock.set('2026-11-18T10:01:01.000Z')
    expect((await get('a')).statusCode).toBe(200)
  })
})
