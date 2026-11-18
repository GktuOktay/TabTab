import type { FastifyInstance } from 'fastify'
import { AppError } from '../http/problem.js'
import type { ApiDeps } from '../http/api.js'
import { visibleToStream, type LiveEvent } from './service.js'

// SSE (spec-0002 K-45; ADR-0006). Yalnız CEO oturumu (preHandler `streamEvents`: ajan 403). Akış yanıt hook'larını atlar
// (`hijack`); oturum iptali ya da süre dolması bir sonraki olayda/kalp atışında akışı kapatır.

export const MAX_STREAMS_PER_SESSION = 8
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

export function registerEventRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { events, sessions } = deps.services
  const open = new Map<string, number>()
  const closers = new Set<() => void>()
  app.addHook('onClose', async () => {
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

    const state = (): { valid: boolean; customerView: boolean } => sessions.streamState(sess.idHash)
    const send = (e: LiveEvent): void => {
      const st = state()
      if (!st.valid) return close()
      if (!visibleToStream(e, st.customerView)) return
      raw.write(`id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e.payload)}\n\n`)
    }

    raw.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`)
    if (lastRaw !== undefined) {
      const r = lastId ? events.since(lastId) : { events: [], reset: true }
      if (r.reset) raw.write('event: reset\ndata: {}\n\n')
      else for (const e of r.events) send(e)
    }
    unsub = events.subscribe(send)
    timer = setInterval(() => {
      if (!state().valid) return close()
      raw.write(': hb\n\n')
    }, events.heartbeatMs)
    timer.unref()
  })
}
