import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from '../records/env.js'

let w: RecEnv
afterEach(async () => w?.close())

const idem = () => ({ 'idempotency-key': idemKey() })
const patch = (path: string, etag: string, b: unknown) => w.ceoMatch('PATCH', path, etag, b)

describe('WP-3 ister (requirement)', () => {
  it('CEO ve ajan açar (SR-R<n>, internal), hedefe bağlanır, durum makinesi, orphan süzgeci, sayfalama + sıralama', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('analyst', ['read', 'write:questions'])
    const goal = body(await w.ceo('POST', '/goals', { body: { projectId: p.id, purpose: 'Amaç', objectives: ['Hedef 1', 'Hedef 2'], principles: ['İlke'], successCriteria: ['Ölçüt'] } }))
    expect(goal).toMatchObject({ key: 'SR-G1', objectives: ['Hedef 1', 'Hedef 2'] })

    const r1 = await a.req('POST', '/requirements', { body: { projectId: p.id, title: 'Giriş', acceptance: ['a', 'b'], goalId: goal.id, objectiveId: 1 }, headers: idem() })
    expect(r1.statusCode, r1.body).toBe(201)
    expect(body(r1)).toMatchObject({ key: 'SR-R1', status: 'new', visibility: 'internal', goalId: goal.id, objectiveId: 1, requestedBy: 'analyst', acceptance: ['a', 'b'] })
    expect(etagOf(r1)).toMatch(/:1"$/)
    // ajan idempotency anahtarı olmadan açamaz
    expect((await a.req('POST', '/requirements', { body: { projectId: p.id, title: 'x' } })).statusCode).toBe(428)
    const r2 = body(await w.ceo('POST', '/requirements', { body: { projectId: p.id, title: 'Bağsız' } }))
    expect(r2.goalId).toBeNull()

    // hedef sırası amaçtaki hedef sayısını aşamaz; hedefsiz sıra olmaz
    const bad = await w.ceo('POST', '/requirements', { body: { projectId: p.id, title: 'Kötü', goalId: goal.id, objectiveId: 5 } })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'validation_failed'])
    expect((await w.ceo('POST', '/requirements', { body: { projectId: p.id, title: 'Kötü', objectiveId: 0 } })).statusCode).toBe(422)

    const orphans = body(await w.ceo('GET', '/requirements?f.orphan=true'))
    expect(orphans.items.map((r: Json) => r.key)).toEqual(['SR-R2'])

    // durum makinesi: new -> delivered olmaz; delivered teslim ister
    const g2 = await w.ceo('GET', `/requirements/${r2.id}`)
    const skip = await patch(`/requirements/${r2.id}`, etagOf(g2), { status: 'delivered' })
    expect([skip.statusCode, problem(skip).code, problem(skip).subcode]).toEqual([409, 'rule_violation', 'wrong_stage'])
    const planned = await patch(`/requirements/${r2.id}`, etagOf(g2), { status: 'planned' })
    expect(planned.statusCode, planned.body).toBe(200)
    expect(etagOf(planned)).toMatch(/:2"$/)
    // eski ETag ile ikinci yazma 412
    expect((await patch(`/requirements/${r2.id}`, etagOf(g2), { title: 'Yeni' })).statusCode).toBe(412)
    // ajan alanı güncelleyebilir; CEO kararı olan durum (rejected) yasak
    const agentOk = await a.req('PATCH', `/requirements/${r2.id}`, { body: { acceptance: ['Ajan ölçütü'] }, headers: { 'if-match': etagOf(planned) } })
    expect(agentOk.statusCode, agentOk.body).toBe(200)
    const forb = await a.req('PATCH', `/requirements/${r2.id}`, { body: { status: 'rejected' }, headers: { 'if-match': etagOf(agentOk) } })
    expect([forb.statusCode, problem(forb).code]).toEqual([403, 'agent_not_allowed'])

    const page1 = body(await w.ceo('GET', '/requirements?limit=2&sort=created:asc'))
    expect(page1.items.map((r: Json) => r.key)).toEqual(['SR-R1', 'SR-R2'])
    expect(page1.total).toBe(2)
    const byStatus = body(await w.ceo('GET', '/requirements?f.status=planned'))
    expect(byStatus.items.map((r: Json) => r.key)).toEqual(['SR-R2'])
    expect((await w.ceo('GET', '/requirements?sort=bogus:asc')).statusCode).toBe(422)
    expect((await w.ceo('GET', '/requirements?cursor=!!')).statusCode).toBe(400)
    // denetim: yazma başına bir ok satırı, gövde yok
    expect(w.env.auditRows("action='createRequirement' AND result='ok'")).toHaveLength(2)
  })

  it('teslim edilince ona bağlı isterler teslim edilmiş olur; amaç hedefi kısaltılırken bağlı sıra korunur', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const issue = await w.issue(p.id)
    const goal = body(await w.ceo('POST', '/goals', { body: { projectId: p.id, objectives: ['A', 'B'] } }))
    const req = body(await w.ceo('POST', '/requirements', { body: { projectId: p.id, title: 'İs', goalId: goal.id, objectiveId: 1 } }))
    const del = body(await w.ceo('POST', '/deliveries', { body: { projectId: p.id, title: 'v1', version: '1.0.0', ci: 'passed', issueIds: [issue.id] } }))
    // isteri teslime bağla ve ilerlet
    let cur = await w.ceo('GET', `/requirements/${req.id}`)
    cur = await patch(`/requirements/${req.id}`, etagOf(cur), { status: 'planned', deliveryId: del.id })
    cur = await patch(`/requirements/${req.id}`, etagOf(cur), { status: 'in_progress' })
    expect(cur.statusCode, cur.body).toBe(200)
    // hedef sayısı 1'e inemez (ister 2. hedefe bağlı)
    const g = await w.ceo('GET', `/goals/${goal.id}`)
    const short = await patch(`/goals/${goal.id}`, etagOf(g), { objectives: ['A'] })
    expect([short.statusCode, problem(short).code]).toEqual([422, 'validation_failed'])
    // teslim: planned -> delivered olmaz; in_review -> delivered olur ve isteri etkiler
    let d = await w.ceo('GET', `/deliveries/${del.id}`)
    const direct = await patch(`/deliveries/${del.id}`, etagOf(d), { status: 'delivered' })
    expect([direct.statusCode, problem(direct).subcode]).toEqual([409, 'wrong_stage'])
    d = await patch(`/deliveries/${del.id}`, etagOf(d), { status: 'in_review' })
    d = await patch(`/deliveries/${del.id}`, etagOf(d), { status: 'delivered' })
    expect(d.statusCode, d.body).toBe(200)
    expect(body(await w.ceo('GET', `/requirements/${req.id}`)).status).toBe('delivered')
  })
})

describe('WP-3 risk', () => {
  it('ölçek 1-5, durum kuralı, priority sıralaması, ajan açar ve günceller ama accepted yasak', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('qa', ['read', 'write:issues'])
    const hi = body(await a.req('POST', '/risks', { body: { projectId: p.id, title: 'Yüksek', probability: 5, impact: 4, mitigation: 'Önlem' }, headers: idem() }))
    expect(hi).toMatchObject({ key: 'SR-RK1', status: 'open', visibility: 'internal', ownerId: null })
    const lo = body(await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'Düşük', probability: 1, impact: 2, ownerId: 'ceo' } }))
    const bad = await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'x', probability: 6, impact: 1 } })
    expect(bad.statusCode).toBe(422)
    const byPrio = body(await w.ceo('GET', '/risks?sort=priority:desc'))
    expect(byPrio.items.map((r: Json) => r.key)).toEqual(['SR-RK1', 'SR-RK2'])
    const asc = body(await w.ceo('GET', '/risks?sort=priority:asc'))
    expect(asc.items.map((r: Json) => r.key)).toEqual(['SR-RK2', 'SR-RK1'])
    // kapalı risk önce açılır
    let r = await w.ceo('GET', `/risks/${lo.id}`)
    r = await patch(`/risks/${lo.id}`, etagOf(r), { status: 'closed' })
    const jump = await patch(`/risks/${lo.id}`, etagOf(r), { status: 'mitigating' })
    expect([jump.statusCode, problem(jump).subcode]).toEqual([409, 'wrong_stage'])
    expect((await patch(`/risks/${lo.id}`, etagOf(r), { status: 'open', probability: 3 })).statusCode).toBe(200)
    const forb = await a.req('PATCH', `/risks/${hi.id}`, { body: { status: 'accepted' }, headers: { 'if-match': `W/"${hi.id}:1"` } })
    expect(forb.statusCode).toBe(403)
    // proje süzgeci: bilinmeyen proje boş küme
    expect(body(await w.ceo('GET', '/risks?project=ZZ')).total).toBe(0)
    expect(body(await w.ceo('GET', '/risks?project=SR')).total).toBe(2)
  })

  it('müşteri görünümü: yalnız customer görünürlüklü risk; sahip gizli; görünürlük ucu çalışır', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = body(await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'İç', probability: 3, impact: 3, ownerId: 'ceo' } }))
    const b = body(await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'Müşteri', probability: 2, impact: 2, ownerId: 'ceo', visibility: 'customer' } }))
    // proje müşteriye açık olmalı
    const pr = await w.ceo('GET', `/projects/${p.id}`)
    expect((await w.ceoMatch('PATCH', `/projects/${p.id}/visibility`, etagOf(pr), { visibility: 'customer' })).statusCode).toBe(200)
    const v = await w.ceoMatch('PATCH', `/risks/${a.id}/visibility`, `W/"${a.id}:1"`, { visibility: 'customer' })
    expect(v.statusCode, v.body).toBe(200)
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const list = body(await w.ceo('GET', '/risks'))
    expect(list.items.map((r: Json) => r.key).sort()).toEqual(['SR-RK1', 'SR-RK2'])
    expect(list.items.every((r: Json) => r.ownerId === null)).toBe(true)
    // müşteri görünümünde yazma yok
    expect((await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'x', probability: 1, impact: 1 } })).statusCode).toBe(403)
    void b
  })
})

describe('WP-3 teslim', () => {
  it('işler aynı projeden olmalı; müşteri görünümünde repo/PR/CI boş; CI geçmeden teslim edilmez; kapsam', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const i = await w.issue(p.id)
    const other = await w.issue(q.id)
    const a = await w.agent('dev', ['read', 'write:issues'], ['SR'])
    const bad = await a.req('POST', '/deliveries', { body: { projectId: p.id, title: 'x', issueIds: [other.id] }, headers: idem() })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'validation_failed'])
    const r = await a.req('POST', '/deliveries', { body: { projectId: p.id, title: 'v1', repo: 'org/app', pr: '#12', ci: 'running', version: '1.0.0', releaseNotes: 'Notlar', issueIds: [i.id] }, headers: idem() })
    expect(r.statusCode, r.body).toBe(201)
    const d = body(r)
    expect(d).toMatchObject({ key: 'SR-TS1', status: 'planned', ci: 'running', pr: '#12', version: '1.0.0', issueIds: [i.id] })
    // ajan kapsamı dışı proje: 404
    expect((await a.req('POST', '/deliveries', { body: { projectId: q.id, title: 'x' }, headers: idem() })).statusCode).toBe(404)
    // CI çalışırken teslim edilmez
    let g = await w.ceo('GET', `/deliveries/${d.id}`)
    g = await patch(`/deliveries/${d.id}`, etagOf(g), { status: 'in_review' })
    const early = await patch(`/deliveries/${d.id}`, etagOf(g), { status: 'delivered' })
    expect([early.statusCode, problem(early).subcode]).toEqual([409, 'wrong_stage'])
    g = await patch(`/deliveries/${d.id}`, etagOf(g), { ci: 'passed', status: 'delivered' })
    expect(g.statusCode, g.body).toBe(200)
    // işleri değiştirme: bağlı iş kümesi değiştirilir
    const g2 = await w.ceo('GET', `/deliveries/${d.id}`)
    expect(body(g2).issueIds).toEqual([i.id])
    // müşteri görünümü: yalnız müşteriye açık teslim; teknik alanlar sade
    const pr = await w.ceo('GET', `/projects/${p.id}`)
    await w.ceoMatch('PATCH', `/projects/${p.id}/visibility`, etagOf(pr), { visibility: 'customer' })
    await w.ceoMatch('PATCH', `/deliveries/${d.id}/visibility`, etagOf(g2), { visibility: 'customer' })
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const list = body(await w.ceo('GET', '/deliveries'))
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ repo: '', pr: null, ci: 'none', version: '1.0.0', releaseNotes: 'Notlar' })
  })
})

describe('WP-3 rapor', () => {
  it('ajan yazar (okunmadı, internal), CEO okundu işaretler (idempotent); ajan işaretleyemez; gizli karakter reddi; yazar süzgeci', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('writer', ['read', 'write:docs'])
    const r = await a.req('POST', '/reports', { body: { projectId: p.id, title: 'Haftalık', body: '# Özet\n\nİyi gidiyor', attachments: ['ci.log'] }, headers: idem() })
    expect(r.statusCode, r.body).toBe(201)
    const rep = body(r)
    expect(rep).toMatchObject({ key: 'SR-RP1', status: 'unread', authorId: 'writer', visibility: 'internal', attachments: ['ci.log'] })
    const hidden = await a.req('POST', '/reports', { body: { projectId: p.id, title: 'Gizli‮title', body: 'x' }, headers: idem() })
    expect([hidden.statusCode, problem(hidden).code]).toEqual([422, 'hidden_characters'])
    const forb = await a.req('POST', `/reports/${rep.id}:mark-read`, { headers: { 'if-match': etagOf(r) } })
    expect([forb.statusCode, problem(forb).code]).toEqual([403, 'agent_not_allowed'])
    const read = await w.ceoMatch('POST', `/reports/${rep.id}:mark-read`, etagOf(r))
    expect(read.statusCode, read.body).toBe(200)
    expect(body(read).status).toBe('read')
    const again = await w.ceoMatch('POST', `/reports/${rep.id}:mark-read`, etagOf(read))
    expect(again.statusCode).toBe(200)
    expect(etagOf(again)).toBe(etagOf(read))
    expect(body(await w.ceo('GET', '/reports?f.status=unread')).total).toBe(0)
    expect(body(await w.ceo('GET', '/reports?f.author=writer')).total).toBe(1)
    // tarih aralığı süzgeci
    expect(body(await w.ceo('GET', '/reports?from=2999-01-01')).total).toBe(0)
  })
})

describe('WP-3 faz, iş paketi, amaç', () => {
  it('faz: tarih ve durum kuralları, tek etkin faz, ilerleme; ajan 403', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('phase-bot', ['read', 'write:issues'])
    expect((await a.req('POST', '/phases', { body: { projectId: p.id, title: 'F2', start: '2026-02-01', end: '2026-03-01' }, headers: idem() })).statusCode).toBe(403)
    expect((await w.ceo('POST', '/phases', { body: { projectId: p.id, title: 'F2', start: '2026-03-01', end: '2026-02-01' } })).statusCode).toBe(422)
    const f2 = body(await w.ceo('POST', '/phases', { body: { projectId: p.id, title: 'Faz 2', start: '2026-02-01', end: '2026-03-01' } }))
    expect(f2).toMatchObject({ key: 'SR-F2', status: 'planned', progress: 0 })
    let g = await w.ceo('GET', `/phases/${f2.id}`)
    const skip = await patch(`/phases/${f2.id}`, etagOf(g), { status: 'done' })
    expect([skip.statusCode, problem(skip).subcode]).toEqual([409, 'wrong_stage'])
    g = await patch(`/phases/${f2.id}`, etagOf(g), { status: 'active' })
    expect(g.statusCode, g.body).toBe(200)
    // eski faz (ilk) etkin değildir; proje işaretçisi yeni faza geçti
    const proj = body(await w.ceo('GET', `/projects/${p.id}`))
    expect(proj.activePhaseId).toBe(f2.id)
    const phases = body(await w.ceo('GET', '/phases?project=SR&sort=start:asc'))
    expect(phases.items.map((f: Json) => [f.key, f.status])).toEqual([['SR-F1', 'planned'], ['SR-F2', 'active']])
    g = await patch(`/phases/${f2.id}`, etagOf(g), { status: 'done' })
    expect(body(g)).toMatchObject({ status: 'done', progress: 100 })
    const reopen = await patch(`/phases/${f2.id}`, etagOf(g), { status: 'active' })
    expect(reopen.statusCode).toBe(409)
  })

  it('iş paketi: oluştur, durdur, faz bağı; amaç projede tek', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const wp = body(await w.ceo('POST', '/work-packages', { body: { projectId: p.id, title: 'Ödeme', phaseId: p.activePhaseId } }))
    expect(wp).toMatchObject({ key: 'SR-W1', status: 'planned', paused: false, phaseId: p.activePhaseId })
    const g = await w.ceo('GET', `/work-packages/${wp.id}`)
    const paused = await patch(`/work-packages/${wp.id}`, etagOf(g), { paused: true })
    expect(body(paused).paused).toBe(true)
    expect((await w.ceo('POST', '/work-packages', { body: { projectId: p.id, title: 'x', phaseId: '01HZZZZZZZZZZZZZZZZZZZZZZZ' } })).statusCode).toBe(422)
    expect((await w.ceo('POST', '/goals', { body: { projectId: p.id, purpose: 'a' } })).statusCode).toBe(201)
    const dup = await w.ceo('POST', '/goals', { body: { projectId: p.id, purpose: 'b' } })
    expect([dup.statusCode, problem(dup).code]).toEqual([409, 'rule_violation'])
    expect(body(await w.ceo('GET', '/goals?project=SR')).total).toBe(1)
  })
})
