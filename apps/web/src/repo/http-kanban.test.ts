import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { createHttpRepo } from './http'
import { createCsrfStore } from './http-client'
import { toIssue } from './http-map'
import { P1, uid } from '../test/fixtures'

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
const AT = '2026-11-18T10:00:00.000Z'
const I1 = uid(1)

describe('Kanban sunucu uçları', () => {
  it('etkinlik akışı: imleç ve limit iletilir, yanıt şema ile doğrulanır (kanal, alan farkı)', async () => {
    let seen = ''
    server.use(
      http.get(`${B}/issues/${I1}/activity`, ({ request }) => {
        seen = new URL(request.url).search
        return HttpResponse.json({
          items: [
            { id: uid(2), at: AT, kind: 'changed', actor: { kind: 'agent', id: 'worker', name: 'Çalışan' }, via: 'mcp', summary: 'SR-1 güncellendi (priority)', changes: [{ field: 'priority', from: 'none', to: 'high' }] },
            { id: uid(3), at: AT, kind: 'comment', actor: { kind: 'ceo', id: 'ceo', name: 'CEO' }, via: 'rest', summary: 'yorum yaptı', changes: [], text: 'tamam' },
          ],
          nextCursor: null,
          total: 2,
        })
      }),
    )
    const r = await make().issues.activity(I1, 'abc', 30)
    expect(r.ok).toBe(true)
    expect(seen).toBe('?cursor=abc&limit=30')
    if (r.ok) expect(r.data.items[0]).toMatchObject({ via: 'mcp', actor: { name: 'Çalışan' }, changes: [{ field: 'priority', from: 'none', to: 'high' }] })
  })

  it('WIP sınırı: PATCH /projects/{id}/states/{stateId}; null kaldırır', async () => {
    const bodies: unknown[] = []
    const st = { id: 'st1', projectId: P1, slug: 'doing', name: 'Devam ediyor', group: 'started', color: '#0af', order: 3 }
    server.use(
      http.patch(`${B}/projects/${P1}/states/st1`, async ({ request }) => {
        const b = (await request.json()) as { wipLimit: number | null }
        bodies.push(b)
        return HttpResponse.json({ ...st, wipLimit: b.wipLimit })
      }),
    )
    const repo = make()
    const a = await repo.issues.setWipLimit(P1, 'st1', 3)
    expect(a).toMatchObject({ ok: true, data: { wipLimit: 3 } })
    const b = await repo.issues.setWipLimit(P1, 'st1', null)
    expect(b).toMatchObject({ ok: true, data: { wipLimit: null } })
    expect(bodies).toEqual([{ wipLimit: 3 }, { wipLimit: null }])
  })

  it('arayüz tercihi: son görünüm okunur ve yazılır', async () => {
    let stored: string | null = null
    server.use(
      http.get(`${B}/ui-prefs`, () => HttpResponse.json({ issues_view: stored })),
      http.put(`${B}/ui-prefs/issues_view`, async ({ request }) => {
        stored = ((await request.json()) as { value: string }).value
        return HttpResponse.json({ issues_view: stored })
      }),
    )
    const repo = make()
    expect(await repo.views.uiPrefs()).toMatchObject({ ok: true, data: { issues_view: null } })
    expect(await repo.views.setUiPref('issues_view', 'kanban')).toMatchObject({ ok: true, data: { issues_view: 'kanban' } })
    expect(await repo.views.uiPrefs()).toMatchObject({ ok: true, data: { issues_view: 'kanban' } })
  })

  it('liste satırı: commentCount korunur', () => {
    const i = toIssue({ id: I1, key: 'SR-1', title: 't', commentCount: 4 } as never)
    expect(i.commentCount).toBe(4)
  })
})
