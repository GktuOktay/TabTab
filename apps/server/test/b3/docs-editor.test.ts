import { afterEach, describe, expect, it } from 'vitest'
import { extractWikiLinks } from '../../src/docs/links.js'
import { problem } from '../work/env.js'
import { b3Env, body, etagOf, type B3Env } from './env.js'

// WP-5: belge editörü sunucu tarafı: [[bağ]] ayrıştırma, geri bağlantı, şablonlar, dot çizimi.
let w: B3Env
afterEach(async () => w?.close())

describe('wiki bağ ayrıştırma', () => {
  it('kod çiti ve satır içi kod atlanır; takma ad ve yineleme', () => {
    const md = 'a [[SR-DOK1]] b [[ Başlık   Bir |etiket]] [[sr-dok1]]\n`[[kod]]`\n```\n[[çit]]\n```\n[[]] [[a[b]]'
    expect(extractWikiLinks(md)).toEqual([
      { target: 'sr-dok1', label: 'SR-DOK1' },
      { target: 'başlık bir', label: 'etiket' },
    ])
  })
})

describe('geri bağlantılar', () => {
  it('anahtar ve başlıkla bağlanan belgeler listelenir; yeni sürüm bağları yeniler; kendi bağı yok', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const target = await w.doc(p.id, { title: 'Hedef Belge', body: 'hedef' })
    const a = await w.doc(p.id, { title: 'Kaynak A', body: `bkz [[${target.key}]] ve [[SR-1]]` })
    const b = await w.doc(p.id, { title: 'Kaynak B', body: 'bkz [[hedef   belge|şuraya]]' })
    await w.doc(p.id, { title: 'İlgisiz', body: 'bağ yok' })
    // kendine bağ sayılmaz
    await w.doc(p.id, { title: 'Hedef Belge 2', body: '[[Hedef Belge 2]]' })

    const bl = body<Array<{ id: string; label: string }>>(await w.ceo('GET', `/documents/${target.id}/backlinks`))
    expect(bl.map((x) => x.id).sort()).toEqual([a.id, b.id].sort())
    expect(bl.find((x) => x.id === b.id)?.label).toBe('şuraya')
    expect(body(await w.ceo('GET', `/documents/${a.id}/backlinks`))).toEqual([])

    // A bağı kaldırır (yeni sürüm) → geri bağlantı düşer; anahtarla da okunur
    const g = await w.ceo('GET', `/documents/${a.id}`)
    expect((await w.ceoMatch('PATCH', `/documents/${a.id}`, etagOf(g), { body: 'artık bağ yok' })).statusCode).toBe(200)
    const after = body<Array<{ id: string }>>(await w.ceo('GET', `/documents/${target.key}/backlinks`))
    expect(after.map((x) => x.id)).toEqual([b.id])
    expect((await w.ceo('GET', `/documents/01ARZ3NDEKTSV4RRFFQ69G5FAV/backlinks`)).statusCode).toBe(404)
  })

  it('müşteri görünümü iç belgeden gelen bağı göstermez', async () => {
    w = await b3Env()
    const p = await w.project('SR', { visibility: 'customer' })
    const pub = await w.doc(p.id, { title: 'Açık', visibility: 'customer' })
    await w.doc(p.id, { title: 'İç not', body: `[[${pub.key}]]` })
    await w.doc(p.id, { title: 'Açık 2', visibility: 'customer', body: `[[${pub.key}]]` })
    expect(body<unknown[]>(await w.ceo('GET', `/documents/${pub.id}/backlinks`))).toHaveLength(2)
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    const bl = body<Array<{ title: string }>>(await w.ceo('GET', `/documents/${pub.id}/backlinks`))
    expect(bl.map((x) => x.title)).toEqual(['Açık 2'])
  })
})

describe('şablonlar ve dot', () => {
  it('şablon listesi: ADR, spec, toplantı notu, müşteri özeti', async () => {
    w = await b3Env()
    const r = body<Array<{ id: string; body: string; kind: string }>>(await w.ceo('GET', '/document-templates'))
    expect(r.map((t) => t.id)).toEqual(expect.arrayContaining(['adr', 'spec', 'toplanti-notu', 'musteri-ozeti']))
    expect(r.find((t) => t.id === 'adr')).toMatchObject({ kind: 'adr' })
    expect(r.every((t) => t.body.startsWith('# '))).toBe(true)
  })

  it('dot sunucuda SVG olur ve süzülür; sözdizimi hatası 422; boy sınırı', async () => {
    w = await b3Env()
    const ok = await w.ceo('POST', '/render/dot', { body: { source: 'digraph { a -> b; a [label="<script>alert(1)</script>"] }' } })
    expect(ok.statusCode, ok.body).toBe(200)
    const svg = body<{ svg: string }>(ok).svg
    expect(svg).toMatch(/^<svg/)
    expect(svg).not.toMatch(/<script|onload|javascript:/i)
    const bad = await w.ceo('POST', '/render/dot', { body: { source: 'digraph { a -> ' } })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'validation_failed'])
    expect((await w.ceo('POST', '/render/dot', { body: { source: 'x'.repeat(8001) } })).statusCode).toBe(422)
  })
})
