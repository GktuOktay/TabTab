import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Scope } from '../../src/core/scope.js'
import { WorkRepo } from '../../src/work/repo.js'
import { asAsync } from '../../src/db/async.js'
import { namedScopeAsync } from '../../src/work/named-scope.js'
import { asSystem } from '../helpers.js'
import { buildWorld, type World } from './matrix-kit.js'

// spec-0018 REQ-4: tam olarak bir arşivli proje adlandırılırsa CEO kayıtlarını görür; birden çok ya da hiç: gizli; ajan/müşteri: asla.
// `projectIdsByRefs` kapsamı değiştirmez (salt okunur); açma `namedScope` ile yapılır.

let W: World
beforeAll(async () => {
  W = await buildWorld()
  const db = W.w.env.db
  db.prepare("UPDATE decision SET status = 'accepted' WHERE project_id = ? AND status <> 'accepted'").run(W.A.id)
  db.prepare("INSERT INTO penpot_link (id, record_type, record_id, project_id, url, file_id, created_by, created_at) VALUES ('01PENPOTLINK000000000000A', 'issue', ?, ?, 'https://penpot.example/x', 'f1', 'ceo', '2026-01-01T00:00:00.000Z')").run(W.ids.issue, W.A.id)
}, 180_000)
afterAll(async () => W?.w.close())

const LISTS: Array<[string, (project: string) => string, () => string]> = [
  ['sözlük', (p) => `/glossary?project=${p}`, () => W.ids.glossary!],
  ['karar çizelgesi', (p) => `/decisions/timeline?project=${p}`, () => W.ids.decision!],
  ['penpot bağları', (p) => `/penpot/links?project=${p}`, () => '01PENPOTLINK000000000000A'],
]

describe('adlandırılmış tek arşivli proje: CEO kayıtları görür', () => {
  it.each(LISTS)('%s', async (_n, url, id) => {
    const r = await W.w.ceo('GET', url(W.A.code))
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200)
    expect(r.body).toContain(id())
    // ajan ve müşteri görünümü: asla
    for (const a of [W.inA, W.outB]) {
      const ar = await a.req('GET', url(W.A.code))
      expect(ar.statusCode === 200 ? ar.body : '').not.toContain(id())
    }
    expect((await W.w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    try {
      const cr = await W.w.ceo('GET', url(W.A.code))
      expect(cr.statusCode === 200 ? cr.body : '').not.toContain(id())
    } finally {
      await W.w.ceo('PUT', '/me/customer-view', { body: { on: false } })
    }
  })
})

describe('projectIdsByRefs kapsamı değiştirmez', () => {
  it('CEO kapsamı arşivli adlandırmadan sonra hâlâ hide; kimlik çözülmez; namedScope yeni kapsam döner', async () => {
    const repo = new WorkRepo(W.w.env.db)
    const scope = Scope.of({ kind: 'ceo' })
    expect(await asSystem(() => repo.projectIdsByRefs(scope, [W.A.code]))).toEqual([])
    expect(scope.archived).toBe('hide')
    const opened = await asSystem(() => namedScopeAsync(asAsync(repo), { kind: 'ceo' }, [W.A.code]))
    expect(opened.ids).toEqual([W.A.id])
    expect(opened.scope.archived).toBe('show')
    expect(scope.archived).toBe('hide')
    // iki ad: arşivli gizli kalır
    expect((await asSystem(() => namedScopeAsync(asAsync(repo), { kind: 'ceo' }, [W.A.code, W.B.code]))).ids).toEqual([W.B.id])
    // müşteri görünümü: açılmaz
    expect((await asSystem(() => namedScopeAsync(asAsync(repo), { kind: 'ceo', customerView: true }, [W.A.code]))).ids).toEqual([])
  })
})
