import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, recEnv, type Json, type RecEnv } from './env.js'

// WP-18: sunucu tarafı süzme/sıralama/sayfalama (f.q, from/to, sort, ek süzgeçler) — soru, karar, spec, onay, beklenen.

let w: RecEnv
afterEach(async () => w?.close())

const OPTS = [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }]

describe('WP-18 liste süzgeçleri', () => {
  it('sorular: f.q (başlık/gövde/anahtar, LIKE kaçışlı), f.asker, f.phase, from/to, sort, toplam', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const mk = async (title: string, over: Json = {}) => body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title, options: OPTS, ...over } }))
    const a = await mk('Zeta veritabanı')
    const b = await mk('alfa 100%', { body: 'gövde aranır' })
    const c = await mk('Beta')
    w.env.db.prepare('UPDATE question SET asked_by = ? WHERE id = ?').run('qa-engineer', c.id)
    w.env.db.prepare("UPDATE question SET created_at = '2020-06-01T00:00:00.000Z' WHERE id = ?").run(a.id)
    const keys = async (qs: string) => body<{ items: Array<{ key: string }> }>(await w.ceo('GET', `/questions?${qs}`)).items.map((x) => x.key)
    expect(await keys('f.q=veritaban')).toEqual([a.key])
    expect(await keys('f.q=100%25')).toEqual([b.key])
    expect(await keys('f.q=aranır')).toEqual([b.key])
    expect(await keys('f.q=SR-S3')).toEqual([c.key])
    expect(await keys('f.asker=qa-engineer')).toEqual([c.key])
    expect(await keys('f.phase=none&sort=key:asc')).toEqual([a.key, b.key, c.key])
    expect(await keys('to=2020-12-31')).toEqual([a.key])
    expect((await keys('from=2021-01-01')).sort()).toEqual([b.key, c.key].sort())
    expect(await keys('sort=name:asc')).toEqual([b.key, c.key, a.key])
    expect(await keys('sort=key:desc')).toEqual([c.key, b.key, a.key])
    const p1 = body(await w.ceo('GET', '/questions?sort=name:asc&limit=2'))
    expect([p1.items.length, p1.total]).toEqual([2, 3])
    expect(body(await w.ceo('GET', `/questions?sort=name:asc&limit=2&cursor=${p1.nextCursor}`)).items.map((x: Json) => x.key)).toEqual([a.key])
    // imleç sıralama anahtar sayısıyla uyuşmalı
    expect((await w.ceo('GET', `/questions?sort=name:asc,key:asc&limit=2&cursor=${p1.nextCursor}`)).statusCode).toBe(400)
    const bad = await w.ceo('GET', '/questions?sort=bozuk:asc')
    expect(problem(bad).code).toBe('validation_failed')
    expect((await w.ceo('GET', '/questions?from=dün')).statusCode).toBe(422)
  })

  it('kararlar, spec, onay, beklenen: f.q ve sort', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    await w.spec(p.id, 1)
    await w.spec(p.id, 2)
    const e1 = body(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Zeta beklenen', description: 'd' } }))
    const e2 = body(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Alfa beklenen', description: 'özel kelime' } }))
    const ek = async (qs: string) => body<{ items: Array<{ key: string }> }>(await w.ceo('GET', `/expectations?${qs}`)).items.map((x) => x.key)
    expect(await ek('sort=name:asc')).toEqual([e2.key, e1.key])
    expect(await ek('f.q=özel')).toEqual([e2.key])
    const sk = async (qs: string) => body<{ items: Array<{ key: string }> }>(await w.ceo('GET', `/specs?${qs}`)).items.map((x) => x.key)
    expect(await sk(`f.q=spec-0001`)).toEqual(['spec-0001'])
    expect(await sk('sort=key:asc')).toEqual(['spec-0001', 'spec-0002'])
    expect(await sk('f.openFindings=true')).toEqual([])
    expect((await w.ceo('GET', '/decisions?f.q=yok&sort=name:desc')).statusCode).toBe(200)
    expect((await w.ceo('GET', '/approvals?f.q=yok&f.type=imza,push&sort=created:desc&from=2020-01-01')).statusCode).toBe(200)
    expect((await w.ceo('GET', '/approvals?f.type=nope')).statusCode).toBe(422)
  })
})
