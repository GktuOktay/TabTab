import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { b3Env, body, etagOf, type B3Env, type Json } from './env.js'

// KA-B3-7: FTS5 arama; Türkçe aksan duyarsız, önek, operatör enjeksiyonu güvenli, görünürlük ve proje kapsamı sorguda.
let w: B3Env
afterEach(async () => w?.close())

const onlyia_req = (a: { req(m: 'GET', p: string): Promise<{ json(): unknown }> }) => a.req('GET', '/search?q=ortak')
const search = (q: string, extra = '') => w.ceo('GET', `/search?q=${encodeURIComponent(q)}${extra}`)
const keys = (r: { json(): unknown }): string[] => (r.json() as { items: Json[] }).items.map((i) => `${i.type}:${i.key}`).sort()

describe('arama dizini', () => {
  it('iş, soru, karar, spec, belge ve diyagram bulunur; anahtar, başlık, kısa parça ve tür süzgeci', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    await w.issue(p.id, { title: 'Zebrakuyruk hatası', body: 'ayrıntı' })
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Zebrakuyruk neden?', body: 'bağlam' } })
    await w.doc(p.id, { title: 'Zebrakuyruk notu', body: '# Başlık\n\n**zebrakuyruk** ayrıntısı [bağ](https://x.example)' })
    await w.diagram(p.id, { title: 'Zebrakuyruk akışı' })
    const { spec } = await w.spec(p.id, 2, { body: '# Spec\n\nzebrakuyruk gereksinimi' })
    const r = await search('zebrakuyruk')
    expect(r.statusCode, r.body).toBe(200)
    expect(keys(r)).toEqual(['diagram:SR-DGM1', 'document:SR-DOK1', 'issue:SR-1', 'question:SR-S1', 'spec:' + spec.key])
    // belge gövdesinden: işaretli parça, biçim işaretleri yok
    const hit = body(r).items.find((i: Json) => i.type === 'document')
    expect(hit.snippet).toMatch(/\[\[/)
    expect(hit.snippet).not.toMatch(/\*\*|\]\(/)
    expect(body(r).total).toBe(5)
    // tür ve proje süzgeci, limit
    expect(keys(await search('zebrakuyruk', '&type=issue,document'))).toEqual(['document:SR-DOK1', 'issue:SR-1'])
    expect(keys(await search('zebrakuyruk', '&project=IA'))).toEqual([])
    expect(body(await search('zebrakuyruk', '&limit=2')).items).toHaveLength(2)
    // karar başlığı
    const d = await w.decision(p.id)
    expect(keys(await search(d.title.split(' ')[0]!)).some((k) => k.startsWith('decision:'))).toBe(true)
  })

  it('Türkçe aksan ve büyük/küçük harf duyarsız; önek eşleşir; sözcükler AND', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    await w.doc(p.id, { title: 'Şifreleme politikası', body: 'Güvenli çözüm: ĞÜŞİÖÇ karakterleri' })
    await w.doc(p.id, { title: 'Başka', body: 'şifreleme yok burada' })
    expect(keys(await search('sifreleme'))).toEqual(['document:SR-DOK1', 'document:SR-DOK2'])
    expect(keys(await search('ŞİFRELEME POLİTİKASI'))).toEqual(['document:SR-DOK1'])
    expect(keys(await search('POLITIKASI'))).toEqual(['document:SR-DOK1'])
    expect(keys(await search('sifrele'))).toEqual(['document:SR-DOK1', 'document:SR-DOK2'])
    expect(keys(await search('sifreleme politikasi'))).toEqual(['document:SR-DOK1'])
    expect(keys(await search('guvenli cozum'))).toEqual(['document:SR-DOK1'])
  })

  it('FTS operatörleri yorumlanmaz: tırnak, OR, NEAR, *, :, parantez, - sorguyu bozmaz (200, hata yok)', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    await w.doc(p.id, { title: 'Alfa', body: 'beta gama' })
    for (const q of ['alfa OR beta', 'alfa" OR "x', 'NEAR(alfa beta)', '*', 'title:alfa', '(alfa', ')) AND ((', 'alfa -beta', '"', "'; DROP TABLE document; --", '^alfa', 'alfa*', 'a'.repeat(200)]) {
      const r = await search(q)
      expect(r.statusCode, `${q}: ${r.body}`).toBe(200)
    }
    // 'alfa OR beta' AND semantiğiyle ('or' sözcüğü de aranır) yalnız tüm sözcükleri içereni bulur
    expect(keys(await search('alfa OR beta'))).toEqual([])
    expect(keys(await search('title:alfa'))).toEqual([])
    expect(keys(await search('alfa beta'))).toEqual(['document:SR-DOK1'])
    expect(keys(await search('!!! ???'))).toEqual([])
    expect(w.count('document')).toBe(1)
    // doğrulama
    expect((await search('')).statusCode).toBe(422)
    expect((await search('a'.repeat(201))).statusCode).toBe(422)
    expect((await w.ceo('GET', '/search')).statusCode).toBe(422)
    expect((await w.ceo('GET', '/search?q=a&type=nope')).statusCode).toBe(422)
  })

  it('dizin güncel kalır: başlık/gövde güncellemesi, yeni belge sürümü, öneri kabulü', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const i = await w.issue(p.id, { title: 'Eski başlık' })
    expect(keys(await search('eski'))).toEqual(['issue:SR-1'])
    const upd = await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:${i.rowVersion}"`, { title: 'Yeni başlık' })
    expect(upd.statusCode, upd.body).toBe(200)
    expect(keys(await search('eski'))).toEqual([])
    expect(keys(await search('yeni'))).toEqual(['issue:SR-1'])

    const d = await w.doc(p.id, { body: 'birinci' })
    expect(keys(await search('birinci'))).toEqual(['document:SR-DOK1'])
    const edit = await w.ceoMatch('PATCH', `/documents/${d.id}`, `W/"${d.id}:1"`, { body: 'ikinci' })
    expect(keys(await search('birinci'))).toEqual([])
    expect(keys(await search('ikinci'))).toEqual(['document:SR-DOK1'])
    await w.ceoMatch('PATCH', `/documents/${d.id}`, etagOf(edit), { title: 'Mimari yenilendi' })
    expect(keys(await search('yenilendi'))).toEqual(['document:SR-DOK1'])
    expect(keys(await search('ikinci'))).toEqual(['document:SR-DOK1'])
    const a = await w.agent('writer', ['read', 'write:docs'])
    const pr = body(await a.req('POST', `/documents/${d.id}/proposals`, { body: { body: 'üçüncü öneri' } }))
    // bekleyen öneri aranmaz
    expect(keys(await search('üçüncü'))).toEqual([])
    const g = await w.ceo('GET', `/documents/${d.id}`)
    await w.ceoMatch('POST', `/documents/${d.id}/proposals/${pr.id}:accept`, etagOf(g), {})
    expect(keys(await search('uçuncu'))).toEqual(['document:SR-DOK1'])
  })
})

describe('görünürlük ve kapsam (sunucu süzmesi)', () => {
  it('müşteri görünümü iç kaydı, iç projeyi, özetini ve parçasını hiç görmez', async () => {
    w = await b3Env()
    const pub = await w.project('SR', { visibility: 'customer' })
    const priv = await w.project('IA')
    await w.doc(pub.id, { title: 'Açık plan: kuyruk', visibility: 'customer', body: 'herkes görür kuyruk' })
    await w.doc(pub.id, { title: 'İç not: kuyruk', body: 'gizli kuyruk sırrı' })
    await w.doc(priv.id, { title: 'İç proje kuyruk', visibility: 'customer', body: 'kuyruk' })
    await w.issue(pub.id, { title: 'İç iş kuyruk' })
    await w.ceo('POST', '/questions', { body: { projectId: pub.id, title: 'İç soru kuyruk' } })
    await w.diagram(pub.id, { title: 'İç diyagram kuyruk' })
    await w.diagram(pub.id, { title: 'Açık diyagram kuyruk', visibility: 'customer' })
    expect(keys(await search('kuyruk')).length).toBe(7)

    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const r = await search('kuyruk')
    expect(keys(r)).toEqual(['diagram:SR-DGM2', 'document:SR-DOK1'])
    expect(JSON.stringify(body(r))).not.toMatch(/sırrı|İç not|İç iş|İç soru|İç proje/)
    expect(body(r).total).toBe(2)
    expect(keys(await search('sırrı'))).toEqual([])
  })

  it('ajan yalnız token projelerini arar; project süzgeci kapsamı genişletmez', async () => {
    w = await b3Env()
    const sr = await w.project('SR')
    const ia = await w.project('IA')
    await w.doc(sr.id, { title: 'Ortak sözcük SR' })
    await w.doc(ia.id, { title: 'Ortak sözcük IA' })
    const a = await w.agent('narrow', ['read'], ['SR'])
    const k = (r: { json(): unknown }) => keys(r)
    expect(k(await a.req('GET', '/search?q=ortak'))).toEqual(['document:SR-DOK1'])
    expect(k(await a.req('GET', '/search?q=ortak&project=IA'))).toEqual([])
    expect(k(await a.req('GET', '/search?q=ortak&project=SR,IA'))).toEqual(['document:SR-DOK1'])
    const onlyIa = await w.agent('onlyia', ['read'], ['IA'])
    expect(k(await onlyia_req(onlyIa))).toEqual(['document:IA-DOK1'])
    // kapsamsız (read yok) ajan arayamaz
    const nr = await w.agent('nowrite', ['write:docs'])
    const r = await nr.req('GET', '/search?q=ortak')
    expect([r.statusCode, problem(r).code]).toEqual([403, 'scope_missing'])
    // kimliksiz
    expect((await w.env.app.inject({ method: 'GET', url: '/api/v1/search?q=ortak' })).statusCode).toBe(401)
  })
})
