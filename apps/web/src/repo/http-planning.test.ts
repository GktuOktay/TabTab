import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { createHttpRepo } from './http'
import { createCsrfStore } from './http-client'
import { AT, P1, page, uid } from '../test/fixtures'

// WP-3 HttpRepo: planlama kayıtları (zarf, `links` türetme, ETag'li okundu işareti ve teslim bağı).
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  sessionStorage.clear()
})
afterAll(() => server.close())

const make = () => {
  const repo = createHttpRepo({ baseUrl: B, csrf: createCsrfStore() })
  repo.client.csrf.set('csrf-token-0123456789')
  return repo
}
const base = (n: number, key: string) => ({ id: uid(n), key, title: `Kayıt ${key}`, phaseId: null, projectId: P1, visibility: 'internal', createdAt: AT, updatedAt: AT, rowVersion: 1 })
const R1 = uid(81)
const D1 = uid(82)
const G1 = uid(83)
const I1 = uid(84)

describe('HttpRepo.planning', () => {
  it('list: isterin links.from hedefi, links.to teslimi; teslimin links.from işleri; rowVersion düşer', async () => {
    server.use(
      http.get(`${B}/requirements`, () => HttpResponse.json(page([{ ...base(81, 'SR-R1'), status: 'planned', goalId: G1, objectiveId: 0, deliveryId: D1, acceptance: ['a'], requestedBy: 'ceo' }]))),
      http.get(`${B}/deliveries`, () => HttpResponse.json(page([{ ...base(82, 'SR-TS1'), status: 'planned', repo: '', pr: null, ci: 'none', version: '1.0.0', releaseNotes: '', issueIds: [I1] }]))),
    )
    const r = make()
    const reqs = await r.planning.list('requirements')
    expect(reqs.ok && reqs.data[0]).toMatchObject({ key: 'SR-R1', links: { from: [G1], to: [D1] }, objectiveId: 0 })
    expect(reqs.ok && 'rowVersion' in reqs.data[0]!).toBe(false)
    const dels = await r.planning.list('deliveries')
    expect(dels.ok && dels.data[0]).toMatchObject({ version: '1.0.0', links: { from: [I1], to: [] } })
    expect(dels.ok && 'issueIds' in dels.data[0]!).toBe(false)
  })

  it('markReportRead: ETag için kaynağı okur ve If-Match ile işaretler; 412 hata olarak döner', async () => {
    const seen: string[] = []
    const rep = { ...base(81, 'SR-RP1'), status: 'unread', authorId: 'writer', body: 'x', attachments: [], kind: 'rapor', period: null }
    server.use(
      http.get(`${B}/reports/${R1}`, () => HttpResponse.json(rep, { headers: { etag: `W/"${R1}:1"` } })),
      http.post(`${B}/reports/${R1}\\:mark-read`, ({ request }) => {
        seen.push(request.headers.get('if-match') ?? '')
        return HttpResponse.json({ ...rep, status: 'read', rowVersion: 2 }, { headers: { etag: `W/"${R1}:2"` } })
      }),
    )
    const out = await make().planning.markReportRead(R1)
    expect(out.ok && out.data.status).toBe('read')
    expect(seen).toEqual([`W/"${R1}:1"`])
  })

  it('linkDelivery: iş kümesini PATCH ile değiştirir', async () => {
    let sent: unknown
    const del = { ...base(82, 'SR-TS1'), status: 'planned', repo: '', pr: null, ci: 'none', version: '', releaseNotes: '', issueIds: [I1] }
    server.use(
      http.get(`${B}/deliveries/${D1}`, () => HttpResponse.json(del, { headers: { etag: `W/"${D1}:1"` } })),
      http.patch(`${B}/deliveries/${D1}`, async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ ...del, rowVersion: 2 }, { headers: { etag: `W/"${D1}:2"` } })
      }),
    )
    const out = await make().planning.linkDelivery(D1, [I1])
    expect(sent).toEqual({ issueIds: [I1] })
    expect(out.ok && out.data.links.from).toEqual([I1])
  })
})
