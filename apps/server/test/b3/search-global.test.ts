import { afterEach, describe, expect, it } from 'vitest'
import { highlightRanges, makeSnippet, markText, queryTerms } from '../../src/search/highlight.js'
import { b3Env, body, type B3Env, type Json } from './env.js'

// Genel arama (0900): sohbet ve iğne dizini, süzgeçler, sıralama/sayfalama, Türkçe vurgu özgün metinde.
let w: B3Env
afterEach(async () => w?.close())

const search = (q: string, extra = '') => w.ceo('GET', `/search?q=${encodeURIComponent(q)}${extra}`)
const keys = (r: { json(): unknown }): string[] => (r.json() as { items: Json[] }).items.map((i) => `${i.type}:${i.key}`).sort()
const channelOf = async (projectCode: string): Promise<string> => {
  const r = await w.ceo('GET', '/chat/channels')
  return (body(r).items as Json[]).find((c) => c.kind === 'project' && c.name?.toString().includes(projectCode))?.id as string
}

describe('vurgu: özgün metin üzerinde, Türkçe ofset eşlemesi', () => {
  it('"kullanıcı" ve "kullanici" birbirini bulur; vurgu özgün harfleri korur', () => {
    const text = 'Yeni kullanıcı kaydı: KULLANICI girişi'
    for (const q of ['kullanici', 'kullanıcı', 'KULLANICI', 'Kullanıcı']) {
      const out = makeSnippet(text, queryTerms(q))
      expect(out, q).toBe('Yeni [[kullanıcı]] kaydı: [[KULLANICI]] girişi')
    }
  })

  it('"İstanbul": noktalı büyük İ ve ı/I eşleşir, işaret özgün yazımı sarar', () => {
    expect(markText('İstanbul ve ISTANBUL ve istanbul', queryTerms('İstanbul'))).toBe('[[İstanbul]] ve [[ISTANBUL]] ve [[istanbul]]')
    expect(markText('İstanbul', queryTerms('istanbul'))).toBe('[[İstanbul]]')
    expect(markText('Işık ışık', queryTerms('isik'))).toBe('[[Işık]] [[ışık]]')
  })

  it('aksan duyarsız, önek yalnız son terimde, harf olmayan karakterler sözcük sınırı', () => {
    expect(markText('Şifreleme politikası', queryTerms('sifre'))).toBe('[[Şifreleme]] politikası')
    expect(markText('Şifreleme politikası', queryTerms('sifre politika'))).toBe('Şifreleme [[politikası]]')
    expect(markText('a,b;c', queryTerms('b'))).toBe('a,[[b]];c')
    expect(highlightRanges('çalışma', queryTerms('calisma'))).toEqual([{ start: 0, end: 7 }])
  })

  it('uzun metinde eşleşme çevresi kesilir, ... konur, köşeli iki parantez kaçar', () => {
    const long = 'x '.repeat(300) + 'kullanıcı' + ' y'.repeat(300)
    const s = makeSnippet(long, queryTerms('kullanici'))
    expect(s).toMatch(/^….*\[\[kullanıcı\]\].*…$/)
    expect(s.length).toBeLessThan(260)
    expect(makeSnippet('a [[b]] c b', queryTerms('b'))).toBe('a [ [[[b]]] ] c [[b]]')
    expect(makeSnippet('hiç yok', queryTerms('zzz'))).toBe('hiç yok')
  })
})

describe('sohbet ve iğne dizini', () => {
  it('CEO sohbet mesajını bulur (kanal, tarih, parça); müşteri görünümü hiç görmez', async () => {
    w = await b3Env()
    const p = await w.project('SR', { visibility: 'customer' })
    const ch = await channelOf('SR')
    const sent = await w.ceo('POST', `/chat/channels/${ch}/messages`, { body: { text: 'Kullanıcı girişi için gizli kelimezz planı' } })
    expect(sent.statusCode, sent.body).toBe(201)
    const r = await search('kelimezz')
    expect(keys(r)).toEqual(['chat:SR'])
    const hit = body(r).items[0]
    expect(hit).toMatchObject({ type: 'chat', projectId: p.id, parentId: ch, status: null })
    expect(hit.snippet).toContain('[[kelimezz]]')
    expect(hit.snippet).toContain('Kullanıcı') // özgün harf, katlı değil
    expect(body(r).counts).toMatchObject({ chat: 1, issue: 0 })
    // Türkçe: noktasız arama
    expect(keys(await search('kullanici girisi'))).toEqual(['chat:SR'])

    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const c = await search('kelimezz')
    expect(c.statusCode).toBe(200)
    expect(body(c)).toMatchObject({ items: [], total: 0 })
    expect(body(await search('kelimezz', '&type=chat')).items).toEqual([])
  })

  it('ajan yalnız token projesi kanalını ve kendi DM\'ini arar, başkasının DM\'ini asla', async () => {
    w = await b3Env()
    await w.project('SR')
    await w.project('IA')
    const a = await w.agent('alfa', ['read', 'write:comments'], ['SR'])
    const b = await w.agent('beta', ['read', 'write:comments'])
    await w.ceo('POST', `/chat/channels/${await channelOf('SR')}/messages`, { body: { text: 'ortakmesaj sr kanalı' } })
    await w.ceo('POST', `/chat/channels/${await channelOf('IA')}/messages`, { body: { text: 'ortakmesaj ia kanalı' } })
    const dmOf = async (ag: { req(m: 'GET', p: string): Promise<{ json(): unknown }> }) => ((await ag.req('GET', '/chat/channels')).json() as { items: Json[] }).items.find((c) => c.kind === 'dm')!.id as string
    await w.ceo('POST', `/chat/channels/${await dmOf(a)}/messages`, { body: { text: 'ortakmesaj dm alfa' } })
    await w.ceo('POST', `/chat/channels/${await dmOf(b)}/messages`, { body: { text: 'ortakmesaj dm beta' } })
    const hits = async (ag: { req(m: 'GET', p: string): Promise<{ json(): unknown }> }) => ((await ag.req('GET', '/search?q=ortakmesaj')).json() as { items: Json[] }).items.map((i) => i.snippet as string).sort()
    expect(await hits(a)).toEqual(['[[ortakmesaj]] dm alfa', '[[ortakmesaj]] sr kanalı'])
    expect((await hits(b)).sort()).toEqual(['[[ortakmesaj]] dm beta', '[[ortakmesaj]] ia kanalı', '[[ortakmesaj]] sr kanalı'])
    expect(keys(await search('ortakmesaj'))).toEqual(['chat:DM', 'chat:DM', 'chat:IA', 'chat:SR'])
    // proje süzgeci DM'leri eler
    expect(keys(await search('ortakmesaj', '&project=IA'))).toEqual(['chat:IA'])
  })

  it('diyagram iğnesi soru başlığıyla bulunur; müşteri görünümünde diyagram VE soru açık olmalı', async () => {
    w = await b3Env()
    const p = await w.project('SR', { visibility: 'customer' })
    const open = await w.diagram(p.id, { title: 'Açık akış', visibility: 'customer' })
    const a = await w.agent('writer', ['read', 'write:docs', 'write:questions'])
    const q1 = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'İğneli ıspanak sorusu' } }))
    w.env.db.prepare("UPDATE question SET visibility = 'customer' WHERE id = ?").run(q1.id)
    const q2 = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'İç ıspanak sorusu' } }))
    expect((await a.req('POST', `/diagrams/${open.id}/pins`, { body: { nodeId: 'a', questionId: q1.id } })).statusCode).toBe(201)
    expect((await a.req('POST', `/diagrams/${open.id}/pins`, { body: { nodeId: 'b', questionId: q2.id } })).statusCode).toBe(201)
    const r = await search('ispanak')
    expect(keys(r)).toEqual(['pin:SR-DGM1', 'pin:SR-DGM1', 'question:SR-S1', 'question:SR-S2'])
    const pin = body(r).items.find((i: Json) => i.type === 'pin' && (i.title as string).startsWith('İğneli'))
    expect(pin).toMatchObject({ parentId: open.id, titleMarked: 'İğneli [[ıspanak]] sorusu' })
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const c = await search('ispanak')
    expect(keys(c)).toEqual(['pin:SR-DGM1', 'question:SR-S1'])
    expect(JSON.stringify(body(c))).not.toContain('İç ıspanak')
  })

  it('soru başlığı değişince iğne dizini güncellenir', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const g = await w.diagram(p.id)
    const a = await w.agent('writer', ['read', 'write:docs'])
    const q = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Eskibaslik sorusu' } }))
    await a.req('POST', `/diagrams/${g.id}/pins`, { body: { nodeId: 'a', questionId: q.id } })
    expect(keys(await search('eskibaslik'))).toEqual(['pin:SR-DGM1', 'question:SR-S1'])
    w.env.db.prepare("UPDATE question SET title = 'Yenibaslik sorusu' WHERE id = ?").run(q.id)
    expect(keys(await search('eskibaslik'))).toEqual([])
    expect(keys(await search('yenibaslik'))).toEqual(['pin:SR-DGM1', 'question:SR-S1'])
  })
})

describe('süzgeçler, sıralama, sayfalama', () => {
  it('tür sayıları süzgeç türünden bağımsız; durum, tarih ve proje süzgeçleri', async () => {
    w = await b3Env()
    const sr = await w.project('SR')
    const ia = await w.project('IA')
    await w.issue(sr.id, { title: 'Filtreli iş' })
    await w.issue(ia.id, { title: 'Filtreli iş IA' })
    await w.doc(sr.id, { title: 'Filtreli belge' })
    await w.diagram(sr.id, { title: 'Filtreli diyagram' })
    const all = await search('filtreli')
    expect(body(all)).toMatchObject({ total: 4, counts: { issue: 2, document: 1, diagram: 1, chat: 0 } })
    // tür süzgeci: total seçili, counts hepsi
    const onlyIssue = await search('filtreli', '&type=issue')
    expect(body(onlyIssue)).toMatchObject({ total: 2, counts: { issue: 2, document: 1 } })
    expect(keys(onlyIssue)).toEqual(['issue:IA-1', 'issue:SR-1'])
    // proje
    expect(keys(await search('filtreli', '&project=IA'))).toEqual(['issue:IA-1'])
    // durum: diyagram (durumsuz) elenir; belge draft
    expect(keys(await search('filtreli', '&status=draft'))).toEqual(['document:SR-DOK1'])
    expect(keys(await search('filtreli', '&status=backlog,draft')).sort()).toEqual(['document:SR-DOK1', 'issue:IA-1', 'issue:SR-1'])
    expect(keys(await search('filtreli', '&status=done'))).toEqual([])
    expect((await search('filtreli', '&status=Ge%C3%A7ersiz!')).statusCode).toBe(422)
    // tarih aralığı: bugün dahil, geleceğe/geçmişe dışlar
    const day = (body(all).items[0].date as string).slice(0, 10)
    expect(body(await search('filtreli', `&from=${day}&to=${day}`)).total).toBe(4)
    expect(body(await search('filtreli', '&from=2999-01-01')).total).toBe(0)
    expect(body(await search('filtreli', '&to=2000-01-01')).total).toBe(0)
    expect((await search('filtreli', '&from=01.01.2026')).statusCode).toBe(422)
  })

  it('sayfalama: offset ve limit sayfaları örtüşmez ve toplamı verir; sort=recent en yeni önce', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    for (let i = 1; i <= 5; i++) await w.issue(p.id, { title: `Sayfa sorgusu ${i}` })
    const page = async (extra: string) => body(await search('sayfa sorgusu', `&limit=2${extra}`))
    const p1 = await page('')
    const p2 = await page('&offset=2')
    const p3 = await page('&offset=4')
    expect([p1.total, p1.items.length, p2.items.length, p3.items.length]).toEqual([5, 2, 2, 1])
    const ids = [...p1.items, ...p2.items, ...p3.items].map((i: Json) => i.id)
    expect(new Set(ids).size).toBe(5)
    const recent = await page('&sort=recent')
    const dates = (recent.items as Json[]).map((i) => i.date as string)
    expect([...dates].sort().reverse()).toEqual(dates)
    expect((await search('x', '&offset=501')).statusCode).toBe(422)
    expect((await search('x', '&sort=bogus')).statusCode).toBe(422)
  })

  it('Türkçe: "kullanıcı" ve "kullanici", "İstanbul" ve "istanbul" birbirini bulur; başlık ve parça özgün yazımla vurgulanır', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    await w.issue(p.id, { title: 'İstanbul ofisi', body: 'Yeni kullanıcı kayıt ekranı' })
    for (const q of ['kullanici', 'kullanıcı', 'KULLANICI']) expect(keys(await search(q)), q).toEqual(['issue:SR-1'])
    for (const q of ['istanbul', 'İstanbul', 'ISTANBUL', 'İSTANBUL']) expect(keys(await search(q)), q).toEqual(['issue:SR-1'])
    const hit = body(await search('kullanici')).items[0]
    expect(hit.snippet).toBe('Yeni [[kullanıcı]] kayıt ekranı')
    expect(body(await search('istanbul')).items[0].titleMarked).toBe('[[İstanbul]] ofisi')
  })
})
