import type { FastifyInstance } from 'fastify'
import { AppError } from '../http/problem.js'
import type { ApiDeps } from '../http/api.js'
import { visibleToStream, type LiveEvent } from './service.js'

// SSE (spec-0002 K-45; ADR-0006). Yalnız CEO oturumu (preHandler `streamEvents`: ajan 403). Akış yanıt hook'larını atlar
// (`hijack`); oturum iptali ya da süre dolması bir sonraki olayda/kalp atışında akışı kapatır.

export const MAX_STREAMS_PER_SESSION = 8
/** Gönderilmeyi bekleyen en çok canlı olay; aşımda akış kapanır. */
export const MAX_BUFFERED_EVENTS = 500
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

export function registerEventRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { events, sessions } = deps.services
  const open = new Map<string, number>()
  const closers = new Set<() => void>()
  // `preClose`: açık akış varken sunucu kapanışı bitmez.
  let closing = false
  app.addHook('preClose', async () => {
    closing = true
    for (const c of [...closers]) c()
  })

  app.get('/events', { config: { action: 'streamEvents', recordType: 'events' } }, async (request, reply) => {
    const sess = request.session
    if (!sess) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
    const count = open.get(sess.idHash) ?? 0
    if (count >= MAX_STREAMS_PER_SESSION) throw new AppError(429, 'rate_limited', 'Too many streams', 'Too many open event streams for this session.', {}, { 'retry-after': '5' })
    open.set(sess.idHash, count + 1)

    const q = request.query as Record<string, unknown>
    const header = request.headers['last-event-id']
    const lastRaw = typeof header === 'string' && header !== '' ? header : typeof q.lastEventId === 'string' ? q.lastEventId : undefined
    const lastId = lastRaw !== undefined && ULID_RE.test(lastRaw) ? lastRaw : undefined

    reply.hijack()
    const raw = reply.raw
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-request-id': request.id,
    })
    raw.write('retry: 3000\n\n')

    let closed = false
    let unsub: (() => void) | null = null
    let timer: NodeJS.Timeout | null = null
    const close = (): void => {
      if (closed) return
      closed = true
      unsub?.()
      if (timer) clearInterval(timer)
      closers.delete(close)
      const n = (open.get(sess.idHash) ?? 1) - 1
      if (n <= 0) open.delete(sess.idHash)
      else open.set(sess.idHash, n)
      if (!raw.writableEnded) raw.end()
    }
    closers.add(close)
    raw.on('close', close)
    if (closing) return close()
    const fail = (err: unknown): void => {
      request.log.warn({ err }, 'event stream failed')
      close()
    }

    const send = async (e: LiveEvent): Promise<void> => {
      const st = await sessions.streamState(sess.idHash)
      if (closed) return
      if (!st.valid) return close()
      if (!visibleToStream(e, st.customerView)) return
      raw.write(`id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e.payload)}\n\n`)
    }

    // Canlı olaylar tek kuyruktan sırayla gider; yeniden oynatma sürerken yalnız birikir.
    const queue: LiveEvent[] = []
    /** Yeniden oynatılan kimlikler: aynı olay kuyrukta da varsa bir kez gider. */
    const replayed = new Set<string>()
    let sending = true
    const drain = async (): Promise<void> => {
      sending = true
      for (let e = queue.shift(); e && !closed; e = queue.shift()) if (!replayed.has(e.id)) await send(e)
      sending = false
    }
    try {
      // Okumadan ÖNCE abone olunur: arada COMMIT olan olay kuyruğa düşer.
      unsub = events.subscribe((e) => {
        if (closed) return
        if (queue.push(e) > MAX_BUFFERED_EVENTS) return close()
        if (!sending) drain().catch(fail)
      })
      raw.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`)
      if (lastRaw !== undefined) {
        const r = lastId ? await events.since(lastId) : { events: [], reset: true }
        if (r.reset) raw.write('event: reset\ndata: {}\n\n')
        for (const e of r.events) {
          if (closed) return
          replayed.add(e.id)
          await send(e)
        }
      }
      await drain()
      if (closed) return
      timer = setInterval(() => {
        sessions.streamState(sess.idHash).then((st) => {
          if (!st.valid) close()
          else if (!closed) raw.write(': hb\n\n')
        }, fail)
      }, events.heartbeatMs)
      timer.unref()
    } catch (err) {
      fail(err)
    }
  })
}
