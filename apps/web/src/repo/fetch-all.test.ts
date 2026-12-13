import { describe, expect, it, vi } from 'vitest'
import type { HttpClient } from './http-client'
import { fetchAll, fetchPage } from './http-modules'
import { makeProjects } from './http'
import { messageFor } from './messages'
import { succeed } from './types'
import { z } from '@tabtab/api-contract'

// Sahte istemci: yalnız `request` kullanılır; sınıfın geri kalanı (csrf, ETag önbelleği) bu testte yok.
// `unknown` üzerinden daraltma tek noktada ve gerekçeli.
function fakeClient(handler: (path: string) => unknown): { client: HttpClient; calls: string[] } {
  const calls: string[] = []
  const request = vi.fn(async (_method: string, path: string) => {
    calls.push(path)
    return succeed(handler(path))
  })
  return { client: { request } as unknown as HttpClient, calls }
}

const Item = z.object({ id: z.string() })
const Page = z.object({ items: z.array(Item), nextCursor: z.string().nullable() })
const pageNo = (path: string) => Number(new URLSearchParams(path.split('?')[1]).get('cursor')?.replace('c', '') ?? '0')
/** `pages` sayfa dönen sahte uç; her sayfa 200 kayıt (5 000+ kayıt = 25 sayfa). */
const pager = (pages: number) => (path: string) => {
  const n = pageNo(path)
  return { items: Array.from({ length: 200 }, (_, i) => ({ id: `r${n}-${i}` })), nextCursor: n + 1 < pages ? `c${n + 1}` : null }
}

describe('fetchAll: sınır aşılınca sessizce kesmez (REQ-13, AC-12)', () => {
  it('5 000+ kayıtta (25 sayfa) kesik veriyi başarı diye dönmez; list.truncated hatası verir', async () => {
    const { client, calls } = fakeClient(pager(25))
    const r = await fetchAll(client, '/issues', Page, (x) => x)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('list.truncated')
    expect(r.reason).toBe('Liste çok büyük; tamamı yüklenemedi. Süzgeç kullanın.')
    expect(calls).toHaveLength(20)
  })

  it('tam 20 sayfa ve imleç yoksa başarıdır (4 000 kayıt)', async () => {
    const { client } = fakeClient(pager(20))
    const r = await fetchAll(client, '/issues', Page, (x) => x)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data).toHaveLength(4000)
  })

  it('bilinmeyen hata kodu okunur bir yedek metin verir (messages.ts anahtarı T-6 ile gelir)', () => {
    // `Problem.code` sözleşmede kapalı bir küme; `list.truncated` oraya T-6 ile girer. Bu yüzden dar tipe tek yerde, gerekçeyle daraltılır.
    const t = messageFor(422, { code: 'list.truncated' } as unknown as Parameters<typeof messageFor>[1])
    expect(t.length).toBeGreaterThan(5)
    expect(t).not.toContain('list.truncated')
  })

  it('projects.list de aynı sınırı uygular', async () => {
    const { client } = fakeClient(pager(25))
    const r = await makeProjects(client).list()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('list.truncated')
  })
})

describe('fetchPage: tek istek', () => {
  it('tek sayfa ister, döngü başlatmaz', async () => {
    const { client, calls } = fakeClient(() => ({ items: [{ id: 'a' }], nextCursor: 'c1', total: 9000 }))
    const r = await fetchPage(client, '/questions', z.object({ items: z.array(Item), nextCursor: z.string().nullable(), total: z.number() }), (x) => x, { 'f.status': 'open' }, undefined, 200)
    expect(r.ok).toBe(true)
    expect(calls).toHaveLength(1)
  })
})

/** Proje arşiv yöntemleri (T-6 için): sözleşme PATCH /projects/{id} {status}, If-Match, önizleme ve includeArchived. */
describe('projects arşiv yöntemleri (sahte HttpClient)', () => {
  const PID = '01J9Z3ABCDEFGHJKMNPQRSTVWX'
  const proj = (over: Record<string, unknown> = {}) => ({
    id: PID, key: 'TTB', title: 'T', status: 'active', phaseId: null, projectId: PID, visibility: 'internal', links: { from: [], to: [] }, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', rowVersion: 1,
    short: 'TT', color: '#000000', logo: null, client: 'c', description: 'd', startDate: '2026-01-01', targetDate: '2026-02-01', repo: '', agents: [], tags: [], externalLinks: [], activePhaseId: PID, archivedAt: null, ...over,
  })
  interface Call { method: string; path: string; opts: { body?: unknown; ifMatch?: unknown; schema?: z.ZodType } | undefined }
  function recorder(reply: (c: Call) => unknown) {
    const calls: Call[] = []
    const request = vi.fn(async (method: string, path: string, opts?: Call['opts']) => {
      const c = { method, path, opts }
      calls.push(c)
      return succeed(reply(c))
    })
    return { client: { request } as unknown as HttpClient, calls }
  }

  it('archive: PATCH {status:"archived"} If-Match ile; yanıtta archivedAt ve archiveCounts', async () => {
    const { client, calls } = recorder(() => ({ ...proj({ status: 'archived', archivedAt: '2026-12-12T10:00:00.000Z' }), archiveCounts: { openQuestions: 2, pendingApprovals: 0, pendingSignatures: 1, activeClaims: 0 } }))
    const r = await makeProjects(client).archive(PID)
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: `/projects/${PID}`, opts: { body: { status: 'archived' }, ifMatch: true } })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.data.project.status).toBe('archived')
      expect(r.data.project.archivedAt).toBe('2026-12-12T10:00:00.000Z')
      expect(r.data.archiveCounts).toEqual({ openQuestions: 2, pendingApprovals: 0, pendingSignatures: 1, activeClaims: 0 })
    }
  })

  it('unarchive: PATCH {status:"active"} If-Match ile', async () => {
    const { client, calls } = recorder(() => proj())
    const r = await makeProjects(client).unarchive(PID)
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: `/projects/${PID}`, opts: { body: { status: 'active' }, ifMatch: true } })
    expect(r.ok && r.data.archivedAt).toBeNull()
  })

  it('archivePreview: GET /projects/{id}/archive-preview, dört sayaç', async () => {
    const body = { openQuestions: 1, pendingApprovals: 2, pendingSignatures: 3, activeClaims: 4 }
    const { client, calls } = recorder(() => body)
    const r = await makeProjects(client).archivePreview(PID)
    expect(calls[0]).toMatchObject({ method: 'GET', path: `/projects/${PID}/archive-preview` })
    expect(r.ok && r.data).toEqual(body)
  })

  it('list({includeArchived:true}) ?includeArchived=true ekler; varsayılan eklemez', async () => {
    const one = recorder(() => ({ items: [proj({ status: 'archived', archivedAt: '2026-12-12T10:00:00.000Z' })], nextCursor: null, total: 1 }))
    const a = await makeProjects(one.client).list({ includeArchived: true })
    expect(one.calls[0]?.path).toContain('includeArchived=true')
    expect(a.ok && a.data[0]?.archivedAt).toBe('2026-12-12T10:00:00.000Z')
    const two = recorder(() => ({ items: [], nextCursor: null, total: 0 }))
    await makeProjects(two.client).list()
    expect(two.calls[0]?.path).not.toContain('includeArchived')
  })
})
