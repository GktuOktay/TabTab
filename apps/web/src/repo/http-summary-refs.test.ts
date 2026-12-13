import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { createHttpRepo } from './http'
import { createCsrfStore } from './http-client'
import { P1, uid } from '../test/fixtures'

// CB-9: refs(ids) tekilleştirir, 100'erli (ve 4.000 karakter sınırına sığacak) gruplara böler, en çok 4 paralel ister, sırayı korur.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const repo = () => {
  const r = createHttpRepo({ baseUrl: B, csrf: createCsrfStore() })
  r.client.csrf.set('csrf-token-0123456789')
  return r
}
const item = (k: string) => ({ id: P1, key: k, title: k, kind: 'doc', projectId: P1, visibility: 'internal' })
const idsOf = (req: Request) => (new URL(req.url).searchParams.get('ids') ?? '').split(',')
const many = (n: number) => Array.from({ length: n }, (_, i) => uid(i))

describe('summary.refs gruplama (CB-9)', () => {
  it('<= 100 kimlik: tek istek, aynı URL', async () => {
    const urls: string[] = []
    server.use(http.get(`${B}/refs`, ({ request }) => (urls.push(request.url), HttpResponse.json({ items: idsOf(request).map(item) }))))
    const ids = many(100)
    const r = await repo().summary.refs(ids)
    expect(urls).toEqual([`${B}/refs?ids=${encodeURIComponent(ids.join(','))}`])
    expect(r.ok && r.data.map((i) => i.key)).toEqual(ids)
  })

  it('250 kimlik (yinelenenlerle): 3 istek, kimlik sırası korunur', async () => {
    const calls: string[][] = []
    server.use(http.get(`${B}/refs`, async ({ request }) => {
      const ids = idsOf(request)
      calls.push(ids)
      if (ids[0] === uid(0)) await new Promise((res) => setTimeout(res, 30)) // ilk grup en geç döner
      return HttpResponse.json({ items: ids.map(item) })
    }))
    const ids = many(250)
    const r = await repo().summary.refs([...ids, ...ids.slice(0, 10)])
    expect(calls.map((c) => c.length).sort((a, b) => b - a)).toEqual([100, 100, 50])
    expect(r.ok && r.data.map((i) => i.key)).toEqual(ids)
  })

  it('ikinci grup 500 verirse hata döner, kısmi liste yok', async () => {
    server.use(http.get(`${B}/refs`, ({ request }) => (idsOf(request)[0] === uid(100) ? HttpResponse.json({ code: 'internal' }, { status: 500 }) : HttpResponse.json({ items: idsOf(request).map(item) }))))
    const r = await repo().summary.refs(many(250))
    expect(r.ok).toBe(false)
  })

  it('en çok 4 istek aynı anda sürer', async () => {
    let active = 0
    let peak = 0
    server.use(http.get(`${B}/refs`, async ({ request }) => {
      active++
      peak = Math.max(peak, active)
      await new Promise((res) => setTimeout(res, 20))
      active--
      return HttpResponse.json({ items: idsOf(request).map(item) })
    }))
    const r = await repo().summary.refs(many(1000))
    expect(r.ok && r.data.length).toBe(1000)
    expect(peak).toBeLessThanOrEqual(4)
    expect(peak).toBeGreaterThan(1)
  })

  it('100 uzun anahtar (40 karakter): sorgu değeri 4.000 karakteri aşmaz, ek gruba bölünür, sıra korunur', async () => {
    const calls: string[][] = []
    server.use(http.get(`${B}/refs`, ({ request }) => (calls.push(idsOf(request)), HttpResponse.json({ items: idsOf(request).map(item) }))))
    const keys = Array.from({ length: 100 }, (_, i) => `K${String(i).padStart(3, '0')}`.padEnd(40, 'x'))
    const r = await repo().summary.refs(keys)
    expect(calls.length).toBeGreaterThan(1)
    for (const c of calls) expect(c.join(',').length).toBeLessThanOrEqual(4000)
    expect(r.ok && r.data.map((i) => i.key)).toEqual(keys)
  })
})
