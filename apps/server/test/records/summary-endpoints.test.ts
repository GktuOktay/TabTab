import { afterEach, describe, expect, it } from 'vitest'
import { body, recEnv, type Json, type RecEnv } from './env.js'

// WP-18 kalanları: özet uçları, komşular, bağ çözümü, planlama liste süzgeçleri.

let w: RecEnv
afterEach(async () => w?.close())

const OPTS = [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }]

describe('WP-18 özet uçları', () => {
  it('projects/summary, plan/summary, cycles/summary, overview ve refs', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const i1 = body(await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'bir' } }))
    await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'iki' } })
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'S', options: OPTS } })
    const ps = body<{ items: Json[] }>(await w.ceo('GET', '/projects/summary'))
    const mine = ps.items.find((x) => x.projectId === p.id)!
    expect(mine.openIssues).toBe(2)
    expect(mine.questions).toBe(1)
    const ov = body(await w.ceo('GET', `/projects/${p.id}/overview`))
    expect(ov.chain.issues).toBe(2)
    expect(ov.chain.questions).toBe(1)
    expect(Object.values(ov.issues.groups as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(2)
    expect((await w.ceo('GET', '/cycles/summary')).statusCode).toBe(200)
    expect((await w.ceo('GET', '/modules/summary?project=SR')).statusCode).toBe(200)
    expect(body(await w.ceo('GET', '/plan/summary')).rows).toBeInstanceOf(Array)
    const refs = body<{ items: Json[] }>(await w.ceo('GET', `/refs?ids=${i1.id},${i1.key},01ARZ3NDEKTSV4RRFFQ69G5FAV`))
    expect(refs.items).toHaveLength(2)
    expect(refs.items[0]).toMatchObject({ kind: 'issue', key: i1.key })
  })

  it('soru komşuları liste sırasıyla uyumlu; süzgeç dışı kayıt index 0', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const mk = async (title: string) => body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title, options: OPTS } }))
    const a = await mk('a')
    const b = await mk('b')
    const c = await mk('c')
    const n = async (id: string, qs = 'sort=name:asc') => body(await w.ceo('GET', `/questions/${id}/neighbors?${qs}`))
    expect(await n(b.id)).toMatchObject({ index: 2, total: 3, prev: { id: a.id }, next: { id: c.id } })
    expect(await n(a.id)).toMatchObject({ index: 1, prev: null, next: { id: b.id } })
    expect(await n(c.id)).toMatchObject({ index: 3, next: null })
    expect(await n(b.id, 'sort=name:desc')).toMatchObject({ prev: { id: c.id }, next: { id: a.id } })
    expect(await n(b.id, 'f.q=zzz')).toMatchObject({ index: 0, total: 0 })
    expect((await w.ceo('GET', `/decisions/${a.id}/neighbors`)).statusCode).toBe(404)
  })

  it('planlama listeleri: f.q ve risk f.level', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const hi = body(await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'Büyük', probability: 5, impact: 4 } }))
    await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'Küçük', probability: 1, impact: 2 } })
    const keys = async (qs: string) => body<{ items: Array<{ key: string }> }>(await w.ceo('GET', `/risks?${qs}`)).items.map((x) => x.key)
    expect(await keys('f.level=high')).toEqual([hi.key])
    expect(await keys('f.q=küçük')).toHaveLength(1)
    expect(await keys('f.level=low,high')).toHaveLength(2)
  })
})
