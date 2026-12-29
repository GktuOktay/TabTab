import { Agent, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_BUFFERED_EVENTS } from '../../src/events/routes.js'
import { anchorsSpooled, holdLock, queued, until } from '../db/testdb.js'
import { body, workEnv, type WorkEnv } from '../work/env.js'

// KA-39, KA-40, KA-41: gerçek dinleyen sunucuda SSE akışı.
let w: WorkEnv
let base = ''
const aborts: AbortController[] = []
afterEach(async () => {
  for (const a of aborts.splice(0)) a.abort()
  await w?.close()
})

interface Frame {
  id?: string
  event?: string
  data?: string
  comment?: string
}

class Sse {
  frames: Frame[] = []
  private buf = ''
  status = 0
  closed = false
  private done: Promise<void>
  constructor(res: Response) {
    this.status = res.status
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    this.done = (async () => {
      if (!res.body) return
      const dec = new TextDecoder()
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          this.buf += dec.decode(chunk, { stream: true })
          let i: number
          while ((i = this.buf.indexOf('\n\n')) >= 0) {
            const raw = this.buf.slice(0, i)
            this.buf = this.buf.slice(i + 2)
            const f: Frame = {}
            for (const line of raw.split('\n')) {
              if (line.startsWith(':')) f.comment = line.slice(1).trim()
              else if (line.startsWith('id: ')) f.id = line.slice(4)
              else if (line.startsWith('event: ')) f.event = line.slice(7)
              else if (line.startsWith('data: ')) f.data = line.slice(6)
            }
            this.frames.push(f)
          }
        }
      } catch {
        /* abort */
      }
      this.closed = true
    })()
  }
  async until(pred: (frames: Frame[]) => boolean, ms = 3000): Promise<void> {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (pred(this.frames)) return
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error(`zaman aşımı; çerçeveler: ${JSON.stringify(this.frames)}`)
  }
  get events(): Frame[] {
    return this.frames.filter((f) => f.event && f.event !== 'ready')
  }
  async end(): Promise<void> {
    await this.done
  }
}

async function open(headers: Record<string, string>, path = '/api/v1/events'): Promise<Sse> {
  const ac = new AbortController()
  aborts.push(ac)
  const res = await fetch(`${base}${path}`, { headers, signal: ac.signal })
  return new Sse(res)
}

async function setup() {
  w = await workEnv()
  await w.env.app.listen({ port: 0, host: '127.0.0.1' })
  base = `http://127.0.0.1:${(w.env.app.server.address() as AddressInfo).port}`
  const cookie = { cookie: `__Host-tt_sid=${w.session.cookie}` }
  const p = await w.project('SR')
  return { cookie, p }
}

describe('KA-39: SSE kimlik ve olaylar', () => {
  it('CEO bağlanınca ready gelir; kimliksiz 401; ajan token\'ı 403 agent_not_allowed', async () => {
    const { cookie } = await setup()
    const s = await open(cookie)
    expect(s.status).toBe(200)
    await s.until((f) => f.some((x) => x.event === 'ready'))
    expect((await fetch(`${base}/api/v1/events`)).status).toBe(401)
    const a = await w.agent('alpha', ['read', 'write:comments'])
    const r = await fetch(`${base}/api/v1/events`, { headers: { authorization: `Bearer ${a.token}` } })
    expect(r.status).toBe(403)
    expect(((await r.json()) as { code: string }).code).toBe('agent_not_allowed')
  })

  it('ajan soru açınca CEO akışına counter, notification ve record.changed gelir; heartbeat yorum satırı', async () => {
    const { cookie, p } = await setup()
    w.env.services.events.heartbeatMs = 40
    const s = await open(cookie)
    await s.until((f) => f.some((x) => x.event === 'ready'))
    const a = await w.agent('asker', ['read', 'write:questions'])
    const r = await a.req('POST', '/questions', { body: { projectId: p.id, title: 'Hangi?' }, headers: { 'idempotency-key': 'abcdefgh-q1' } })
    expect(r.statusCode, r.body).toBe(201)
    const qid = body<{ id: string }>(r).id
    await s.until((f) => ['counter', 'notification', 'record.changed'].every((t) => f.some((x) => x.event === t)))
    const rc = s.events.find((f) => f.event === 'record.changed' && f.data!.includes(qid))
    expect(rc?.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    await s.until((f) => f.some((x) => x.comment === 'hb'))
  })

  it('oturum iptal edilince akış kapanır', async () => {
    const { cookie } = await setup()
    w.env.services.events.heartbeatMs = 30
    const s = await open(cookie)
    await s.until((f) => f.some((x) => x.event === 'ready'))
    w.env.db.prepare('UPDATE session SET revoked_at = ?').run(new Date().toISOString())
    await s.end()
    expect(s.closed).toBe(true)
    expect(w.env.services.events.subscriberCount).toBe(0)
  })
})

describe('KA-40: Last-Event-ID yeniden oynatma', () => {
  it('kaçırılanlar sırayla ve çiftsiz gelir; bilinmeyen/biçimsiz id reset', async () => {
    const { cookie, p } = await setup()
    const first = await open(cookie)
    await first.until((f) => f.some((x) => x.event === 'ready'))
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'bir' } })
    await first.until((f) => f.some((x) => x.event === 'counter'))
    const seen = first.events.filter((f) => f.id).map((f) => f.id!)
    const lastSeen = seen.at(-1)!
    aborts[0]!.abort() // bağlantı koptu
    await first.end()
    // kopukken olaylar olur
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'iki' } })
    const all = (w.env.db.prepare('SELECT id FROM event_log ORDER BY rowid').all() as Array<{ id: string }>).map((r) => r.id)
    const missed = all.slice(all.indexOf(lastSeen) + 1)
    expect(missed.length).toBeGreaterThan(0)

    const re = await open({ ...cookie, 'last-event-id': lastSeen })
    await re.until((f) => f.filter((x) => x.id).length >= missed.length)
    expect(re.events.filter((f) => f.id).map((f) => f.id)).toEqual(missed)
    expect(re.events.some((f) => f.event === 'reset')).toBe(false)
    // yeniden oynatma bittikten sonra canlı olaylar çiftsiz
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'üç' } })
    await re.until((f) => f.filter((x) => x.id).length > missed.length)
    const ids = re.events.filter((f) => f.id).map((f) => f.id!)
    expect(new Set(ids).size).toBe(ids.length)

    const unknown = await open({ ...cookie, 'last-event-id': '01ARZ3NDEKTSV4RRFFQ69G5FAV' })
    await unknown.until((f) => f.some((x) => x.event === 'reset'))
    const junk = await open({ ...cookie }, '/api/v1/events?lastEventId=zzz')
    await junk.until((f) => f.some((x) => x.event === 'reset'))
  })

  it('müşteri görünümü oturumu iç olayları (record.changed, message, iç notification) almaz; counter alır', async () => {
    const { cookie, p } = await setup()
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const s = await open(cookie)
    await s.until((f) => f.some((x) => x.event === 'ready'))
    // CEO müşteri görünümündeyken yazamaz; ayrı bir CEO-dışı yazma yolu: sistem olayları doğrudan kaydedilir.
    const ev = w.env.services.events
    await asSystem(() => ev.recordAsync({ type: 'record.changed', payload: { type: 'issue', id: 'x' } }))
    await asSystem(() => ev.recordAsync({ type: 'message', projectId: p.id, payload: { channelId: 'c', projectId: p.id, seq: 1, author: 'a' } }))
    await asSystem(() => ev.recordAsync({ type: 'notification', payload: { id: 'n', kind: 'bildirim', urgent: false, projectId: p.id } }))
    await asSystem(() => ev.recordAsync({ type: 'counter', visibility: 'customer' }))
    await s.until((f) => f.some((x) => x.event === 'counter'))
    expect(s.events.map((f) => f.event)).toEqual(['counter'])
    // görünümü kapatınca (aynı oturum, açık akış) iç olaylar akmaya başlar
    await w.ceo('PUT', '/me/customer-view', { body: { on: false } })
    await asSystem(() => ev.recordAsync({ type: 'record.changed', payload: { type: 'issue', id: 'y' } }))
    await s.until((f) => f.some((x) => x.event === 'record.changed'))
  })
})

describe('KA-41: eşzamanlı akış sınırı', () => {
  it('9. akış 429; kapanınca yer açılır ve dağıtıcıdan düşer', async () => {
    const { cookie } = await setup()
    const streams: Sse[] = []
    for (let i = 0; i < 8; i++) streams.push(await open(cookie))
    for (const s of streams) await s.until((f) => f.some((x) => x.event === 'ready'))
    expect(w.env.services.events.subscriberCount).toBe(8)
    const ninth = await fetch(`${base}/api/v1/events`, { headers: cookie })
    expect(ninth.status).toBe(429)
    await ninth.body?.cancel()
    aborts[0]!.abort()
    await streams[0]!.end()
    const end = Date.now() + 2000
    while (w.env.services.events.subscriberCount !== 7 && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
    expect(w.env.services.events.subscriberCount).toBe(7)
    const again = await open(cookie)
    expect(again.status).toBe(200)
    for (const a of aborts.splice(0)) a.abort()
    await Promise.all(streams.map((s) => s.end()))
    const t = Date.now() + 2000
    while (w.env.services.events.subscriberCount !== 0 && Date.now() < t) await new Promise((r) => setTimeout(r, 10))
    expect(w.env.services.events.subscriberCount).toBe(0)
  })
})

describe('AC-10: yeniden oynatma ve canlı akış arası', () => {
  const record = () => asSystem(() => w.env.services.events.recordAsync({ type: 'counter' }))
  const ids = (s: Sse): string[] => s.events.filter((f) => f.id).map((f) => f.id!)
  const revoke = () => w.env.db.prepare('UPDATE session SET revoked_at = ?').run(new Date().toISOString())

  /** Akış yeniden oynatma okumasının çevresinde `around` koşturulur. */
  async function replay(around: (read: () => ReturnType<typeof w.env.services.events.since>) => ReturnType<typeof w.env.services.events.since>) {
    const { cookie } = await setup()
    const ev = w.env.services.events
    const last = await record()
    const since = ev.since.bind(ev)
    ev.since = (id) => around(() => since(id))
    return open({ ...cookie, 'last-event-id': last.id })
  }

  it('abonelik ile ilk okuma arasındaki ve okumadan sonraki olay bir kez gelir', async () => {
    const made: string[] = []
    const s = await replay(async (read) => {
      made.push((await record()).id)
      const r = await read()
      made.push((await record()).id)
      return r
    })
    await s.until(() => ids(s).length >= 2)
    made.push((await record()).id)
    await s.until(() => ids(s).includes(made.at(-1)!))
    expect(ids(s)).toEqual(made)
  })

  it('iptal edilen oturumun akışı sonraki olaydan önce kapanır', async () => {
    const { cookie } = await setup()
    const s = await open(cookie)
    await s.until((f) => f.some((x) => x.event === 'ready'))
    revoke()
    await record()
    await s.end()
    expect(ids(s)).toEqual([])
    expect(w.env.services.events.subscriberCount).toBe(0)
  })

  it('oturum okuma sırasında iptal edilirse yeniden oynatılan olay da gitmez', async () => {
    const s = await replay(async (read) => {
      await record()
      const r = await read()
      revoke()
      return r
    })
    await s.end()
    expect(ids(s)).toEqual([])
  })

  it('bekleyen olay 500 sınırını aşınca akış kapanır', async () => {
    const s = await replay(async (read) => {
      const r = await read()
      for (let i = 0; i <= MAX_BUFFERED_EVENTS; i++) await record()
      return r
    })
    await s.end()
    expect(ids(s)).toEqual([])
    expect(w.env.services.events.subscriberCount).toBe(0)
  })

  it('yanıt devralındıktan sonraki hata akışı kapatır', async () => {
    const s = await replay(() => Promise.reject(new Error('okunamadı')))
    await s.end()
    expect(s.closed).toBe(true)
    expect(w.env.services.events.subscriberCount).toBe(0)
  })
})

describe('kapanış', () => {
  it('açık akış ve süren yazma varken 5 sn içinde biter; yazma 201 alır', async () => {
    const { cookie, p } = await setup()
    const s = await open(cookie)
    await s.until((f) => f.some((x) => x.event === 'ready'))
    const agent = new Agent({ keepAlive: true })
    await anchorsSpooled(w.env.db)
    const lock = holdLock(w.env.path)
    const data = JSON.stringify({ projectId: p.id, title: 'kapanışta yazma' })
    const write = new Promise<number>((resolve, reject) => {
      const headers = { ...cookie, 'x-csrf-token': w.session.csrf, origin: w.env.config.origin, host: new URL(w.env.config.origin).host, 'content-type': 'application/json' }
      request(`${base}/api/v1/issues`, { method: 'POST', agent, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)) }).on('error', reject).end(data)
    })
    await until(() => queued(w.env.adb) === 1, 4_000)
    let ms = -1
    const start = Date.now()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const closing = w.env.app.close().then(() => { ms = Date.now() - start })
    lock.release()
    try {
      expect(await write).toBe(201)
      await until(() => ms >= 0, 5_000)
    } finally {
      agent.destroy()
      for (const a of aborts.splice(0)) a.abort()
      await closing
    }
    expect(ms).toBeLessThan(5_000)
  }, 20_000)

  it('kapanış başladıktan sonra açılan akış biter ve kapanış 5 sn içinde tamamlanır', async () => {
    const { cookie } = await setup()
    const sessions = w.env.services.sessions
    const real = sessions.streamState.bind(sessions)
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let held = false
    // İstek, yetki okumasında bekletilir; sunucu dinlemeyi bıraktığında `preClose` bitmiştir.
    vi.spyOn(sessions, 'streamState').mockImplementationOnce(async (id) => {
      held = true
      await gate
      return real(id)
    })
    const agent = new Agent({ keepAlive: true })
    const stream = new Promise<number>((resolve, reject) => {
      request(`${base}/api/v1/events`, { agent, headers: cookie }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)) }).on('error', reject).end()
    })
    await until(() => held, 4_000)
    let ms = -1
    const start = Date.now()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const closing = w.env.app.close().then(() => { ms = Date.now() - start })
    try {
      await until(() => !w.env.app.server.listening, 4_000)
      release()
      expect(await stream).toBe(200)
      await until(() => ms >= 0, 5_000)
    } finally {
      release()
      agent.destroy()
      await closing
    }
    expect(ms).toBeLessThan(5_000)
  }, 20_000)
})
