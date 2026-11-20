import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, problem, workEnv, type WorkEnv } from './env.js'

let w: WorkEnv
afterEach(async () => w?.close())

type Page = { items: Array<Record<string, any>>; nextCursor: string | null; total: number } // eslint-disable-line @typescript-eslint/no-explicit-any
const page = (r: { json(): unknown }): Page => r.json() as Page

describe('GET /issues/{id}/activity (birleşik akış)', () => {
  it('denetim + yorum: kim, kanal, alan farkı eski → yeni; yeniden eskiye; ajan adı', async () => {
    w = await workEnv()
    const p = await w.project()
    const i = await w.issue(p.id, { title: 'Akış' })
    const a = await w.agent('worker', ['read', 'write:issues', 'write:comments'])
    const todo = p.states.find((s) => s.slug === 'todo')!.id
    const rv = etagOf(await a.req('GET', `/issues/${i.id}`))
    const patched = await a.req('PATCH', `/issues/${i.id}`, { body: { stateId: todo, priority: 'high' }, headers: { 'if-match': rv } })
    expect(patched.statusCode, patched.body).toBe(200)
    expect((await a.req('POST', `/issues/${i.id}/comments`, { body: { text: 'ajan notu' } })).statusCode).toBe(201)
    expect((await w.ceo('POST', `/issues/${i.id}/comments`, { body: { text: 'ceo notu' } })).statusCode).toBe(201)

    const r = await w.ceo('GET', `/issues/${i.id}/activity`)
    expect(r.statusCode).toBe(200)
    const pg = page(r)
    expect(pg.total).toBe(4)
    expect(pg.items.map((x) => x.kind)).toEqual(['comment', 'comment', 'changed', 'created'])
    expect(pg.items[0]).toMatchObject({ text: 'ceo notu', actor: { kind: 'ceo', name: 'CEO' }, via: 'rest' })
    expect(pg.items[1]).toMatchObject({ text: 'ajan notu', actor: { kind: 'agent', id: 'worker', name: 'worker' } })
    const changed = pg.items[2]!
    expect(changed.actor).toMatchObject({ kind: 'agent', id: 'worker' })
    expect(changed.changes).toEqual(expect.arrayContaining([{ field: 'priority', from: 'none', to: 'high' }, { field: 'status', from: 'backlog', to: 'todo' }]))
    expect(pg.items[3]).toMatchObject({ kind: 'created', actor: { kind: 'ceo' } })
  })

  it('imleç sayfalama; kötü imleç 400; var olmayan iş 404', async () => {
    w = await workEnv()
    const p = await w.project()
    const i = await w.issue(p.id)
    for (let n = 0; n < 3; n++) await w.ceo('POST', `/issues/${i.id}/comments`, { body: { text: `y${n}` } })
    const first = page(await w.ceo('GET', `/issues/${i.id}/activity?limit=2`))
    expect(first.items).toHaveLength(2)
    expect(first.total).toBe(4)
    expect(first.nextCursor).toBeTruthy()
    const second = page(await w.ceo('GET', `/issues/${i.id}/activity?limit=2&cursor=${first.nextCursor}`))
    expect(second.items).toHaveLength(2)
    expect(second.nextCursor).toBeNull()
    expect(new Set([...first.items, ...second.items].map((x) => x.id)).size).toBe(4)
    expect(problem(await w.ceo('GET', `/issues/${i.id}/activity?cursor=%25%25%25`)).status).toBe(400)
    expect((await w.ceo('GET', '/issues/NOPE/activity')).statusCode).toBe(404)
  })
})

describe('commentCount (liste satırı)', () => {
  it('tek sayımla; yorum sayısı satırda döner', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    await w.ceo('POST', `/issues/${a.id}/comments`, { body: { text: 'bir' } })
    await w.ceo('POST', `/issues/${a.id}/comments`, { body: { text: 'iki' } })
    const list = page(await w.ceo('GET', `/issues?project=${p.id}`)).items
    expect(list.find((x) => x.id === a.id)!.commentCount).toBe(2)
    expect(list.find((x) => x.id === b.id)!.commentCount).toBe(0)
  })
})

describe('WIP sınırı (issue_state.wip_limit)', () => {
  it('CEO ayarlar, durumlarda görünür, null kaldırır; ajan 403; geçersiz 422', async () => {
    w = await workEnv()
    const p = await w.project()
    const doing = p.states.find((s) => s.slug === 'doing')!.id
    const r = await w.ceo('PATCH', `/projects/${p.id}/states/${doing}`, { body: { wipLimit: 3 } })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r).wipLimit).toBe(3)
    expect(w.env.auditRows("action='updateState'")).toHaveLength(1)
    const states = (await w.ceo('GET', `/projects/${p.id}/states`)).json() as Array<{ id: string; wipLimit: number | null }>
    expect(states.find((s) => s.id === doing)!.wipLimit).toBe(3)
    expect(states.filter((s) => s.id !== doing).every((s) => s.wipLimit === null)).toBe(true)
    await w.ceo('PATCH', `/projects/${p.id}/states/${doing}`, { body: { wipLimit: 3 } })
    expect(w.env.auditRows("action='updateState'")).toHaveLength(1)
    expect((await w.ceo('PATCH', `/projects/${p.id}/states/${doing}`, { body: { wipLimit: 0 } })).statusCode).toBe(422)
    const a = await w.agent('rogue', ['read', 'write:issues'])
    expect((await a.req('PATCH', `/projects/${p.id}/states/${doing}`, { body: { wipLimit: 1 } })).statusCode).toBe(403)
    const off = await w.ceo('PATCH', `/projects/${p.id}/states/${doing}`, { body: { wipLimit: null } })
    expect(body(off).wipLimit).toBeNull()
    expect((await w.ceo('PATCH', `/projects/${p.id}/states/NOPE`, { body: { wipLimit: 2 } })).statusCode).toBe(404)
  })
})

describe('Arayüz tercihleri (ui_pref)', () => {
  it('son seçilen İşler görünümü kaydedilir ve okunur; ajan erişemez; bilinmeyen anahtar reddedilir', async () => {
    w = await workEnv()
    expect(body(await w.ceo('GET', '/ui-prefs'))).toEqual({ issues_view: null })
    const r = await w.ceo('PUT', '/ui-prefs/issues_view', { body: { value: 'kanban' } })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toEqual({ issues_view: 'kanban' })
    await w.ceo('PUT', '/ui-prefs/issues_view', { body: { value: 'board' } })
    expect(body(await w.ceo('GET', '/ui-prefs'))).toEqual({ issues_view: 'board' })
    expect((await w.ceo('PUT', '/ui-prefs/other', { body: { value: 'x' } })).statusCode).toBeGreaterThanOrEqual(400)
    const a = await w.agent('rogue', ['read'])
    expect((await a.req('GET', '/ui-prefs')).statusCode).toBe(403)
  })
})
