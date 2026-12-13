import { afterEach, describe, expect, it } from 'vitest'
import { Scope } from '../../src/core/scope.js'
import { KEY_LOOKUP_SQL } from '../../src/docs/repo.js'
import { b3Env, body, etagOf, type B3Env } from './env.js'

// spec-0019 CB-7/CB-8: GET /documents/:id/links, belgenin güncel gövdesindeki [[bağ]]'ların görünür hedefleri.
let w: B3Env
afterEach(async () => w?.close())

type Item = { target: string; kind: 'doc' | 'issue' | 'spec'; id: string; key: string; title: string }
const links = async (who: { req: B3Env['ceo'] } | 'ceo', id: string): Promise<{ status: number; items: Item[]; raw: string }> => {
  const r = who === 'ceo' ? await w.ceo('GET', `/documents/${id}/links`) : await who.req('GET', `/documents/${id}/links`)
  return { status: r.statusCode, items: r.statusCode === 200 ? body<{ items: Item[] }>(r).items : [], raw: r.body }
}
const archive = (projectId: string) => w.env.db.prepare("UPDATE project SET status='archived', archived_at='2026-01-01T00:00:00.000Z' WHERE id=?").run(projectId)

describe('belge bağları: anahtar önce', () => {
  it('belge, iş ve spec anahtarı; büyük/küçük harf; diğer görünür proje; kod çiti ve çözülemeyen yok; sıra ilk geçişe göre', async () => {
    w = await b3Env()
    const a = await w.project('AA')
    const b = await w.project('BB')
    const docB = await w.doc(b.id, { title: 'B belgesi' })
    const issB = await w.issue(b.id, { title: 'B işi' })
    const sp = (await w.spec(a.id)).spec
    const src = await w.doc(a.id, { title: 'Kaynak', body: `[[${issB.key.toLowerCase()}]] [[${docB.key}|etiket]] [[${sp.key}]] [[yok-1]]\n\`\`\`\n[[${docB.key}]]\n\`\`\`\n[[${issB.key}]]` })
    const r = await links('ceo', src.id)
    expect(r.status).toBe(200)
    expect(r.items.map((i) => [i.target, i.kind, i.id, i.key, i.title])).toEqual([
      [issB.key.toLowerCase(), 'issue', issB.id, issB.key, 'B işi'],
      [docB.key.toLowerCase(), 'doc', docB.id, docB.key, 'B belgesi'],
      [sp.key.toLowerCase(), 'spec', sp.id, sp.key, sp.title],
    ])
    // anahtarla da okunur; markdown olmayan belge: boş
    expect((await links('ceo', src.key)).items).toHaveLength(3)
    const tip = await w.doc(a.id, { title: 'Tiptap', format: 'tiptap', body: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `[[${docB.key}]]` }] }] }) })
    expect(await links('ceo', tip.id)).toMatchObject({ status: 200, items: [] })
    expect((await links('ceo', '01ARZ3NDEKTSV4RRFFQ69G5FAV')).status).toBe(404)
  })

  it('güncel gövde kullanılır (yeni sürüm bağı kaldırır)', async () => {
    w = await b3Env()
    const p = await w.project('AA')
    const t = await w.doc(p.id, { title: 'Hedef' })
    const s = await w.doc(p.id, { title: 'Kaynak', body: `[[${t.key}]]` })
    expect((await links('ceo', s.id)).items).toHaveLength(1)
    const g = await w.ceo('GET', `/documents/${s.id}`)
    expect((await w.ceoMatch('PATCH', `/documents/${s.id}`, etagOf(g), { body: 'bağ yok' })).statusCode).toBe(200)
    expect((await links('ceo', s.id)).items).toEqual([])
  })

  it('Türkçe I/ı: anahtar ham metinde ASCII büyük/küçük harfsiz, web ile aynı normLink de kabul', async () => {
    w = await b3Env()
    const p = await w.project('KIM')
    const i1 = await w.issue(p.id, { title: 'Kımıl' })
    const s = await w.doc(p.id, { title: 'Kaynak', body: `[[${i1.key}]] [[kim-1]] [[kım-1]] [[KİM-1]]` })
    const r = await links('ceo', s.id)
    // [[KIM-1]] -> kım-1, [[kim-1]] -> kim-1 (KİM-1 de kim-1'e iner, yinelenir); ikisi de aynı işe çözülür
    expect(r.items.map((i) => [i.target, i.key])).toEqual([['kım-1', i1.key], ['kim-1', i1.key]])
  })
})

describe('belge bağları: başlık yalnız kendi projesinde', () => {
  it('başlık kendi projede çözülür, başka projede çözülmez; aynı başlıkta sıra belge, iş, spec; en yeni önce', async () => {
    w = await b3Env()
    const a = await w.project('AA')
    const b = await w.project('BB')
    await w.doc(b.id, { title: 'Dış başlık' })
    const iss = await w.issue(a.id, { title: 'Ortak Başlık' })
    const old = await w.doc(a.id, { title: 'ortak  başlık' })
    const fresh = await w.doc(a.id, { title: 'Ortak Başlık' })
    w.env.db.prepare('UPDATE document SET updated_at=? WHERE id=?').run('2020-01-01T00:00:00.000Z', old.id)
    const src = await w.doc(a.id, { title: 'Kaynak', body: '[[ortak başlık]] [[Dış Başlık]] [[Olmayan]]' })
    const r = await links('ceo', src.id)
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ target: 'ortak başlık', kind: 'doc', id: fresh.id, title: 'Ortak Başlık' })
    expect(iss.id).not.toBe(r.items[0]!.id)
    // belge yoksa iş
    w.env.db.prepare('UPDATE document SET archived_at=? WHERE id IN (?,?)').run('2026-01-01T00:00:00.000Z', old.id, fresh.id)
    expect((await links('ceo', src.id)).items[0]).toMatchObject({ kind: 'issue', id: iss.id })
  })

  it('anahtar başlığı yener', async () => {
    w = await b3Env()
    const a = await w.project('AA')
    const t = await w.doc(a.id, { title: 'Hedef' })
    await w.doc(a.id, { title: t.key })
    const src = await w.doc(a.id, { title: 'Kaynak', body: `[[${t.key}]]` })
    expect((await links('ceo', src.id)).items[0]).toMatchObject({ id: t.id })
  })
})

describe('belge bağları: görünürlük sunucuda', () => {
  it('ajan: belirteç dışı proje yok; arşivli proje hedefi yok; müşteri görünümü: iç kayıt yok ve gizli ile yok aynı yanıt', async () => {
    w = await b3Env()
    const a = await w.project('AA', { visibility: 'customer' })
    const b = await w.project('BB')
    const arc = await w.project('CC')
    const pubI = await w.issue(a.id, { title: 'Açık iş', visibility: 'customer' })
    const intI = await w.issue(a.id, { title: 'İç iş' })
    const intD = await w.doc(a.id, { title: 'İç belge' })
    const otherI = await w.issue(b.id, { title: 'B işi' })
    const arcI = await w.issue(arc.id, { title: 'Arşivli işi' })
    archive(arc.id)
    const body0 = `[[${pubI.key}]] [[${intI.key}]] [[${intD.key}]] [[${otherI.key}]] [[${arcI.key}]] [[İç belge]] [[AA-999]]`
    const src = await w.doc(a.id, { title: 'Kaynak', visibility: 'customer', body: body0 })
    expect((await links('ceo', src.id)).items.map((i) => i.key).sort()).toEqual([intD.key, intD.key, intI.key, otherI.key, pubI.key].sort())

    const narrow = await w.agent('narrow', ['read'], ['AA'])
    expect((await links(narrow, src.id)).items.map((i) => i.key).sort()).toEqual([intD.key, intD.key, intI.key, pubI.key].sort())
    const other = await w.agent('other', ['read'], ['BB'])
    expect((await links(other, src.id)).status).toBe(404)

    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    const cust = await links('ceo', src.id)
    expect(cust.items.map((i) => i.key)).toEqual([pubI.key])
    for (const hidden of [intI.key, intD.key, otherI.key, arcI.key, 'İç belge', 'AA-999']) expect(cust.raw).not.toContain(hidden)
    // iç belge (müşteri görünümünde 404)
    const intSrc = await w.env.db.prepare('SELECT id FROM document WHERE id=?').get(intD.id)
    expect(intSrc).toBeTruthy()
    expect((await links('ceo', intD.id)).status).toBe(404)
  })

  it('arşivli projedeki belgeyi CEO açar: diğer projenin anahtarı çözülür, aynı projenin kardeşi düz metin', async () => {
    w = await b3Env()
    const a = await w.project('AA')
    const b = await w.project('BB')
    const sib = await w.issue(a.id, { title: 'Kardeş' })
    const sibDoc = await w.doc(a.id, { title: 'Kardeş belge' })
    const tgt = await w.issue(b.id, { title: 'Dış iş' })
    const src = await w.doc(a.id, { title: 'Kaynak', body: `[[${sib.key}]] [[Kardeş belge]] [[${sibDoc.key}]] [[${tgt.key}]]` })
    archive(a.id)
    const r = await links('ceo', src.id)
    expect(r.status).toBe(200)
    expect(r.items.map((i) => i.key)).toEqual([tgt.key])
    const ag = await w.agent('a1', ['read'])
    expect((await links(ag, src.id)).status).toBe(404)
  })
})

describe('belge bağları: sorgu planı', () => {
  it('anahtar sorguları (project_id,key) indeksini kullanır; issue tam taranmaz', async () => {
    w = await b3Env()
    const scope = Scope.of({ kind: 'ceo' })
    for (const table of ['issue', 'document', 'spec'] as const) {
      const alias = table[0]!
      const wh = scope.where({ project: `${alias}.project_id`, visibility: `${alias}.visibility` })
      const plan = (w.env.db.prepare(`EXPLAIN QUERY PLAN ${KEY_LOOKUP_SQL(table, wh.sql)}`).all(...(table === 'spec' ? ['spec-0001'] : ['AA', 'AA-1']), ...wh.params) as Array<{ detail: string }>).map((x) => x.detail)
      const mine = plan.filter((d) => new RegExp(`(SCAN|SEARCH) ${alias}\\b`).test(d))
      expect(mine.length, plan.join(' | ')).toBeGreaterThan(0)
      for (const d of mine) expect(d, plan.join(' | ')).toMatch(/^SEARCH \w+ USING (COVERING )?INDEX \w+_(project_)?key_uq/)
    }
  })
})
