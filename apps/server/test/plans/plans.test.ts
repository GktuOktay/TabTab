import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from '../records/env.js'
import { renderBody, renderCustomerHtml } from '../../src/plans/export.js'

// WP-8: müşteri planı / teknik plan belge türleri, kalemler ve bağlar, müşteri özeti, statik HTML dışa aktarma.
// Kanarya: iç kayıtların başlığı ve metni hiçbir müşteri çıktısında (özet, HTML, müşteri görünümü API'si) görünmemeli.

const CANARY = 'KANARYA-ICERIK-9X'
let w: RecEnv
afterEach(async () => w?.close())

const idem = () => ({ 'idempotency-key': idemKey() })

/** Projeyi + kayıtları kurar: her türden bir müşteriye açık, bir iç (kanarya) kayıt. */
async function seed() {
  const p = await w.project('SR', { customerName: 'Acme' })
  const pr = await w.ceo('GET', `/projects/${p.id}`)
  expect((await w.ceoMatch('PATCH', `/projects/${p.id}/visibility`, etagOf(pr), { visibility: 'customer' })).statusCode).toBe(200)
  const vis = async (kind: string, rec: Json) => {
    const r = await w.ceoMatch('PATCH', `/${kind}/${rec.id}/visibility`, `W/"${rec.id}:${rec.rowVersion ?? 1}"`, { visibility: 'customer' })
    expect(r.statusCode, r.body).toBe(200)
  }
  const phaseOpen = body(await w.ceo('POST', '/phases', { body: { projectId: p.id, title: 'Aşama bir', start: '2026-01-01', end: '2026-03-01', customerSummary: 'Temel kurulum', visibility: 'customer' } }))
  const phaseSecret = body(await w.ceo('POST', '/phases', { body: { projectId: p.id, title: `${CANARY} faz`, start: '2026-02-01', end: '2026-04-01', customerSummary: `${CANARY} ozet` } }))
  const goal = body(await w.ceo('POST', '/goals', { body: { projectId: p.id, purpose: 'Müşteri amacı', objectives: ['Hızlı giriş'], successCriteria: ['Ölçüt 1'], visibility: 'customer' } }))
  const reqOpen = body(await w.ceo('POST', '/requirements', { body: { projectId: p.id, title: 'Giriş ekranı', acceptance: ['Şifreyle girilir'], visibility: 'customer' } }))
  const reqSecret = body(await w.ceo('POST', '/requirements', { body: { projectId: p.id, title: `${CANARY} ister`, acceptance: [`${CANARY} kabul`] } }))
  const delOpen = body(await w.ceo('POST', '/deliveries', { body: { projectId: p.id, title: 'İlk sürüm', version: '1.0.0', releaseNotes: 'Giriş geldi', repo: `org/${CANARY}`, visibility: 'customer' } }))
  const delSecret = body(await w.ceo('POST', '/deliveries', { body: { projectId: p.id, title: `${CANARY} teslim` } }))
  const riskOpen = body(await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'Takvim riski', probability: 4, impact: 4, mitigation: 'Ek kaynak', visibility: 'customer' } }))
  const riskSecret = body(await w.ceo('POST', '/risks', { body: { projectId: p.id, title: `${CANARY} risk`, probability: 3, impact: 3, mitigation: `${CANARY} önlem` } }))
  const issueOpen = await w.issue(p.id, { title: 'Giriş işi', visibility: 'customer' })
  const issueSecret = await w.issue(p.id, { title: `${CANARY} iş` })
  const decOpen = await w.decision(p.id)
  const decSecret = await w.decision(p.id)
  await vis('decisions', decOpen)
  return { p, phaseOpen, phaseSecret, goal, reqOpen, reqSecret, delOpen, delSecret, riskOpen, riskSecret, issueOpen, issueSecret, decOpen, decSecret }
}

describe('WP-8 plan belgeleri', () => {
  it('ensure iki belgeyi açar (idempotent); teknik plan internal ve müşteri planına bağlı; kopya ve müşteriye açma reddedilir; ajan açamaz', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const set = body(await w.ceo('POST', `/projects/${p.id}/plans:ensure`))
    expect(set).toMatchObject({ projectId: p.id, items: [] })
    expect(set.customerDocId).toBeTruthy()
    expect(set.technicalDocId).toBeTruthy()
    const cust = body(await w.ceo('GET', `/documents/${set.customerDocId}`))
    const tech = body(await w.ceo('GET', `/documents/${set.technicalDocId}`))
    expect([cust.kind, cust.visibility, tech.kind, tech.visibility]).toEqual(['musteri_plani', 'customer', 'teknik_plan', 'internal'])
    // teknik plan müşteri planına [[bağ]] ile bağlıdır (geri bağlantı)
    expect(tech.body).toContain(`[[${cust.key}]]`)
    const back = body(await w.ceo('GET', `/documents/${cust.id}/backlinks`))
    expect(JSON.stringify(back)).toContain(tech.key)

    // ikinci çağrı aynı belgeleri döner, yeni denetim satırı yazmaz
    const before = w.env.auditRows("action='createDoc' AND result='ok'").length
    const again = body(await w.ceo('POST', `/projects/${p.id}/plans:ensure`))
    expect([again.customerDocId, again.technicalDocId]).toEqual([set.customerDocId, set.technicalDocId])
    expect(w.env.auditRows("action='createDoc' AND result='ok'")).toHaveLength(before)

    // aynı türden ikinci belge ve teknik planı müşteriye açma reddedilir
    const dup = await w.ceo('POST', '/documents', { body: { projectId: p.id, title: 'Başka', kind: 'musteri_plani' }, headers: idem() })
    expect([dup.statusCode, problem(dup).errors?.[0]?.message]).toEqual([422, 'plan_exists'])
    const open = await w.ceoMatch('PATCH', `/documents/${tech.id}`, etagOf(await w.ceo('GET', `/documents/${tech.id}`)), { visibility: 'customer' })
    expect([open.statusCode, problem(open).errors?.[0]?.message]).toEqual([422, 'technical_plan_internal'])
    const mk = await w.ceo('POST', '/documents', { body: { projectId: p.id, title: 'x', kind: 'belge', visibility: 'customer' }, headers: idem() })
    expect(mk.statusCode).toBe(201)

    const a = await w.agent('writer', ['read', 'write:docs'])
    expect((await a.req('POST', `/projects/${p.id}/plans:ensure`, { headers: idem() })).statusCode).toBe(403)
  })
})

describe('WP-8 müşteri özeti ve dışa aktarma', () => {
  it('özet ve HTML yalnız müşteriye açık kayıtları içerir; kanarya (iç kayıt) hiçbir çıktıda yok', async () => {
    w = await recEnv()
    const s = await seed()
    const set = body(await w.ceo('POST', `/projects/${s.p.id}/plans:ensure`))
    // müşteri planı belgesinin gövdesi müşteriye gider; teknik plan gitmez
    const cust = await w.ceo('GET', `/documents/${set.customerDocId}`)
    const edit = await w.ceoMatch('PATCH', `/documents/${set.customerDocId}`, etagOf(cust), { body: '# Plan\n\n## Kapsam\n- Giriş ekranı\n\nMüşteri notu <script>alert(1)</script>' })
    expect(edit.statusCode, edit.body).toBe(200)
    const techDoc = await w.ceo('GET', `/documents/${set.technicalDocId}`)
    await w.ceoMatch('PATCH', `/documents/${set.technicalDocId}`, etagOf(techDoc), { body: `# Teknik\n\n${CANARY} teknik ayrıntı` })

    // kalemler: müşteriye açık iş + iç iş + faz + ister bağlanır
    const item = await w.ceo('POST', `/projects/${s.p.id}/plans/items`, {
      body: { title: 'Giriş ekranı teslimi', detail: 'Kullanıcılar giriş yapabilir', links: [{ type: 'issue', id: s.issueOpen.id }, { type: 'issue', id: s.issueSecret.id }, { type: 'phase', id: s.phaseOpen.id }, { type: 'requirement', id: s.reqOpen.id }, { type: 'phase', id: s.phaseSecret.id }] },
      headers: idem(),
    })
    expect(item.statusCode, item.body).toBe(201)

    // CEO (müşteri görünümü kapalı) planı görür: teknik bağlar işaretli
    const full = body(await w.ceo('GET', `/projects/${s.p.id}/plans`))
    expect(full.technicalDocId).toBe(set.technicalDocId)
    expect(full.items[0].links.map((l: Json) => [l.key, l.customerVisible])).toEqual(
      expect.arrayContaining([[s.issueSecret.key, false], [s.issueOpen.key, true], [s.phaseSecret.key, false]]),
    )

    // özet: çağıran CEO olsa da müşteri kapsamı
    const sumRes = await w.ceo('GET', `/projects/${s.p.id}/plans/customer-summary`)
    expect(sumRes.statusCode, sumRes.body).toBe(200)
    const sum = body(sumRes)
    expect(JSON.stringify(sum)).not.toContain(CANARY)
    expect(sum).toMatchObject({ projectCode: 'SR', customerName: 'Acme', goal: { purpose: 'Müşteri amacı', objectives: ['Hızlı giriş'], successCriteria: ['Ölçüt 1'] } })
    expect(sum.phases.map((f: Json) => f.title)).toEqual(['Aşama bir'])
    expect(sum.phases[0]).toMatchObject({ summary: 'Temel kurulum', late: true })
    expect(sum.requirements.map((r: Json) => r.title)).toEqual(['Giriş ekranı'])
    expect(sum.deliveries).toEqual([expect.objectContaining({ title: 'İlk sürüm', version: '1.0.0', releaseNotes: 'Giriş geldi' })])
    expect(sum.risks).toEqual([expect.objectContaining({ title: 'Takvim riski', level: 'high', mitigation: 'Ek kaynak' })])
    // karar: yalnız müşteri işaretli, neden metniyle
    expect(sum.decisions).toHaveLength(1)
    expect(sum.decisions[0]).toMatchObject({ key: s.decOpen.key, chosen: 'SQLite' })
    expect(sum.decisions[0].why).toContain('Bağlam')
    expect(JSON.stringify(sum)).not.toContain(s.decSecret.key)
    // kalem bağları: yalnız müşteriye açık hedefler
    expect(sum.items[0].links.map((l: Json) => l.key).sort()).toEqual([s.issueOpen.key, s.phaseOpen.key, s.reqOpen.key].sort())
    expect(sum.planBody).toContain('Giriş ekranı')

    // dışa aktarma: statik HTML, CSP, betik yok, kanarya yok
    const exp = await w.ceo('GET', `/projects/${s.p.id}/plans/customer-export?format=html`)
    expect(exp.statusCode, exp.body).toBe(200)
    expect(exp.headers['content-type']).toContain('text/html')
    expect(String(exp.headers['content-security-policy'])).toContain("default-src 'none'")
    expect(exp.headers['content-disposition']).toBeUndefined()
    const html = exp.body
    expect(html).not.toContain(CANARY)
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<[^>]*\son\w+=/i)
    expect(html).not.toMatch(/<[^>]*\s(src|href)=/i)
    expect(html).toContain('Aşama bir')
    expect(html).toContain('Giriş ekranı teslimi')
    expect(html).toContain('Neden:')
    // belge gövdesi (yazarken süzülmüş) müşteri notları olarak gelir
    expect(html).toContain('Müşteri notu')
    const dl = await w.ceo('GET', `/projects/${s.p.id}/plans/customer-export?download=1`)
    expect(String(dl.headers['content-disposition'])).toContain('attachment; filename="musteri-plani-sr.html"')
    // PDF sunucuda üretilmez: biçim reddedilir
    expect((await w.ceo('GET', `/projects/${s.p.id}/plans/customer-export?format=pdf`)).statusCode).toBe(422)
  })

  it('müşteri görünümü: teknik plan yok, bağlar süzülür, yazma yok; ajan özeti okuyabilir ama yazamaz; müşteriye kapalı proje 409', async () => {
    w = await recEnv()
    const s = await seed()
    const set = body(await w.ceo('POST', `/projects/${s.p.id}/plans:ensure`))
    const made = body(await w.ceo('POST', `/projects/${s.p.id}/plans/items`, { body: { title: 'Kalem', links: [{ type: 'issue', id: s.issueSecret.id }, { type: 'issue', id: s.issueOpen.id }] }, headers: idem() }))
    // yabancı projeden hedef bağlanamaz
    const q = await w.project('IA')
    const foreign = await w.issue(q.id, { title: 'Yabancı' })
    const bad = await w.ceo('POST', `/projects/${s.p.id}/plans/items`, { body: { title: 'x', links: [{ type: 'issue', id: foreign.id }] }, headers: idem() })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'validation_failed'])

    const a = await w.agent('reader', ['read'])
    const asAgent = await a.req('GET', `/projects/${s.p.id}/plans/customer-summary`)
    expect(asAgent.statusCode).toBe(200)
    expect(asAgent.body).not.toContain(CANARY)
    expect((await a.req('POST', `/projects/${s.p.id}/plans/items`, { body: { title: 'x' }, headers: idem() })).statusCode).toBe(403)

    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const view = body(await w.ceo('GET', `/projects/${s.p.id}/plans`))
    expect(view.technicalDocId).toBeNull()
    expect(view.customerDocId).toBe(set.customerDocId)
    expect(view.items[0].links.map((l: Json) => l.key)).toEqual([s.issueOpen.key])
    expect(JSON.stringify(view)).not.toContain(CANARY)
    expect((await w.ceo('POST', `/projects/${s.p.id}/plans/items`, { body: { title: 'x' }, headers: idem() })).statusCode).toBe(403)
    expect((await w.ceo('DELETE', `/plans/items/${made.id}`, { headers: idem() })).statusCode).toBe(403)
    const exp = await w.ceo('GET', `/projects/${s.p.id}/plans/customer-export`)
    expect(exp.statusCode).toBe(200)
    expect(exp.body).not.toContain(CANARY)
    await w.ceo('PUT', '/me/customer-view', { body: { on: false } })

    // müşteriye kapalı proje: özet ve dışa aktarma 409
    const closed = await w.project('CL')
    const r = await w.ceo('GET', `/projects/${closed.id}/plans/customer-summary`)
    expect([r.statusCode, problem(r).code]).toEqual([409, 'rule_violation'])
  })

  it('kalem güncelle (başlık, sıra, bağlar) ve sil; denetim satırı gövde taşımaz', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const i1 = await w.issue(p.id, { title: 'A' })
    const one = body(await w.ceo('POST', `/projects/${p.id}/plans/items`, { body: { title: 'Bir', detail: 'ayrıntı', links: [{ type: 'issue', id: i1.id }] }, headers: idem() }))
    const two = body(await w.ceo('POST', `/projects/${p.id}/plans/items`, { body: { title: 'İki' }, headers: idem() }))
    expect([one.position, two.position]).toEqual([0, 1])
    const up = await w.ceo('PATCH', `/plans/items/${two.id}`, { body: { title: 'İki yeni', links: [] }, headers: idem() })
    expect(up.statusCode, up.body).toBe(200)
    expect(body(up)).toMatchObject({ title: 'İki yeni', position: 1, rowVersion: 2, links: [] })
    expect((await w.ceo('PATCH', `/plans/items/${one.id}`, { body: { position: 5 }, headers: idem() })).statusCode).toBe(200)
    expect((await w.ceo('PATCH', `/plans/items/${one.id}`, { body: {}, headers: idem() })).statusCode).toBe(422)
    const list = body(await w.ceo('GET', `/projects/${p.id}/plans`))
    expect(list.items.map((x: Json) => x.title)).toEqual(['İki yeni', 'Bir'])
    expect((await w.ceo('DELETE', `/plans/items/${one.id}`, { headers: idem() })).statusCode).toBe(204)
    expect((await w.ceo('DELETE', `/plans/items/${one.id}`, { headers: idem() })).statusCode).toBe(404)
    expect(body(await w.ceo('GET', `/projects/${p.id}/plans`)).items).toHaveLength(1)
    for (const a of ['createPlanItem', 'updatePlanItem', 'deletePlanItem']) expect(w.env.auditRows(`action='${a}' AND result='ok'`)).toHaveLength(a === 'deletePlanItem' ? 1 : 2)
    expect(JSON.stringify(w.env.auditRows("action='createPlanItem'"))).not.toContain('ayrıntı')
  })
})

describe('WP-8 HTML üretimi (birim)', () => {
  const base = {
    projectId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', projectCode: 'XX', projectTitle: '<b>Proje</b>', customerName: 'A&B', generatedAt: '2026-05-01T10:00:00.000Z',
    goal: null, items: [], phases: [{ key: 'XX-F1', title: '"><img src=x onerror=alert(1)>', status: 'active' as const, start: '2026-01-01', end: '2026-02-01', progress: 40, summary: '', late: false }],
    requirements: [], deliveries: [], decisions: [], risks: [], planBody: '# Başlık\n- <i>madde</i>\n```\n<script>x</script>\n```\n[[BAG]] [metin](javascript:alert(1)) ![r](http://x/y.png)',
  }
  it('her metin kaçışlanır; betik, bağ ve dış kaynak yok', () => {
    const html = renderCustomerHtml(base)
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<img/i)
    expect(html).not.toMatch(/javascript:/i)
    expect(html).not.toMatch(/<[^>]*\s(src|href)=/i)
    expect(html).toContain('&lt;b&gt;Proje&lt;/b&gt;')
    expect(html).toContain('A&amp;B')
    expect(html).toContain('width:40%')
  })
  it('mini markdown: bağlantı ve görsel yalnız metin olur', () => {
    const out = renderBody(base.planBody)
    expect(out).toContain('<h3>Başlık</h3>')
    expect(out).toContain('&lt;i&gt;madde&lt;/i&gt;')
    expect(out).toContain('BAG')
    expect(out).not.toMatch(/<[^>]*\s(href|src)=|<img/i)
  })
})
