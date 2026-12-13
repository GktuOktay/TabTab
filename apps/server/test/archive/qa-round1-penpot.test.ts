import { afterEach, describe, expect, it } from 'vitest'
import { body, problem, workEnv, type WorkEnv } from '../work/env.js'

// spec-0018 QA tur 1: penpot bağlantı yazmaları, küçük resim ve özet okuması arşivli projede (write-matrix / explicit-open atlamalarının yerine).

const BASE = 'http://127.0.0.1:8702'
const FILE = '11111111-1111-4111-8111-111111111111'
const PAGE = '22222222-2222-4222-8222-222222222222'
const BOARD = '33333333-3333-4333-8333-333333333333'
const URL_OK = `${BASE}/#/workspace?team-id=44444444-4444-4444-8444-444444444444&file-id=${FILE}&page-id=${PAGE}&board-id=${BOARD}`
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)])
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })
const penpotFetch = async (input: string): Promise<Response> => {
  const u = new URL(input)
  if (u.pathname === '/api/rpc/command/get-file') return json({ name: 'Akış', data: { pages: [PAGE], pagesIndex: { [PAGE]: { name: 'Sayfa 1', objects: { [BOARD]: { name: 'Giriş' } } } } } })
  if (u.pathname === '/api/rpc/command/get-file-object-thumbnails') return json({ [`${PAGE}/${BOARD}`]: `data:image/png;base64,${PNG.toString('base64')}` })
  return new Response('nope', { status: 404 })
}
const cfg = { TABTAB_PENPOT_URL: BASE, TABTAB_PENPOT_TOKEN: 'penpot-secret-token-123456' }
const AT = '2026-12-01T00:00:00.000Z'

let w: WorkEnv
afterEach(async () => w?.close())
const links = () => (w.env.db.prepare('SELECT COUNT(*) c FROM penpot_link').get() as { c: number }).c

describe('penpot (arşivli proje)', () => {
  it('POST /penpot/links arşivli projedeki kayda 409 project_archived, satır eklenmez', async () => {
    w = await workEnv(cfg, { penpotFetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(AT, p.id)
    const r = await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } })
    expect([r.statusCode, problem(r).code, problem(r).subcode]).toEqual([409, 'rule_violation', 'project_archived'])
    expect(links()).toBe(0)
  })

  it('DELETE /penpot/links/:id arşivli projede 409, satır kalır; küçük resim CEO 200, kapsamdaki ajan 404', async () => {
    w = await workEnv(cfg, { penpotFetch })
    const p = await w.project('PN')
    const issue = await w.issue(p.id)
    const ag = await w.agent('pn-ag', ['read', 'write:docs'], [p.id])
    const link = body<{ id: string }>(await w.ceo('POST', '/penpot/links', { body: { recordType: 'issue', recordId: issue.id, url: URL_OK } }))
    expect(links()).toBe(1)
    w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(AT, p.id)
    const d = await w.ceo('DELETE', `/penpot/links/${link.id}`)
    expect([d.statusCode, problem(d).code, problem(d).subcode]).toEqual([409, 'rule_violation', 'project_archived'])
    expect(links()).toBe(1)
    const t = await w.ceo('GET', `/penpot/links/${link.id}/thumbnail`)
    expect(t.statusCode, t.body).toBe(200)
    expect((await ag.req('GET', `/penpot/links/${link.id}/thumbnail`)).statusCode).toBe(404)
  })
})

describe('özet okuması', () => {
  it('GET /digests/:id: özet canlı bir projede barınır; barındıran proje arşivlenirse CEO yine okur (REQ-4), ajan 403', async () => {
    w = await workEnv()
    await w.project('DG')
    const g = await w.ceo('POST', '/digests:generate', { body: {} })
    expect(g.statusCode, g.body).toBe(201)
    const id = body<{ report: { id: string } }>(g).report.id
    const host = (w.env.db.prepare('SELECT project_id FROM report WHERE id = ?').get(id) as { project_id: string }).project_id
    w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(AT, host)
    const r = await w.ceo('GET', `/digests/${id}`)
    expect(r.statusCode, r.body).toBe(200)
    const ag = await w.agent('dg-ag', ['read'])
    expect((await ag.req('GET', `/digests/${id}`)).statusCode).toBe(403)
  })
})
