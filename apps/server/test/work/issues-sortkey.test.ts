import { afterEach, describe, expect, it } from 'vitest'
import { body, idemKey, problem, workEnv, type WorkEnv } from './env.js'

let w: WorkEnv
afterEach(async () => w?.close())

const state = (p: { states: Array<{ id: string; slug: string }> }, slug: string): string => p.states.find((s) => s.slug === slug)!.id
const keyOf = (id: string): string => (w.env.db.prepare('SELECT sort_key FROM issue WHERE id = ?').get(id) as { sort_key: string }).sort_key
const order = async (projectId: string, status: string): Promise<string[]> => {
  const r = await w.ceo('GET', `/issues?project=${projectId}&f.status=${status}&sort=manual`)
  return (body(r).items as Array<{ id: string }>).map((i) => i.id)
}

describe('Kanban sıra anahtarı (sort_key)', () => {
  it('yeni iş sütunun sonuna eklenir; sort=manual anahtar sırasıyla döner', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    const c = await w.issue(p.id)
    expect(keyOf(a.id) < keyOf(b.id) && keyOf(b.id) < keyOf(c.id)).toBe(true)
    expect(await order(p.id, 'backlog')).toEqual([a.id, b.id, c.id])
    expect(body(await w.ceo('GET', `/issues/${a.id}`)).sortKey).toBe(keyOf(a.id))
  })

  it('PATCH position: komşular arasına yerleşir; sürüm +1; ETag zorunlu; eski sürüm 412', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    const c = await w.issue(p.id)
    // c'yi a ile b arasına al
    const r = await w.ceoMatch('PATCH', `/issues/${c.id}`, `W/"${c.id}:1"`, { position: { after: a.id, before: b.id } })
    expect(r.statusCode).toBe(200)
    expect(body(r).issue.rowVersion).toBe(2)
    expect(await order(p.id, 'backlog')).toEqual([a.id, c.id, b.id])
    // en başa
    const top = await w.ceoMatch('PATCH', `/issues/${b.id}`, `W/"${b.id}:1"`, { position: { after: null, before: a.id } })
    expect(top.statusCode).toBe(200)
    expect(await order(p.id, 'backlog')).toEqual([b.id, a.id, c.id])
    // eski sürüm
    expect((await w.ceoMatch('PATCH', `/issues/${b.id}`, `W/"${b.id}:1"`, { position: { after: c.id, before: null } })).statusCode).toBe(412)
    // If-Match yok
    expect((await w.ceo('PATCH', `/issues/${b.id}`, { body: { position: { after: c.id, before: null } } })).statusCode).toBe(428)
  })

  it('durum + konum tek PATCH: hedef sütunun ortasına düşer', async () => {
    w = await workEnv()
    const p = await w.project()
    const t1 = await w.issue(p.id, { status: 'todo' })
    const t2 = await w.issue(p.id, { status: 'todo' })
    const x = await w.issue(p.id)
    const r = await w.ceoMatch('PATCH', `/issues/${x.id}`, `W/"${x.id}:1"`, { stateId: state(p, 'todo'), position: { after: t1.id, before: t2.id } })
    expect(r.statusCode).toBe(200)
    expect(body(r).issue).toMatchObject({ status: 'todo' })
    expect(await order(p.id, 'todo')).toEqual([t1.id, x.id, t2.id])
  })

  it('başka projenin komşusu 422; bilinmeyen komşu 422; imzasız spec durum taşımasını 409 ile reddeder ve sıra değişmez', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const a = await w.issue(p.id)
    const other = await w.issue(q.id)
    const bad = await w.ceoMatch('PATCH', `/issues/${a.id}`, `W/"${a.id}:1"`, { position: { after: other.id, before: null } })
    expect(bad.statusCode).toBe(422)
    expect(problem(bad).errors!.map((e) => `${e.path}:${e.message}`)).toEqual(['position.after:other_project'])
    const unknown = await w.ceoMatch('PATCH', `/issues/${a.id}`, `W/"${a.id}:1"`, { position: { after: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', before: null } })
    expect(unknown.statusCode).toBe(422)

    const specId = 'S'.repeat(26)
    w.env.db.prepare("INSERT INTO spec (id, key, project_id, title, lane, created_by, author, created_at, updated_at) VALUES (?, 'spec-0001', ?, 'Spec', 2, 'ceo', 'ceo', '2026-11-18T10:00:00.000Z', '2026-11-18T10:00:00.000Z')").run(specId, p.id)
    w.env.db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, author, created_at) VALUES (?, 1, '0.1', 'g', 'h1', 'ceo', '2026-11-18T10:00:00.000Z')").run(specId)
    const bound = await w.issue(p.id, { specRef: specId })
    const before = keyOf(bound.id)
    const r = await w.ceoMatch('PATCH', `/issues/${bound.id}`, `W/"${bound.id}:1"`, { stateId: state(p, 'doing'), position: { after: null, before: a.id } })
    expect(r.statusCode).toBe(409)
    expect(problem(r)).toMatchObject({ code: 'rule_violation', subcode: 'spec_unsigned' })
    expect(keyOf(bound.id)).toBe(before)
  })

  it('ajan yazma kapsamıyla taşıyabilir; salt okur ajan 403', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    const rw = await w.agent('backend-engineer', ['read', 'write:issues'])
    const ok = await rw.req('PATCH', `/issues/${b.id}`, { body: { position: { after: null, before: a.id } }, headers: { 'if-match': `W/"${b.id}:1"`, 'idempotency-key': idemKey() } })
    expect(ok.statusCode).toBe(200)
    const ro = await w.agent('reader', ['read'])
    const no = await ro.req('PATCH', `/issues/${a.id}`, { body: { position: { after: b.id, before: null } }, headers: { 'if-match': `W/"${a.id}:1"`, 'idempotency-key': idemKey() } })
    expect(no.statusCode).toBe(403)
    expect(await order(p.id, 'backlog')).toEqual([b.id, a.id])
  })
})
