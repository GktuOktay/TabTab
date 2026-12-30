import { afterEach, describe, expect, it } from 'vitest'
import { Issue as IssueSchema } from '@tabtab/api-contract'
import type { Principal } from '@tabtab/domain'
import type { LightMyRequestResponse } from 'fastify'
import { asSystem } from '../helpers.js'
import { body, etagOf, idemKey, problem, workEnv, type Agent, type Issue, type Project, type WorkEnv } from './env.js'

let w: WorkEnv
afterEach(async () => w?.close())

const NOW = '2026-11-18T10:00:00.000Z'
const count = (table: string, where = '1=1'): number => (w.env.db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${where}`).get() as { c: number }).c
const hdr = (r: { headers: Record<string, unknown> }, h: string): string | undefined => (typeof r.headers[h] === 'string' ? (r.headers[h] as string) : undefined)
const state = (p: Project, slug: string): string => p.states.find((s) => s.slug === slug)!.id

let specN = 0
/** Spec satırı (spec servisi T-19'da): imzalı ya da imzasız. Dönüş: id ve anahtar. */
function mkSpec(projectId: string, signed: boolean): { id: string; key: string } {
  specN++
  const id = `0${specN}`.padStart(26, 'S')
  const key = `spec-000${specN}`
  const db = w.env.db
  db.prepare("INSERT INTO spec (id, key, project_id, title, lane, created_by, author, created_at, updated_at) VALUES (?, ?, ?, 'Spec', 2, 'ceo', 'ceo', ?, ?)").run(id, key, projectId, NOW, NOW)
  db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, author, created_at) VALUES (?, 1, '0.1', 'g', 'h1', 'ceo', ?)").run(id, NOW)
  if (signed) sign(id)
  return { id, key }
}
function sign(specId: string): void {
  const cred = (w.env.db.prepare('SELECT id FROM webauthn_credential LIMIT 1').get() as { id: string }).id
  w.env.db.prepare("INSERT INTO signature (id, spec_id, version_n, body_hash, credential_id, authenticator_data, client_data_json, sig, nonce, rp_id, origin, at) VALUES (?, ?, 1, 'h1', ?, x'00', x'00', x'00', ?, 'r', 'o', ?)").run(`SIG${Math.random()}`, specId, cred, `n${Math.random()}`, NOW)
}
const revoke = (specId: string): void => void w.env.db.prepare("UPDATE signature SET revoked_at = ?, revoked_reason = 'revize' WHERE spec_id = ?").run(NOW, specId)

describe('T-17 oluşturma (K-3, K-13)', () => {
  it('201 Issue: anahtar SR-n, varsayılan backlog, domain adlarıyla yanıt, ETag, etkinlik `created`, tek denetim satırı', async () => {
    w = await workEnv()
    const p = await w.project()
    const r = await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'İlk iş', body: 'açıklama', priority: 'high', estimate: 3, due: '2026-03-01', assignee: 'ceo' } })
    expect(r.statusCode).toBe(201)
    const i = body(r)
    expect(i).toMatchObject({ key: 'SR-1', sequence: 1, title: 'İlk iş', description: 'açıklama', status: 'backlog', stateId: state(p, 'backlog'), priority: 'high', estimate: 3, dueDate: '2026-03-01', assignees: ['ceo'], labelIds: [], cycleId: null, moduleId: null, parentId: null, paused: false, archived: false, rowVersion: 1, projectId: p.id, visibility: 'internal', specRef: null, blockedBySpecId: null, blockedBy: [], relations: [], comments: [] })
    expect(i.activity).toMatchObject([{ kind: 'created', actor: 'ceo' }])
    expect(etagOf(r)).toBe(`W/"${i.id}:1"`)
    expect(hdr(r, 'x-audit-id')).toBe(w.env.auditRows("action='createIssue'")[0]!.id)
    expect((await w.issue(p.id)).key).toBe('SR-2')
    expect(count('audit_event', "action='createIssue' AND result='ok'")).toBe(2)
  })

  it('alanlar: etiket, cycle, modül, ebeveyn; durum seçimi; aynı proje doğrulaması (K-13), yetim anahtar yok', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const cy = body(await w.ceo('POST', '/cycles', { body: { projectId: p.id, name: 'C', start: '2026-02-01', end: '2026-02-07' } }))
    const md = body(await w.ceo('POST', '/modules', { body: { projectId: p.id, name: 'M', start: '2026-02-01', end: '2026-02-07' } }))
    const parent = await w.issue(p.id)
    const lab = p.labels[0]!
    const ok = await w.issue(p.id, { title: 'çocuk', status: 'todo', labels: [lab.id], cycleId: cy.id, moduleIds: [md.id], parentId: parent.id })
    const got = body(await w.ceo('GET', `/issues/${ok.id}`))
    expect(got).toMatchObject({ status: 'todo', stateId: state(p, 'todo'), labelIds: [lab.id], cycleId: cy.id, moduleId: md.id, parentId: parent.id })

    const otherCycle = body(await w.ceo('POST', '/cycles', { body: { projectId: q.id, name: 'C', start: '2026-02-01', end: '2026-02-07' } }))
    const otherParent = await w.issue(q.id)
    const bad = await w.ceo('POST', '/issues', {
      body: { projectId: p.id, title: 'x', labels: [q.labels[0]!.id], cycleId: otherCycle.id, moduleIds: ['01J9Z3K8M6Q4W2T7V5X1B0C8DE'], parentId: otherParent.id, specRef: 'spec-9999', assignee: 'yok-ajan' },
    })
    expect(bad.statusCode).toBe(422)
    expect(problem(bad).errors!.map((e) => `${e.path}:${e.message}`).sort()).toEqual(['assignee:not_found', 'cycleId:not_found', 'labels:not_found', 'moduleIds:not_found', 'parentId:other_project', 'specRef:not_found'])
    const denied = w.env.auditRows("action='createIssue' AND result='denied'")
    expect(denied).toHaveLength(1)
    expect(JSON.parse(denied[0]!.payload_json).fields.map((f: { path: string }) => f.path).sort()).toEqual(['assignee', 'cycleId', 'labels', 'moduleIds', 'parentId', 'specRef'])
    expect((await w.ceo('POST', '/issues', { body: { projectId: p.id, title: '   ' } })).statusCode).toBe(422)
    expect((await w.ceo('POST', '/issues', { body: { projectId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', title: 'x' } })).statusCode).toBe(404)
    expect((await w.issue(p.id)).key).toBe('SR-3') // 422 numara tüketmedi
  })

  it('ajan oluşturur: Idempotency-Key zorunlu, created_by ajan, denetimde aktör ve token; visibility alanı 403; kapsam yoksa 403', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.agent('backend-engineer', ['read', 'write:issues'])
    const r = await a.req('POST', '/issues', { body: { projectId: p.id, title: 'ajan işi', assignee: 'backend-engineer' }, headers: { 'idempotency-key': idemKey() } })
    expect(r.statusCode).toBe(201)
    expect(body(r).activity[0]).toMatchObject({ actor: 'backend-engineer' })
    expect(w.env.auditRows("action='createIssue'")[0]).toMatchObject({ actor_kind: 'agent', actor_id: 'backend-engineer', token_id: a.tokenId, via: 'rest', result: 'ok' })
    expect((w.env.db.prepare('SELECT created_by FROM issue').get() as { created_by: string }).created_by).toBe('backend-engineer')
    const vis = await a.req('POST', '/issues', { body: { projectId: p.id, title: 'x', visibility: 'customer' }, headers: { 'idempotency-key': idemKey() } })
    expect(vis.statusCode).toBe(403)
    expect(problem(vis).code).toBe('agent_not_allowed')
    const ro = await w.agent('reader', ['read'])
    expect(problem(await ro.req('POST', '/issues', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })).code).toBe('scope_missing')
    expect(count('issue')).toBe(1)
  })

  it('K-3: imzasız spec bağlıysa iş reddedilmez, `blocked` doğar (blockedBy, önceki durum); imzalıysa istenen durum; backlog/canceled serbest', async () => {
    w = await workEnv()
    const p = await w.project()
    const un = mkSpec(p.id, false)
    const sg = mkSpec(p.id, true)
    const blocked = await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'b', status: 'todo', specRef: un.key } })
    expect(blocked.statusCode).toBe(201)
    expect(body(blocked)).toMatchObject({ status: 'blocked', stateId: state(p, 'blocked'), blockedBy: [un.key], blockedBySpecId: un.id, blockedPrevStatus: 'todo', specRef: un.key })
    expect(body(blocked).refs).toEqual([{ kind: 'spec', id: un.id, label: un.key }])
    expect(w.env.db.prepare("SELECT from_id, kind FROM record_link WHERE to_id = ?").get(body(blocked).id)).toEqual({ from_id: un.id, kind: 'implements' })
    expect(w.env.auditRows("action='createIssue'")[0]!.summary).toContain('blocked')

    const free = await w.issue(p.id, { status: 'todo', specRef: sg.id })
    expect(free).toMatchObject({ status: 'todo', blockedBy: [] })
    for (const st of ['backlog', 'canceled']) expect((await w.issue(p.id, { status: st, specRef: un.id })).status).toBe(st)
    expect((await w.issue(p.id, { status: 'done', specRef: un.key })).status).toBe('blocked')

    // ebeveynden devralma (§20.2): spec'li ebeveynin çocuğu başlangıç durumunda doğarsa blocked
    const parent = await w.issue(p.id, { specRef: un.id })
    const child = await w.issue(p.id, { status: 'doing', parentId: parent.id })
    expect(child).toMatchObject({ status: 'blocked', blockedBy: [un.key] })
  })
})

describe('T-17 güncelleme (K-20) ve durum (K-2)', () => {
  it('PATCH: değişen her alan için etkinlik, `changed` listesi, tek denetim satırı, sürüm +1; no-op yazmaz', async () => {
    w = await workEnv()
    const p = await w.project()
    const lab = p.labels[0]!
    const i = await w.issue(p.id)
    const r = await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, { title: 'Yeni', priority: 'urgent', labels: [lab.id], estimate: 5, paused: true, assignee: 'ceo', body: 'gövde' })
    expect(r.statusCode).toBe(200)
    const res = body(r)
    expect(res.changed.sort()).toEqual(['assignee', 'body', 'estimate', 'labels', 'paused', 'priority', 'title'])
    expect(res.issue).toMatchObject({ title: 'Yeni', priority: 'urgent', labelIds: [lab.id], estimate: 5, paused: true, assignees: ['ceo'], description: 'gövde', rowVersion: 2 })
    expect(etagOf(r)).toBe(`W/"${i.id}:2"`)
    const acts = res.issue.activity.filter((a: { kind: string }) => a.kind === 'updated').map((a: { field: string }) => a.field).sort()
    expect(acts).toEqual(['assignee', 'body', 'estimate', 'labels', 'paused', 'priority', 'title'])
    const audit = w.env.auditRows("action='updateIssue'")
    expect(audit).toHaveLength(1)
    expect(audit[0]!.after).toContain('bodyHash')
    expect(audit[0]!.after).not.toContain('gövde')

    const same = await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:2"`, { title: 'Yeni', labels: [lab.id], priority: 'urgent' })
    expect(body(same).changed).toEqual([])
    expect(hdr(same, 'x-audit-id')).toBeUndefined()
    expect(count('audit_event', "action='updateIssue'")).toBe(1)
    expect(count('issue_activity', `issue_id='${i.id}'`)).toBe(1 + 7)
    expect((await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, { title: 'Eski sürüm' })).statusCode).toBe(412)
  })

  it('genel PATCH durum alanı taşıyamaz (422); boş yama 422; etiket/modül tam küme değiştirir', async () => {
    w = await workEnv()
    const p = await w.project()
    const md = body(await w.ceo('POST', '/modules', { body: { projectId: p.id, name: 'M', start: '2026-02-01', end: '2026-02-07' } }))
    const [l1, l2] = p.labels
    const i = await w.issue(p.id, { labels: [l1!.id], moduleIds: [md.id] })
    expect((await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, { status: 'done' })).statusCode).toBe(422)
    expect((await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, {})).statusCode).toBe(422)
    const r = await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, { labels: [l2!.id], moduleIds: [] })
    expect(body(r).issue).toMatchObject({ labelIds: [l2!.id], moduleId: null })
    expect(body(r).changed.sort()).toEqual(['labels', 'moduleIds'])
  })

  it('§20.9: modül kümesi yanıtta `moduleIds` (tam küme, birincil `moduleId`); tek atanan `assignees` en çok 1 öğe; yanıt sözleşmeye uyar', async () => {
    w = await workEnv()
    const p = await w.project()
    const mk = async (name: string) => body(await w.ceo('POST', '/modules', { body: { projectId: p.id, name, start: '2026-02-01', end: '2026-02-07' } }))
    const [m1, m2] = [await mk('A'), await mk('B')]
    const i = await w.issue(p.id, { moduleIds: [m1.id, m2.id], assignee: 'ceo' })
    const got = body(await w.ceo('GET', `/issues/${i.id}`))
    expect([...got.moduleIds].sort()).toEqual([m1.id, m2.id].sort())
    expect(got.moduleIds).toContain(got.moduleId)
    expect(got.assignees).toEqual(['ceo'])
    expect(IssueSchema.safeParse(got).success, JSON.stringify(IssueSchema.safeParse(got).error?.issues)).toBe(true)
    // çoklu atanan dizisi sözleşmede yok: yazma tek `assignee`
    expect((await w.ceoMatch('PATCH', `/issues/${i.id}`, etagOf(await w.ceo('GET', `/issues/${i.id}`)), { assignees: ['ceo', 'qa'] })).statusCode).toBe(422)
    const r = await w.ceoMatch('PATCH', `/issues/${i.id}`, etagOf(await w.ceo('GET', `/issues/${i.id}`)), { moduleIds: [m2.id] })
    expect(body(r).issue).toMatchObject({ moduleIds: [m2.id], moduleId: m2.id })
  })

  it('modül yaması: moduleId tek başına kümeyi silmez (birincil olur, kümede kalır); moduleIds kümeyi değiştirir; birincil kümede yoksa eklenir', async () => {
    w = await workEnv()
    const p = await w.project()
    const mk = async (name: string) => body(await w.ceo('POST', '/modules', { body: { projectId: p.id, name, start: '2026-02-01', end: '2026-02-07' } }))
    const [a, b, c] = [await mk('A'), await mk('B'), await mk('C')]
    const i = await w.issue(p.id, { moduleIds: [b.id, a.id] })
    const patch = async (payload: object) => body(await w.ceoMatch('PATCH', `/issues/${i.id}`, etagOf(await w.ceo('GET', `/issues/${i.id}`)), payload))
    // sıra korunur: ilk öğe birincil
    expect(body(await w.ceo('GET', `/issues/${i.id}`))).toMatchObject({ moduleIds: [b.id, a.id], moduleId: b.id })
    // yalnız moduleId: kümedeki başka modül silinmez, birincil değişir
    let r = await patch({ moduleId: a.id })
    expect(r.issue).toMatchObject({ moduleIds: [a.id, b.id], moduleId: a.id })
    expect(r.changed).toEqual(['moduleIds'])
    // kümede olmayan birincil eklenir, diğerleri kalır
    r = await patch({ moduleId: c.id })
    expect(r.issue).toMatchObject({ moduleIds: [c.id, a.id, b.id], moduleId: c.id })
    // aynı birincil: no-op
    expect((await patch({ moduleId: c.id })).changed).toEqual([])
    // null yalnız birincili çıkarır
    r = await patch({ moduleId: null })
    expect(r.issue).toMatchObject({ moduleIds: [a.id, b.id], moduleId: a.id })
    // moduleIds tam küme, değiştirir
    r = await patch({ moduleIds: [b.id] })
    expect(r.issue).toMatchObject({ moduleIds: [b.id], moduleId: b.id })
    // ikisi birlikte: küme moduleIds, birincil kümede yoksa öne eklenir
    r = await patch({ moduleIds: [a.id], moduleId: c.id })
    expect(r.issue).toMatchObject({ moduleIds: [c.id, a.id], moduleId: c.id })
    // başka projenin/var olmayan modül 422
    const bad = await w.ceoMatch('PATCH', `/issues/${i.id}`, etagOf(await w.ceo('GET', `/issues/${i.id}`)), { moduleId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE' })
    expect(bad.statusCode).toBe(422)
  })

  it('stateId ile durum değişimi K-2 kuralından geçer: imzasız spec → 409 spec_unsigned + denied satırı; imzadan sonra serbest; blocked/backlog/canceled hep serbest', async () => {
    w = await workEnv()
    const p = await w.project()
    const sp = mkSpec(p.id, false)
    const i = await w.issue(p.id, { specRef: sp.id }) // backlog
    const patch = (stateId: string, v: number) => w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:${v}"`, { stateId })
    for (const slug of ['todo', 'doing', 'review', 'done']) {
      const r = await patch(state(p, slug), 1)
      expect(r.statusCode, slug).toBe(409)
      expect(problem(r)).toMatchObject({ code: 'rule_violation', subcode: 'spec_unsigned' })
    }
    expect(w.env.auditRows("action='updateIssue' AND result='denied'")).toHaveLength(4)
    expect(JSON.parse(w.env.auditRows("action='updateIssue' AND result='denied'")[0]!.payload_json)).toEqual({ code: 'spec_unsigned' })
    expect((await patch(state(p, 'blocked'), 1)).statusCode).toBe(200)
    expect((await patch(state(p, 'canceled'), 2)).statusCode).toBe(200)
    expect((await patch(state(p, 'backlog'), 3)).statusCode).toBe(200)
    sign(sp.id)
    const ok = await patch(state(p, 'doing'), 4)
    expect(ok.statusCode).toBe(200)
    expect(body(ok).issue).toMatchObject({ status: 'doing', stateId: state(p, 'doing') })
    expect(body(ok).changed).toEqual(['stateId'])
    expect(body(ok).issue.activity.at(-1)).toMatchObject({ field: 'status', from: 'backlog', to: 'doing' })
    // yabancı proje durumu / olmayan durum
    const other = await w.project('IA')
    expect((await patch(state(other, 'todo'), 5)).statusCode).toBe(422)
  })

  it('ajan Principal\'ı aynı kuraldan geçer; imza iptal edilince (revize) tekrar reddedilir', async () => {
    w = await workEnv()
    const p = await w.project()
    const sp = mkSpec(p.id, true)
    const a = await w.agent('backend-engineer', ['read', 'write:issues'])
    const i = await w.issue(p.id, { specRef: sp.id })
    const mv = (status: string, v: number) => a.req('POST', `/issues/${i.id}:move`, { body: { status }, headers: { 'if-match': `W/"${i.id}:${v}"`, 'idempotency-key': idemKey() } })
    expect((await mv('doing', 1)).statusCode).toBe(200)
    revoke(sp.id)
    const r = await mv('review', 2)
    expect(r.statusCode).toBe(409)
    expect(problem(r).subcode).toBe('spec_unsigned')
    expect(w.env.auditRows("actor_id='backend-engineer' AND result='denied'")).toHaveLength(1)
    expect(w.env.auditRows("actor_id='backend-engineer' AND result='ok' AND action='moveIssue'")).toHaveLength(1)
  })

  it('engel kaydı: blocked iş elle açılamaz (spec imzasız); imzadan sonra açılır ve engel alanları temizlenir; elle blocked engel kaydı taşımaz', async () => {
    w = await workEnv()
    const p = await w.project()
    const sp = mkSpec(p.id, false)
    const i = await w.issue(p.id, { status: 'todo', specRef: sp.id })
    expect(i).toMatchObject({ status: 'blocked', blockedBySpecId: sp.id })
    const mv = (status: string, v: number) => w.ceoMatch('POST', `/issues/${i.id}:move`, `W/"${i.id}:${v}"`, { status })
    const r = await mv('todo', 1)
    expect(r.statusCode).toBe(409)
    expect(problem(r).subcode).toBe('spec_unsigned')
    sign(sp.id)
    const ok = await mv('todo', 1)
    expect(ok.statusCode).toBe(200)
    expect(body(ok)).toMatchObject({ status: 'todo', blockedBySpecId: null, blockedPrevStatus: null })
    // elle blocked: engel kaydı yok
    const manual = await w.issue(p.id)
    const m = await w.ceoMatch('POST', `/issues/${manual.id}:move`, `W/"${manual.id}:1"`, { status: 'blocked' })
    expect(body(m)).toMatchObject({ status: 'blocked', blockedBySpecId: null, blockedPrevStatus: null })
  })

  it('specRef değişimi: bağ güncellenir; başlangıç durumundaki işe imzasız spec bağlanamaz; null ile bağ kalkar', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = mkSpec(p.id, true)
    const b = mkSpec(p.id, false)
    const i = await w.issue(p.id, { status: 'doing', specRef: a.id })
    const set = (specRef: string | null, v: number) => w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:${v}"`, { specRef })
    const bad = await set(b.key, 1)
    expect(bad.statusCode).toBe(409)
    expect(problem(bad).subcode).toBe('spec_unsigned')
    expect((await set('spec-0099', 1)).statusCode).toBe(422)
    sign(b.id)
    const ok = await set(b.key, 1)
    expect(ok.statusCode).toBe(200)
    expect(w.env.db.prepare("SELECT from_id FROM record_link WHERE to_id = ? AND kind = 'implements'").all(i.id)).toEqual([{ from_id: b.id }])
    const cleared = await set(null, 2)
    expect(body(cleared).issue.specRef).toBeNull()
    expect(count('record_link', `to_id='${i.id}'`)).toBe(0)
  })

  it('move: status ya da stateId; bilinmeyen durum 422; aynı durum no-op; imzasız spec 409', async () => {
    w = await workEnv()
    const p = await w.project()
    const i = await w.issue(p.id)
    const mv = (b: unknown, v: number) => w.ceoMatch('POST', `/issues/${i.key}:move`, `W/"${i.id}:${v}"`, b)
    const r = await mv({ status: 'review' }, 1)
    expect(body(r)).toMatchObject({ status: 'review', stateId: state(p, 'review'), rowVersion: 2 })
    expect(hdr(r, 'x-audit-id')).toBe(w.env.auditRows("action='moveIssue'")[0]!.id)
    const same = await mv({ stateId: state(p, 'review') }, 2)
    expect(same.statusCode).toBe(200)
    expect(hdr(same, 'x-audit-id')).toBeUndefined()
    expect((await mv({ status: 'nope' }, 2)).statusCode).toBe(422)
    expect((await mv({}, 2)).statusCode).toBe(422)
    expect((await mv({ status: 'done' }, 1)).statusCode).toBe(412)
    expect(count('audit_event', "action='moveIssue' AND result='ok'")).toBe(1)
  })
})

describe('T-17 toplu güncelleme (K-21)', () => {
  it('kayıt başına sonuç: K-2\'ye takılan atlanır, diğerleri uygulanır; dönüş değişen sayısı; atlananlar denied satırı', async () => {
    w = await workEnv()
    const p = await w.project()
    const sp = mkSpec(p.id, false)
    const free1 = await w.issue(p.id)
    const free2 = await w.issue(p.id)
    const bound = await w.issue(p.id, { specRef: sp.id })
    const r = await w.ceo('POST', '/issues:bulk', { body: { ids: [free1.id, bound.id, free2.id], patch: { stateId: state(p, 'todo') }, ifVersions: { [free1.id]: 1, [bound.id]: 1, [free2.id]: 1 } } })
    expect(r.statusCode).toBe(200)
    const res = body(r)
    expect(res.changed).toBe(2)
    expect(res.results).toEqual([
      { id: free1.id, ok: true },
      { id: bound.id, ok: false, error: { code: 'spec_unsigned', detail: expect.any(String) } },
      { id: free2.id, ok: true },
    ])
    expect(body(await w.ceo('GET', `/issues/${free1.id}`)).status).toBe('todo')
    expect(body(await w.ceo('GET', `/issues/${bound.id}`)).status).toBe('backlog')
    expect(count('audit_event', "action='bulkUpdate' AND result='ok'")).toBe(2)
    const denied = w.env.auditRows("action='bulkUpdate' AND result='denied'")
    expect(denied).toHaveLength(1)
    expect(denied[0]).toMatchObject({ record_id: bound.id })
    expect(hdr(r, 'x-audit-id')).toBeTruthy()
  })

  it('sürüm uyuşmazlığı, eksik ifVersions, olmayan kayıt kayıt-başına hata; hepsi atlansa da 200; no-op sayılmaz', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    const ghost = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
    const r = await w.ceo('POST', '/issues:bulk', { body: { ids: [a.id, b.id, ghost], patch: { priority: 'low' }, ifVersions: { [a.id]: 7, [ghost]: 1 } } })
    expect(r.statusCode).toBe(200)
    expect(body(r).changed).toBe(0)
    expect(body(r).results.map((x: { error: { code: string } }) => x.error.code)).toEqual(['precondition_failed', 'precondition_required', 'not_found'])
    expect(count('audit_event', "action='bulkUpdate' AND result='ok'")).toBe(0)
    const noop = await w.ceo('POST', '/issues:bulk', { body: { ids: [a.id], patch: { priority: 'none' }, ifVersions: { [a.id]: 1 } } })
    expect(body(noop)).toMatchObject({ changed: 0, results: [{ id: a.id, ok: true }] })
    expect((await w.ceo('POST', '/issues:bulk', { body: { ids: [], patch: { priority: 'low' }, ifVersions: {} } })).statusCode).toBe(422)
  })

  it('ajan toplu güncelleyebilir (write:issues); proje dışı kayıt `not_found` sonucu', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const mine = await w.issue(p.id)
    const theirs = await w.issue(q.id)
    const a = await w.agent('backend-engineer', ['read', 'write:issues'], ['SR'])
    const r = await a.req('POST', '/issues:bulk', { body: { ids: [mine.id, theirs.id], patch: { priority: 'high' }, ifVersions: { [mine.id]: 1, [theirs.id]: 1 } } })
    expect(body(r)).toMatchObject({ changed: 1, results: [{ id: mine.id, ok: true }, { id: theirs.id, ok: false, error: { code: 'not_found' } }] })
    expect(body(await w.ceo('GET', `/issues/${theirs.id}`)).priority).toBe('none')
  })
})

describe('T-17 üst iş (K-22)', () => {
  it('kendisi 422, başka proje 422, döngü 409 cycle_in_parent, yok 404; null ile kalkar; aynı ebeveyn no-op', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    const c = await w.issue(p.id)
    const other = await w.issue(q.id)
    const set = (id: string, v: number, parentId: string | null) => w.ceoMatch('POST', `/issues/${id}:set-parent`, `W/"${id}:${v}"`, { parentId })
    expect((await set(a.id, 1, a.id)).statusCode).toBe(422)
    expect((await set(a.id, 1, other.id)).statusCode).toBe(422)
    expect((await set(a.id, 1, '01J9Z3K8M6Q4W2T7V5X1B0C8DE')).statusCode).toBe(404)
    const ab = await set(b.id, 1, a.id)
    expect(ab.statusCode).toBe(200)
    expect(body(ab)).toMatchObject({ parentId: a.id, rowVersion: 2 })
    expect((await set(c.id, 1, b.id)).statusCode).toBe(200)
    const loop = await set(a.id, 1, c.id)
    expect(loop.statusCode).toBe(409)
    expect(problem(loop).subcode).toBe('cycle_in_parent')
    expect(w.env.auditRows("action='setIssueParent' AND result='denied'")).toHaveLength(4)
    const same = await set(b.id, 2, a.id)
    expect(hdr(same, 'x-audit-id')).toBeUndefined()
    const cleared = await set(b.id, 2, null)
    expect(body(cleared).parentId).toBeNull()
    expect(body(await w.ceo('GET', `/issues/${b.id}`)).activity.filter((x: { field?: string }) => x.field === 'parentId')).toHaveLength(2)
  })

  it('spec\'li ebeveyne bağlanınca başlangıç durumundaki iş blocked olur (§20.2); imzalıysa değişmez', async () => {
    w = await workEnv()
    const p = await w.project()
    const un = mkSpec(p.id, false)
    const sg = mkSpec(p.id, true)
    const bound = await w.issue(p.id, { specRef: un.id })
    const boundSigned = await w.issue(p.id, { specRef: sg.id })
    const child = await w.issue(p.id, { status: 'doing' })
    const child2 = await w.issue(p.id, { status: 'doing' })
    const r = await w.ceoMatch('POST', `/issues/${child.id}:set-parent`, `W/"${child.id}:1"`, { parentId: bound.id })
    expect(body(r)).toMatchObject({ status: 'blocked', stateId: state(p, 'blocked'), blockedBySpecId: un.id, blockedPrevStatus: 'doing', parentId: bound.id })
    const r2 = await w.ceoMatch('POST', `/issues/${child2.id}:set-parent`, `W/"${child2.id}:1"`, { parentId: boundSigned.id })
    expect(body(r2)).toMatchObject({ status: 'doing', blockedBySpecId: null })
    // ajan da çağırabilir
    const a = await w.agent('backend-engineer', ['read', 'write:issues'])
    const x = await w.issue(p.id)
    expect((await a.req('POST', `/issues/${x.id}:set-parent`, { body: { parentId: boundSigned.id }, headers: { 'if-match': `W/"${x.id}:1"` } })).statusCode).toBe(200)
  })
})

describe('T-17 ilişki (K-23)', () => {
  it('ters tür karşı işe yazılır; tekrar 409; kendine 422; başka proje 422; silme iki satırı siler; etkinlik her iki işte', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const a = await w.issue(p.id)
    const b = await w.issue(p.id)
    const other = await w.issue(q.id)
    const add = (id: string, type: string, targetId: string) => w.ceo('POST', `/issues/${id}/relations`, { body: { type, targetId } })
    const r = await add(a.id, 'blocks', b.id)
    expect(r.statusCode).toBe(201)
    expect(body(r)).toEqual({ type: 'blocks', issueId: b.id })
    expect(body(await w.ceo('GET', `/issues/${a.id}`)).relations).toEqual([{ type: 'blocks', issueId: b.id }])
    expect(body(await w.ceo('GET', `/issues/${b.id}`)).relations).toEqual([{ type: 'blocked_by', issueId: a.id }])
    const dup = await add(a.id, 'relates', b.id)
    expect(dup.statusCode).toBe(409)
    expect((await add(b.id, 'blocks', a.id)).statusCode).toBe(409) // ters yönden de tekrar
    expect((await add(a.id, 'relates', a.id)).statusCode).toBe(422)
    expect((await add(a.id, 'relates', other.id)).statusCode).toBe(422)
    expect((await add(a.id, 'relates', '01J9Z3K8M6Q4W2T7V5X1B0C8DE')).statusCode).toBe(404)
    expect((await add(a.id, 'bozuk', b.id)).statusCode).toBe(422)
    expect(body(await w.ceo('GET', `/issues/${b.id}`)).activity.filter((x: { kind: string }) => x.kind === 'relation')).toHaveLength(1)
    expect(count('audit_event', "action='addRelation' AND result='ok'")).toBe(1)

    expect((await w.ceo('DELETE', `/issues/${a.id}/relations/${b.id}`)).statusCode).toBe(204)
    expect(count('issue_relation')).toBe(0)
    expect((await w.ceo('DELETE', `/issues/${a.id}/relations/${b.id}`)).statusCode).toBe(404)
    // relates simetrik
    await add(a.id, 'relates', b.id)
    expect(body(await w.ceo('GET', `/issues/${b.id}`)).relations).toEqual([{ type: 'relates', issueId: a.id }])
    // ajan
    const ag = await w.agent('backend-engineer', ['read', 'write:issues'])
    expect((await ag.req('DELETE', `/issues/${b.id}/relations/${a.id}`)).statusCode).toBe(204)
    expect((await ag.req('POST', `/issues/${a.id}/relations`, { body: { type: 'duplicate', targetId: b.id } })).statusCode).toBe(201)
  })
})

describe('T-17 yorum (K-19), arşiv (K-24), etkinlik', () => {
  it('yorum: boş 422, olmayan iş 404; etkinlik `comment`; ajan yorumu her zaman iç; CEO iç yorum seçebilir; satır sürümü artmaz', async () => {
    w = await workEnv()
    const p = await w.project('SR', { visibility: 'customer' })
    const i = await w.issue(p.id, { visibility: 'customer' })
    const post = (t: string, extra = {}) => w.ceo('POST', `/issues/${i.id}/comments`, { body: { text: t, ...extra } })
    expect((await post('   ')).statusCode).toBe(422)
    expect((await w.ceo('POST', '/issues/01J9Z3K8M6Q4W2T7V5X1B0C8DE/comments', { body: { text: 'x' } })).statusCode).toBe(404)
    const c = await post('ilk yorum')
    expect(c.statusCode).toBe(201)
    expect(body(c)).toMatchObject({ author: 'ceo', text: 'ilk yorum' })
    await post('iç yorum', { visibility: 'internal' })
    const a = await w.agent('backend-engineer', ['read', 'write:comments'])
    expect((await a.req('POST', `/issues/${i.id}/comments`, { body: { text: 'ajan notu' } })).statusCode).toBe(201)
    expect(w.env.db.prepare('SELECT text, visibility FROM comment ORDER BY at, id').all()).toEqual([
      { text: 'ilk yorum', visibility: 'customer' },
      { text: 'iç yorum', visibility: 'internal' },
      { text: 'ajan notu', visibility: 'internal' },
    ])
    const detail = body(await w.ceo('GET', `/issues/${i.id}`))
    expect(detail.comments.map((x: { author: string }) => x.author)).toEqual(['ceo', 'ceo', 'backend-engineer'])
    expect(detail.activity.filter((x: { kind: string }) => x.kind === 'comment')).toHaveLength(3)
    expect(detail.rowVersion).toBe(1)
    expect(count('audit_event', "action='addIssueComment' AND result='ok'")).toBe(3)
    // yalnız write:issues olan ajan yorum yazamaz
    const wi = await w.agent('only-issues', ['read', 'write:issues'])
    expect(problem(await wi.req('POST', `/issues/${i.id}/comments`, { body: { text: 'x' } })).code).toBe('scope_missing')
    // müşteri görünümü: yalnız customer yorum ve etkinlik
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const view = body(await w.ceo('GET', `/issues/${i.id}`))
    expect(view.comments.map((x: { text: string }) => x.text)).toEqual(['ilk yorum'])
    expect(view.activity).toHaveLength(2) // created + customer yorum
  })

  it('arşiv: yalnız CEO (ajan 403); varsayılan listede gizli, archived=true ile görünür; ikinci arşiv 409; etkinlik archived', async () => {
    w = await workEnv()
    const p = await w.project()
    const i = await w.issue(p.id)
    const keep = await w.issue(p.id)
    const a = await w.agent('backend-engineer', ['read', 'write:issues'])
    expect((await a.req('POST', `/issues/${i.id}:archive`, { headers: { 'if-match': `W/"${i.id}:1"` } })).statusCode).toBe(403)
    expect(w.env.auditRows("actor_id='backend-engineer' AND result='denied'").map((x) => x.action)).toEqual(['archiveIssue'])
    const r = await w.ceoMatch('POST', `/issues/${i.id}:archive`, `W/"${i.id}:1"`)
    expect(r.statusCode).toBe(200)
    expect(body(r)).toMatchObject({ archived: true, rowVersion: 2 })
    expect(body(r).activity.at(-1).kind).toBe('archived')
    expect(body(await w.ceo('GET', '/issues')).items.map((x: { id: string }) => x.id)).toEqual([keep.id])
    expect(body(await w.ceo('GET', '/issues?archived=true')).items.map((x: { id: string }) => x.id)).toEqual([i.id])
    expect((await w.ceo('GET', `/issues/${i.id}`)).statusCode).toBe(200)
    const twice = await w.ceoMatch('POST', `/issues/${i.id}:archive`, `W/"${i.id}:2"`)
    expect(twice.statusCode).toBe(409)
    expect(count('issue')).toBe(2) // silme yok
  })
})

describe('T-17 liste süzgeçleri', () => {
  it('status, assignee, label (id ya da ad), cycle, module, q (LIKE kaçışı), project, sort', async () => {
    w = await workEnv()
    const sr = await w.project('SR')
    const ia = await w.project('IA')
    const cy = body(await w.ceo('POST', '/cycles', { body: { projectId: sr.id, name: 'C', start: '2026-02-01', end: '2026-02-07' } }))
    const md = body(await w.ceo('POST', '/modules', { body: { projectId: sr.id, name: 'M', start: '2026-02-01', end: '2026-02-07' } }))
    const bug = sr.labels.find((l) => l.name === 'bug')!
    const a = await w.issue(sr.id, { title: 'login hatası', status: 'doing', assignee: 'ceo', labels: [bug.id], cycleId: cy.id, priority: 'urgent' })
    const b = await w.issue(sr.id, { title: '100% hazır', body: 'alt_çizgi', moduleIds: [md.id], priority: 'low', due: '2026-05-01' })
    const c = await w.issue(sr.id, { title: 'üçüncü', status: 'todo', priority: 'high', due: '2026-04-01' })
    const d = await w.issue(ia.id, { title: 'başka proje' })
    const keys = async (qs: string) => body<{ items: Array<{ key: string }> }>(await w.ceo('GET', `/issues?${qs}`)).items.map((x) => x.key)
    expect(await keys('f.status=doing,todo&sort=sequence:asc')).toEqual([a.key, c.key])
    expect(await keys('f.assignee=ceo')).toEqual([a.key])
    expect(await keys(`f.label=${bug.id}`)).toEqual([a.key])
    expect(await keys('f.label=BUG')).toEqual([a.key]) // ad, büyük/küçük harf duyarsız
    expect(await keys(`f.cycle=${cy.id}`)).toEqual([a.key])
    expect(await keys(`f.module=${md.id}`)).toEqual([b.key])
    expect(await keys('f.q=100%25')).toEqual([b.key]) // `%` kaçışlı
    expect(await keys('f.q=alt_%C3%A7izgi')).toEqual([b.key])
    expect(await keys('f.q=SR-3')).toEqual([c.key])
    expect(await keys('f.q=a_b')).toEqual([])
    expect(await keys('project=IA')).toEqual([d.key])
    expect(await keys(`project=${sr.id},IA&sort=sequence:asc`)).toEqual([a.key, d.key, b.key, c.key])
    expect(await keys('project=SR&sort=priority:asc')).toEqual([a.key, c.key, b.key])
    expect(await keys('project=SR&sort=due:asc,sequence:asc')).toEqual([c.key, b.key, a.key]) // due'su olmayan sona
    expect(await keys('project=SR&sort=due:desc,sequence:asc')).toEqual([a.key, b.key, c.key])
    expect((await w.ceo('GET', '/issues?sort=bozuk:asc')).statusCode).toBe(422)
    expect((await w.ceo('GET', '/issues?f.status=nope')).statusCode).toBe(422)
    expect((await w.ceo('GET', '/issues?nope=1')).statusCode).toBe(422)
    const sum = body<{ items: Array<Record<string, unknown>> }>(await w.ceo('GET', '/issues?project=SR&limit=1')).items[0]!
    expect(sum).not.toHaveProperty('description')
    expect(sum).not.toHaveProperty('comments')
    expect(sum).toHaveProperty('labelIds')
  })
})

describe('WP-18 sunucu tarafı süzgeçler', () => {
  it('priority, none sentinelleri, root, overdue, cond, tarih aralığı, sort=name, toplam sayı', async () => {
    w = await workEnv()
    const sr = await w.project('SR')
    const md = body(await w.ceo('POST', '/modules', { body: { projectId: sr.id, name: 'M', start: '2026-02-01', end: '2026-02-07' } }))
    const bug = sr.labels.find((l) => l.name === 'bug')!
    const a = await w.issue(sr.id, { title: 'Zeta', priority: 'urgent', assignee: 'ceo', labels: [bug.id], due: '2020-01-01' })
    const b = await w.issue(sr.id, { title: 'alfa', priority: 'low', moduleIds: [md.id] })
    const c = await w.issue(sr.id, { title: 'Beta işi', priority: 'urgent', parentId: a.id })
    const keys = async (qs: string) => body<{ items: Array<{ key: string }> }>(await w.ceo('GET', `/issues?${qs}`)).items.map((x) => x.key)
    expect(await keys('f.priority=urgent&sort=sequence:asc')).toEqual([a.key, c.key])
    expect(await keys('f.priority=low,urgent&sort=sequence:asc')).toEqual([a.key, b.key, c.key])
    expect(await keys('f.assignee=none&sort=sequence:asc')).toEqual([b.key, c.key])
    expect(await keys('f.assignee=none,ceo&sort=sequence:asc')).toEqual([a.key, b.key, c.key])
    expect(await keys('f.label=none&sort=sequence:asc')).toEqual([b.key, c.key])
    expect(await keys('f.module=none&sort=sequence:asc')).toEqual([a.key, c.key])
    expect(await keys('f.cycle=none&sort=sequence:asc')).toEqual([a.key, b.key, c.key])
    expect(await keys('f.root=true&sort=sequence:asc')).toEqual([a.key, b.key])
    expect(await keys('f.overdue=true')).toEqual([a.key])
    expect(await keys('sort=name:asc')).toEqual([b.key, c.key, a.key]) // alfa, Beta, Zeta (büyük/küçük harf duyarsız)
    const cond = (v: unknown) => encodeURIComponent(JSON.stringify(v))
    expect(await keys(`f.cond=${cond([{ f: 'title', o: 'contains', v: 'eta' }])}&sort=sequence:asc`)).toEqual([a.key, c.key])
    expect(await keys(`f.cond=${cond([{ f: 'title', o: 'notContains', v: 'eta' }])}`)).toEqual([b.key])
    expect(await keys(`f.cond=${cond([{ f: 'title', o: 'equals', v: 'ALFA' }])}`)).toEqual([b.key])
    expect(await keys(`f.cond=${cond([{ f: 'key', o: 'notEquals', v: a.key }])}&sort=sequence:asc`)).toEqual([b.key, c.key])
    expect((await w.ceo('GET', '/issues?f.cond=%5Bbozuk')).statusCode).toBe(422)
    expect(await keys('from=2999-01-01')).toEqual([])
    expect(await keys('to=2000-01-01')).toEqual([])
    expect((await keys('from=2000-01-01&to=2999-12-31')).length).toBe(3)
    // toplam sayı süzgeçli sayıdır; sayfa küçük olsa da total değişmez, imleç sonraki sayfayı verir
    const p1 = body<{ items: Array<{ key: string }>; total: number; nextCursor: string | null }>(await w.ceo('GET', '/issues?f.priority=urgent,low&sort=name:asc&limit=2'))
    expect(p1.total).toBe(3)
    expect(p1.items).toHaveLength(2)
    const p2 = body<{ items: Array<{ key: string }>; total: number; nextCursor: string | null }>(await w.ceo('GET', `/issues?f.priority=urgent,low&sort=name:asc&limit=2&cursor=${p1.nextCursor}`))
    expect(p2.items.map((x) => x.key)).toEqual([a.key])
    expect(p2.nextCursor).toBeNull()
  })
})

describe('T-17 ajan ve yetki', () => {
  it('ajan CRUD yolu: oluştur → güncelle → taşı → yorum; her yazma kendi denetim satırını yazar (aktör ajan)', async () => {
    w = await workEnv()
    const p = await w.project()
    const a = await w.agent('backend-engineer', ['read', 'write:issues', 'write:comments'], [p.key])
    const created = await a.req('POST', '/issues', { body: { projectId: p.id, title: 'ajan' }, headers: { 'idempotency-key': idemKey() } })
    const i = body<Issue>(created)
    const up = await a.req('PATCH', `/issues/${i.id}`, { body: { priority: 'high' }, headers: { 'if-match': etagOf(created) } })
    expect(up.statusCode).toBe(200)
    const mv = await a.req('POST', `/issues/${i.key}:move`, { body: { status: 'doing' }, headers: { 'if-match': etagOf(up) } })
    expect(mv.statusCode).toBe(200)
    expect((await a.req('POST', `/issues/${i.id}/comments`, { body: { text: 'bitti' } })).statusCode).toBe(201)
    expect(w.env.auditRows("actor_id='backend-engineer' AND result='ok'").map((x) => x.action)).toEqual(['createIssue', 'updateIssue', 'moveIssue', 'addIssueComment'])
    expect(w.env.auditRows("actor_id='backend-engineer'").every((x) => x.token_id === a.tokenId)).toBe(true)
  })

  it('görünürlük/bağ sızıntısı yok: ajanın projesi dışındaki iş ve ilişki hedefi 404; detayda yalnız görünür ilişki', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const mine = await w.issue(p.id)
    const theirs = await w.issue(q.id)
    const a = await w.agent('backend-engineer', ['read', 'write:issues'], ['SR'])
    expect((await a.req('GET', `/issues/${theirs.key}`)).statusCode).toBe(404)
    expect((await a.req('PATCH', `/issues/${theirs.id}`, { body: { priority: 'low' }, headers: { 'if-match': `W/"${theirs.id}:1"` } })).statusCode).toBe(404)
    expect((await a.req('POST', `/issues/${mine.id}/relations`, { body: { type: 'relates', targetId: theirs.id } })).statusCode).toBe(404)
    expect(w.env.auditRows("action IN ('updateIssue','addRelation') AND result='denied' AND actor_id='backend-engineer'")).toHaveLength(2)
    // GET 404 okuma redleri denetime yazılmaz (§20.5)
    expect(w.env.auditRows("action='readRecords' AND actor_id='backend-engineer'")).toHaveLength(0)
  })

  it('müşteri görünümünde iç spec/ebeveyn/ilişki kimliksiz döner (spec_pending, null)', async () => {
    w = await workEnv()
    const p = await w.project('SR', { visibility: 'customer' })
    const un = mkSpec(p.id, false)
    const open = await w.issue(p.id, { visibility: 'customer', specRef: un.id, status: 'todo' })
    const hiddenSibling = await w.issue(p.id)
    await w.ceo('POST', `/issues/${open.id}/relations`, { body: { type: 'relates', targetId: hiddenSibling.id } })
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const v = body(await w.ceo('GET', `/issues/${open.id}`))
    expect(v).toMatchObject({ specRef: 'spec_pending', blockedBySpecId: null, blockedPrevStatus: null, relations: [], refs: [] })
    expect(JSON.stringify(v)).not.toContain(un.key)
    expect(JSON.stringify(v)).not.toContain(un.id)
    expect(JSON.stringify(v)).not.toContain(hiddenSibling.id)
    // spec müşteri-görünür yapılınca anahtarı görünür
    w.env.db.prepare("UPDATE spec SET visibility = 'customer'").run()
    expect(body(await w.ceo('GET', `/issues/${open.id}`)).specRef).toBe(un.key)
  })
})

describe('iş-spec bağı güncelleme kuralı', () => {
  type Who = Awaited<ReturnType<WorkEnv['agent']>>
  type Seen = { id: string; key: string; rowVersion: number; status: string; specRef: string | null; parentId: string | null; title: string }
  let p: Project
  let bot: Who
  const setup = async () => {
    w = await workEnv()
    p = await w.project()
    bot = await w.agent('dev-a', ['read', 'write:issues'])
  }
  const read = async (id: string): Promise<Seen> => body<Seen>(await w.ceo('GET', `/issues/${id}`))
  const snap = async (id: string) => {
    const i = await read(id)
    return { specRef: i.specRef, parentId: i.parentId, status: i.status, title: i.title, rowVersion: i.rowVersion, links: w.env.db.prepare("SELECT from_id FROM record_link WHERE to_id = ? AND kind = 'implements'").all(id) }
  }
  const match = async (id: string) => ({ 'if-match': `W/"${id}:${(await read(id)).rowVersion}"` })
  type Change = ['PATCH' | 'POST', '' | ':set-parent' | ':move', Record<string, unknown>]
  const asAgent = async (id: string, [m, suffix, b]: Change) => bot.req(m, `/issues/${id}${suffix}`, { body: b, headers: await match(id) })
  const asCeo = async (id: string, [m, suffix, b]: Change) => w.ceo(m, `/issues/${id}${suffix}`, { body: b, headers: await match(id) })
  const unlink = (extra: Record<string, unknown> = {}): Change => ['PATCH', '', { specRef: null, ...extra }]
  const relink = (specRef: string): Change => ['PATCH', '', { specRef }]
  const under = (parentId: string | null): Change => ['POST', ':set-parent', { parentId }]
  const start = (): Change => ['POST', ':move', { stateId: state(p, 'doing') }]
  /** Ajan isteği `spec_unsigned` ile döner ve kayıt değişmez. */
  const rejected = async (id: string, change: Change) => {
    const before = await snap(id)
    const r = await asAgent(id, change)
    expect(r.statusCode, r.body).toBe(409)
    expect(problem(r).subcode).toBe('spec_unsigned')
    expect(await snap(id)).toEqual(before)
    return r
  }
  const accepted = async (r: Awaited<ReturnType<typeof asAgent>>) => expect(r.statusCode, r.body).toBe(200)
  const mk = (over: Record<string, unknown> = {}) => w.issue(p.id, over)
  /** `from` altında `n` adımlık zincir; dizinin k. öğesi `from`'dan k+1 adım aşağıdadır. */
  const chain = async (from: string, n: number): Promise<string[]> => {
    const ids: string[] = []
    for (let k = 0; k < n; k++) ids.push((await mk({ parentId: ids.at(-1) ?? from })).id)
    return ids
  }
  const deniedRows = (action: string) => w.env.auditRows(`action='${action}' AND result='denied'`)

  it('AC-1/AC-7: bağlı işin bağı ajan isteğiyle kaldırılamaz; CEO kaldırır', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    for (const status of ['backlog', 'todo']) {
      const i = await mk({ status, specRef: a.id })
      expect(i.status).toBe(status === 'todo' ? 'blocked' : 'backlog')
      const r = await rejected(i.id, unlink())
      expect(r.body).toContain(i.key)
      expect(r.body).toContain(a.key)
      expect(r.body).toContain('yalnız CEO')
      await rejected(i.id, start())
      await accepted(await asCeo(i.id, unlink()))
    }
    expect(deniedRows('updateIssue').length).toBeGreaterThanOrEqual(2)
    for (const extra of [{ stateId: state(p, 'doing') }, { title: 'x' }]) {
      const i = await mk({ specRef: a.id })
      await rejected(i.id, unlink(extra))
      await accepted(await asCeo(i.id, unlink(extra)))
    }
  })

  it('AC-2/AC-7: başka spec\'e geçiş (imzalı ya da imzasız) ajan için reddedilir', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const b = mkSpec(p.id, true)
    const c = mkSpec(p.id, false)
    for (const to of [b, c]) {
      const i = await mk({ specRef: a.id })
      await rejected(i.id, relink(to.id))
      await accepted(await asCeo(i.id, relink(to.id)))
      expect((await read(i.id)).specRef).toBe(to.key)
    }
  })

  it('AC-4: toplu güncellemede bağlı satır atlanır, bağsız satır bağlanır', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const b = mkSpec(p.id, true)
    const bound = await mk({ specRef: a.id })
    const free = await mk()
    const before = await snap(bound.id)
    const r = await bot.req('POST', '/issues:bulk', { body: { ids: [bound.id, free.id], patch: { specRef: b.id }, ifVersions: { [bound.id]: 1, [free.id]: 1 } } })
    expect(body(r)).toMatchObject({ changed: 1, results: [{ id: bound.id, ok: false, error: { code: 'spec_unsigned' } }, { id: free.id, ok: true }] })
    const detail = body(r).results[0].error.detail as string
    for (const part of [bound.key, a.key, 'yalnız CEO']) expect(detail).toContain(part)
    expect(await snap(bound.id)).toEqual(before)
    expect((await read(free.id)).specRef).toBe(b.key)
    expect(deniedRows('bulkUpdate')).toMatchObject([{ record_id: bound.id }])
  })

  it('AC-5/AC-7: üst işten devralınan bağ: üst işi kaldırma ya da bağsız üst işe çevirme reddedilir', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const parent = await mk({ specRef: a.id })
    const other = await mk({ specRef: a.id })
    const plain = await mk()
    for (const target of [null, plain.id]) {
      const child = await mk({ parentId: parent.id })
      await rejected(child.id, under(target))
      await accepted(await asCeo(child.id, under(target)))
    }
    expect(deniedRows('setIssueParent')).toHaveLength(2)
    const child = await mk({ parentId: parent.id })
    await accepted(await asAgent(child.id, under(other.id)))
  })

  it('AC-6/AC-7: alt ağaç sınır dışında kalacaksa üst iş değişikliği reddedilir', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const carrier = await mk({ specRef: a.id })
    const line = await chain(carrier.id, 6)
    /** `x` ve iki kollu alt ağacı (derinlik 1 ve 3). */
    const tree = async (parentId: string): Promise<string> => {
      const x = await mk({ parentId })
      await chain(x.id, 1)
      await chain(x.id, 3)
      return x.id
    }
    const first = await tree(carrier.id)
    await rejected(first, under(line[4]!)) // en derin alt iş 9 adımda
    await accepted(await asAgent(first, under(line[3]!))) // 8 adımda
    const second = await tree(line[4]!) // taşıyıcıdan 6 adım
    await rejected(second, under(line[5]!)) // 7 adım: 2 derinliğindeki alt iş sınır dışında kalırdı
    await accepted(await asCeo(second, under(line[5]!)))
    await accepted(await asCeo(first, under(line[4]!)))
  })

  it('AC-8: imzalı bağ kaldırılır; imzası düşen ve yalnız kendi bağından gelen korunur', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const b = mkSpec(p.id, true)
    const x = await mk({ specRef: b.id })
    const y = await mk({ specRef: b.id })
    await accepted(await asAgent(x.id, unlink()))
    revoke(b.id)
    await rejected(y.id, unlink())
    const parent = await mk({ specRef: a.id })
    const child = await mk({ parentId: parent.id, specRef: a.id })
    await accepted(await asAgent(child.id, unlink()))
    await rejected(child.id, under(null))
  })

  it('AC-9/AC-7: taşınan iş ve alt işi kendi bağına dayanıyorsa bağ kaldırılamaz', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const parent = await mk({ specRef: a.id })
    const x = await mk({ parentId: parent.id })
    const top = await mk({ specRef: a.id })
    const line = await chain(top.id, 7)
    await accepted(await asAgent(parent.id, under(line[6]!)))
    await rejected(parent.id, unlink())
    await rejected(x.id, start())
    await accepted(await asCeo(parent.id, unlink()))
  })

  it('AC-10: kendi bağı ve üst işten gelen bağ ayrı ayrı korunur', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const c = mkSpec(p.id, false)
    const parent = await mk({ specRef: c.id })
    const i = await mk({ parentId: parent.id, specRef: a.id })
    await rejected(i.id, unlink())
    await rejected(i.id, under(null))
  })

  it('arşivli alt iş de bağ güncelleme kuralında sayılır', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const top = await mk({ specRef: a.id })
    const line = await chain(top.id, 7)
    const parent = await mk({ parentId: line[6]!, specRef: a.id })
    const x = await mk({ parentId: parent.id })
    await accepted(await w.ceo('POST', `/issues/${x.id}:archive`, { headers: await match(x.id) }))
    await rejected(parent.id, unlink())
  })

  it('bağ ve durum birlikte değişirken ret nedeni bağ kuralıdır', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const c = mkSpec(p.id, false)
    const i = await mk({ specRef: a.id })
    const r = await rejected(i.id, ['PATCH', '', { specRef: c.id, stateId: state(p, 'doing') }])
    expect(r.body).toContain('yalnız CEO')
  })

  it('CEO bağ ve durumu tek istekte değiştirebilir', async () => {
    await setup()
    const a = mkSpec(p.id, false)
    const b = mkSpec(p.id, true)
    const i = await mk({ specRef: a.id })
    await accepted(await asCeo(i.id, ['PATCH', '', { specRef: b.id, stateId: state(p, 'doing') }]))
    expect(await read(i.id)).toMatchObject({ specRef: b.key, status: 'doing' })
  })
})

/* ---------- spec-0043: bağımlılık kilidi ve görev alanları ---------- */

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = async (i: { id: string }): Promise<Row> => body(await w.ceo('GET', `/issues/${i.id}`))
const etag = async (i: { id: string }): Promise<string> => etagOf(await w.ceo('GET', `/issues/${i.id}`))
const relate = (a: { id: string }, b: { id: string }, type = 'blocked_by') => w.ceo('POST', `/issues/${a.id}/relations`, { body: { targetId: b.id, type } })
const ceoPatch = async (i: { id: string }, patch: Row) => w.ceoMatch('PATCH', `/issues/${i.id}`, await etag(i), patch)
const rawRelation = (a: { id: string }, b: { id: string }, type = 'blocked_by'): void => {
  const inverse: Record<string, string> = { blocked_by: 'blocks', blocks: 'blocked_by', relates: 'relates' }
  const ins = w.env.db.prepare('INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, ?)')
  ins.run(`rl-${Math.random()}`, a.id, b.id, type)
  ins.run(`rl-${Math.random()}`, b.id, a.id, inverse[type])
}
const agentMove = async (a: Agent, i: { id: string }, status: string) => a.req('POST', `/issues/${i.id}:move`, { body: { status }, headers: { 'if-match': await etag(i) } })
const subcode = (r: LightMyRequestResponse): [number, string | undefined] => [r.statusCode, problem(r).subcode]
const servicePatch = (principal: Principal, i: { id: string }, patch: Row, rowVersion: number) =>
  asSystem(() => w.env.services.issues.patch({ principal, requestId: null }, i.id, patch, { id: i.id, rowVersion }))

async function lockEnv() {
  w = await workEnv()
  const p = await w.project()
  const a = await w.agent('dev-a', ['read', 'write:issues'])
  return { p, a }
}

describe('spec-0043 bağımlılık kilidi', () => {
  it('AC-1: ajan kilitli işi güncelleme, taşıma ve toplu yolla başlatamaz; kilitsiz satır uygulanır; öteki geçişler serbest', async () => {
    const { p } = await lockEnv()
    const dep = await w.issue(p.id, { title: 'ön koşul' })
    for (const from of ['backlog', 'todo', 'blocked', 'canceled', 'done']) {
      const a = await w.agent(`dev-${from}`, ['read', 'write:issues']) // istek sınırı token başınadır
      const i = await w.issue(p.id, { title: from, status: from })
      expect((await relate(i, dep)).statusCode).toBe(201)
      for (const to of ['doing', 'review', 'done']) {
        if (to === from) continue
        const moved = await agentMove(a, i, to)
        expect(subcode(moved), `${from}>${to}`).toEqual([409, 'dependency_open'])
        expect(body(moved).title).toContain(`Open: ${dep.key}.`)
        expect(body(moved).title).not.toContain('ön koşul')
        const patched = await a.req('PATCH', `/issues/${i.id}`, { body: { stateId: state(p, to), title: 'yeni ad' }, headers: { 'if-match': await etag(i) } })
        expect(subcode(patched), `${from}>${to}`).toEqual([409, 'dependency_open'])
      }
      expect(await get(i)).toMatchObject({ status: from, title: from, rowVersion: 1 })
    }
    const a = await w.agent('dev-toplu', ['read', 'write:issues'])
    const locked = await w.issue(p.id, { title: 'kilitli', status: 'todo' })
    await relate(locked, dep)
    const free = await w.issue(p.id, { title: 'serbest', status: 'todo' })
    const bulk = await a.req('POST', '/issues:bulk', { body: { ids: [locked.id, free.id], patch: { stateId: state(p, 'doing') }, ifVersions: { [locked.id]: 1, [free.id]: 1 } } })
    expect(body(bulk)).toMatchObject({ changed: 1, results: [{ id: locked.id, ok: false, error: { code: 'dependency_open' } }, { id: free.id, ok: true }] })
    for (const to of ['backlog', 'blocked', 'canceled', 'todo']) expect((await agentMove(a, locked, to)).statusCode, to).toBe(200)
  })

  it('AC-1: kilitli `done` işte yalnız specRef değişikliği serbest', async () => {
    const { p, a } = await lockEnv()
    const dep = await w.issue(p.id)
    const i = await w.issue(p.id, { status: 'done' })
    await relate(i, dep)
    const spec = mkSpec(p.id, true)
    const r = await a.req('PATCH', `/issues/${i.id}`, { body: { specRef: spec.key }, headers: { 'if-match': await etag(i) } })
    expect(r.statusCode, r.body).toBe(200)
  })

  it('AC-3: yalnız `done` kapatır (arşivli de); iptal ve bitmeden arşivli açık; yeniden açılan geri kilitler; dolaylı sayılmaz', async () => {
    const { p, a } = await lockEnv()
    const i = await w.issue(p.id, { status: 'todo' })
    const dep = await w.issue(p.id)
    const indirect = await w.issue(p.id)
    await relate(i, dep)
    await relate(dep, indirect)
    const open = async () => (await get(i)).openDependencies
    expect(await open()).toEqual({ keys: [dep.key], hidden: 0 })
    await ceoPatch(dep, { stateId: state(p, 'done') })
    expect(await open()).toBeUndefined()
    expect((await w.ceoMatch('POST', `/issues/${dep.id}:archive`, await etag(dep))).statusCode).toBe(200)
    expect((await agentMove(a, i, 'doing')).statusCode).toBe(200)
    const j = await w.issue(p.id, { status: 'todo' })
    const canceled = await w.issue(p.id, { status: 'canceled' })
    const archived = await w.issue(p.id)
    await relate(j, canceled)
    await relate(j, archived)
    await w.ceoMatch('POST', `/issues/${archived.id}:archive`, await etag(archived))
    expect((await get(j)).openDependencies).toEqual({ keys: [canceled.key, archived.key], hidden: 0 })
    await ceoPatch(canceled, { stateId: state(p, 'done') })
    expect(subcode(await agentMove(a, j, 'doing'))).toEqual([409, 'dependency_open'])
  })

  it('AC-5: CEO başlatır; yanıtta openDependencies, denetim payload\'ında anahtarlar; özet ve before/after anahtar taşımaz; ajan bitirir', async () => {
    const { p, a } = await lockEnv()
    const dep = await w.issue(p.id)
    const i = await w.issue(p.id, { status: 'todo', assignee: 'dev-a' })
    await relate(i, dep)
    const r = await ceoPatch(i, { stateId: state(p, 'doing') })
    expect(body(r).issue).toMatchObject({ status: 'doing', openDependencies: { keys: [dep.key], hidden: 0 } })
    const audit = w.env.auditRows(`action='updateIssue' AND record_id='${i.id}'`)[0]!
    expect(JSON.parse(audit.payload_json).openDependencies).toEqual({ keys: [dep.key], hidden: 0 })
    expect(`${audit.summary}${audit.before}${audit.after}`).not.toContain(dep.key)
    expect((await agentMove(a, i, 'review')).statusCode).toBe(200)
    expect((await agentMove(a, i, 'done')).statusCode).toBe(200)
  })

  it('AC-6: 12 halkalı zincirde döngü iki yönden ve ters çiftte reddedilir; elmas kabul edilir', async () => {
    const { p } = await lockEnv()
    const chain = []
    for (let n = 0; n < 12; n++) chain.push(await w.issue(p.id))
    for (let n = 0; n < 11; n++) expect((await relate(chain[n]!, chain[n + 1]!)).statusCode).toBe(201)
    const [head, tail] = [chain[0]!, chain[11]!]
    expect(subcode(await relate(tail, head, 'blocked_by'))).toEqual([409, 'cycle_in_dependency'])
    expect(subcode(await relate(head, tail, 'blocks'))).toEqual([409, 'cycle_in_dependency'])
    expect(subcode(await relate(chain[1]!, head))).toEqual([409, 'cycle_in_dependency'])
    expect(subcode(await relate(head, chain[1]!))).toEqual([409, undefined])
    const [d, b, c, top] = [await w.issue(p.id), await w.issue(p.id), await w.issue(p.id), await w.issue(p.id)]
    for (const [x, y] of [[b, top], [c, top], [d, b], [d, c]] as const) expect((await relate(x, y)).statusCode).toBe(201)
    expect((await relate(d, d)).statusCode).toBe(422)
  })

  it('AC-7: veriye yazılmış döngüde istekler sonuç döner, üçü de kilitli; CEO ilişkiyi kaldırınca açılır', async () => {
    const { p, a } = await lockEnv()
    const [x, y, z] = [await w.issue(p.id, { status: 'todo' }), await w.issue(p.id, { status: 'todo' }), await w.issue(p.id, { status: 'todo' })]
    rawRelation(x, y)
    rawRelation(y, z)
    rawRelation(z, x)
    for (const i of [x, y, z]) expect(subcode(await agentMove(a, i, 'doing'))).toEqual([409, 'dependency_open'])
    expect((await relate(await w.issue(p.id), x)).statusCode).toBe(201)
    const other = await w.issue(p.id)
    expect((await relate(x, other)).statusCode).toBe(201)
    expect((await w.ceo('DELETE', `/issues/${x.id}/relations/${y.id}`)).statusCode).toBe(204)
    expect((await w.ceo('DELETE', `/issues/${x.id}/relations/${other.id}`)).statusCode).toBe(204)
    expect((await agentMove(a, x, 'doing')).statusCode).toBe(200)
  })

  it('AC-8: ajan bağımlılık çiftini kaldıramaz, beş rette token durmaz; relates çiftini kaldırır; bağımlılık relates yerine geçer', async () => {
    const { p, a } = await lockEnv()
    const [x, y, z] = [await w.issue(p.id), await w.issue(p.id), await w.issue(p.id)]
    await relate(x, y)
    rawRelation(x, y, 'relates')
    for (let n = 0; n < 5; n++) expect(subcode(await a.req('DELETE', `/issues/${x.id}/relations/${y.id}`))).toEqual([409, 'dependency_protected'])
    expect(subcode(await a.req('DELETE', `/issues/${y.id}/relations/${x.id}`))).toEqual([409, 'dependency_protected'])
    expect(count('issue_relation')).toBe(4)
    expect((await relate(x, z, 'relates')).statusCode).toBe(201)
    expect((await a.req('DELETE', `/issues/${x.id}/relations/${z.id}`)).statusCode).toBe(204)
    expect((await w.ceo('DELETE', `/issues/${x.id}/relations/${y.id}`)).statusCode).toBe(204)
    expect(count('issue_relation')).toBe(0)

    await relate(x, z, 'relates')
    expect((await relate(x, z)).statusCode).toBe(201)
    expect((await get(x)).relations).toEqual([{ type: 'blocked_by', issueId: z.id }])
    expect((await get(z)).relations).toEqual([{ type: 'blocks', issueId: x.id }])
    expect((await get(x)).activity.filter((e: Row) => e.kind === 'relation').map((e: Row) => e.field)).toContain('removed')
    expect((await relate(x, z, 'relates')).statusCode).toBe(409)
  })

  it('AC-9: görünmeyen bağımlılık yalnız sayılır; anahtar ve başlık yanıtta, hatada, akışta geçmez', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const q = await w.project('TT')
    const a = await w.agent('dar', ['read', 'write:issues'], ['SR'])
    const i = await w.issue(p.id, { status: 'todo' })
    const seen = await w.issue(p.id, { title: 'görünen başlık' })
    const secret = await w.issue(q.id, { title: 'gizli başlık' })
    rawRelation(i, secret)
    const only = await agentMove(a, i, 'doing')
    expect(subcode(only)).toEqual([409, 'dependency_open'])
    expect(body(only).title).toContain('Open dependencies not visible to you: 1.')
    await relate(i, seen)
    const mixed = await agentMove(a, i, 'doing')
    expect(body(mixed).title).toContain(`Open: ${seen.key}. Not visible to you: 1.`)
    for (const path of [`/issues/${i.id}`, `/issues/${i.id}/activity`, '/issues']) {
      const r = await a.req('GET', path)
      expect(r.body, path).not.toContain(secret.key)
      expect(r.body, path).not.toContain('gizli başlık')
    }
    expect(body(await a.req('GET', `/issues/${i.id}`)).openDependencies).toEqual({ keys: [seen.key], hidden: 1 })
    expect(`${only.body}${mixed.body}`).not.toContain('başlık')
    expect((await w.ceo('DELETE', `/issues/${i.id}/relations/${secret.id}`)).statusCode).toBe(204)
    expect((await a.req('GET', `/issues/${i.id}/activity`)).body).not.toContain(secret.key)
  })

  it('AC-9: müşteri görünümünde task ve openDependencies yok, f.locked yok sayılır', async () => {
    w = await workEnv()
    const p = await w.project('SR', { visibility: 'customer' })
    const dep = await w.issue(p.id, { visibility: 'customer' })
    const i = await w.issue(p.id, { visibility: 'customer', task: { taskCode: 'F1' } })
    await w.issue(p.id, { visibility: 'customer' })
    await relate(i, dep)
    const scope = { kind: 'ceo', customerView: true } as const
    const page = await asSystem(() => w.env.services.issues.list(scope, { locked: true }))
    expect(page.items).toHaveLength(3)
    expect(JSON.stringify(page.items)).not.toContain('openDependencies')
    const one = await asSystem(() => w.env.services.issues.get(scope, i.id))
    expect(one.body).not.toHaveProperty('task')
    expect(one.body).not.toHaveProperty('openDependencies')
    // akış: ilişki ve görev satırları müşteri görünümünde yok, CEO görünümünde durur
    const internal = await w.issue(p.id)
    await relate(i, internal)
    await ceoPatch(i, { title: 'yeni', task: { taskCode: 'F2' } })
    const rows = async (s: typeof scope | { kind: 'ceo'; customerView: false }) => (await asSystem(() => w.env.services.issues.get(s, i.id))).body.activity.map((e) => e.field ?? e.kind)
    expect(await rows(scope)).toEqual(['created', 'title'])
    expect(await rows({ kind: 'ceo', customerView: false })).toEqual(expect.arrayContaining(['blocked_by', 'task', 'title']))
  })

  it('AC-10: servis yaması addDependsOn\'u tek işlemde yazar; geçersizde hiçbir şey uygulanmaz; yalnız bağımlılık sürüm artırmaz', async () => {
    const { p, a } = await lockEnv()
    const q = await w.project('TT')
    const [i, x, y] = [await w.issue(p.id), await w.issue(p.id), await w.issue(p.id)]
    const foreign = await w.issue(q.id)
    const agent: Principal = { kind: 'agent', agentId: a.id, tokenId: a.tokenId, scopes: ['read', 'write:issues'], projects: '*' }
    await relate(y, i)
    for (const bad of [[x.key, i.key], [x.key, 'SR-999'], [x.key, foreign.id], [x.key, y.key], [], Array.from({ length: 21 }, () => x.key)]) {
      await expect(servicePatch(agent, i, { title: 'olmaz', addDependsOn: bad }, 1), JSON.stringify(bad)).rejects.toBeTruthy()
    }
    await expect(servicePatch(agent, i, { addDependsOn: [x.key] }, 9)).rejects.toMatchObject({ status: 412 })
    expect(await get(i)).toMatchObject({ title: 'İş', rowVersion: 1, relations: [{ type: 'blocks', issueId: y.id }] })

    const only = await servicePatch(agent, i, { addDependsOn: [x.key, x.id] }, 1)
    expect(only.value.changed).toEqual(['addDependsOn'])
    expect(only.auditId).toBeTruthy()
    expect(await get(i)).toMatchObject({ rowVersion: 1, openDependencies: { keys: [x.key], hidden: 0 } })
    const again = await servicePatch(agent, i, { addDependsOn: [x.key] }, 1)
    expect(again.value.changed).toEqual([])
    expect(again.auditId).toBeFalsy()
    const z = await w.issue(p.id)
    const both = await servicePatch(agent, i, { title: 'yeni', addDependsOn: [z.key] }, 1)
    expect(both.value.changed).toEqual(['title', 'addDependsOn'])
    expect(both.value.row.version).toBe(2)
    expect((await a.req('PATCH', `/issues/${i.id}`, { body: { addDependsOn: [x.id] }, headers: { 'if-match': await etag(i) } })).statusCode).toBe(422)
  })

  it('AC-14: f.locked yalnız arşivsiz, bitmemiş ve açık bağımlılığı olan işleri listeler', async () => {
    const { p } = await lockEnv()
    const dep = await w.issue(p.id)
    const locked = await w.issue(p.id, { status: 'doing' })
    const others = [await w.issue(p.id, { status: 'done' }), await w.issue(p.id, { status: 'canceled' }), await w.issue(p.id)]
    for (const i of [locked, ...others]) await relate(i, dep)
    await w.ceoMatch('POST', `/issues/${others[2]!.id}:archive`, await etag(others[2]!))
    const r = body(await w.ceo('GET', '/issues?f.locked=true&limit=1'))
    expect(r.items.map((x: Row) => x.key)).toEqual([locked.key])
    expect(r.items[0].openDependencies).toEqual({ keys: [dep.key], hidden: 0 })
    expect(r.items[0]).not.toHaveProperty('task')
    expect(r.nextCursor).toBeNull()
  })
})

describe('spec-0043 görev alanları', () => {
  const full = { taskCode: 'F1-T01', verifyCmd: 'npm test', fileOwnership: ['a.ts'], skillsRequired: ['node'], checklist: [{ kind: 'dod', text: 'test', done: false }], deliverableRefs: ['PR'] }

  it('AC-11: yazılır, okunur, alt alan bazında birleşir, null/boş dizi temizler; sürüm, etkinlik ve denetim', async () => {
    const { p } = await lockEnv()
    const i = await w.issue(p.id, { task: full })
    expect((await get(i)).task).toEqual(full)
    const r = await ceoPatch(i, { task: { taskCode: null, fileOwnership: [], deliverableRefs: ['PR 2'] } })
    expect(body(r)).toMatchObject({ changed: ['task'], issue: { rowVersion: 2 } })
    expect(body(r).issue.task).toEqual({ verifyCmd: 'npm test', skillsRequired: ['node'], checklist: full.checklist, deliverableRefs: ['PR 2'] })
    expect(body(r).issue.activity.filter((e: Row) => e.field === 'task')).toEqual([expect.not.objectContaining({ to: expect.anything() })])
    const audit = w.env.auditRows("action='updateIssue'")[0]!
    expect(audit.before).toContain('F1-T01')
    expect(audit.after).toContain('PR 2')
    expect((await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, { task: { taskCode: 'x' } })).statusCode).toBe(412)
    for (const bad of [{ taskCode: 'x'.repeat(33) }, { verifyCmd: 'a\nb' }, { verifyCmd: 'a\u202eb' }, { fileOwnership: Array.from({ length: 101 }, () => 'a') }]) {
      expect((await ceoPatch(i, { task: bad })).statusCode, JSON.stringify(bad).slice(0, 40)).toBe(422)
    }
    // bozuk, sınır dışı ya da yanlış biçimli saklı değer: istek 200 döner, görev boş okunur
    for (const stored of ['{bozuk', JSON.stringify({ verifyCmd: 'npm test', taskCode: 'x'.repeat(40) }), '["a"]']) {
      w.env.db.prepare('UPDATE issue SET task_json = ? WHERE id = ?').run(stored, i.id)
      const detail = await w.ceo('GET', `/issues/${i.id}`)
      expect(detail.statusCode, stored).toBe(200)
      expect(body(detail), stored).not.toHaveProperty('task')
      const list = await w.ceo('GET', '/issues')
      expect(list.statusCode, stored).toBe(200)
      expect(body(list).items.map((x: Row) => x.id), stored).toContain(i.id)
    }
  })

  it('AC-11: okunamayan saklı görevi ajan değiştiremez, CEO değiştirir', async () => {
    const { p, a } = await lockEnv()
    const made = body(await a.req('POST', '/issues', { body: { projectId: p.id, title: 'ajan işi' }, headers: { 'idempotency-key': idemKey() } })) as { id: string }
    const stored = JSON.stringify({ verifyCmd: 'npm test', taskCode: 'x'.repeat(40) })
    const read = () => (w.env.db.prepare('SELECT task_json FROM issue WHERE id = ?').get(made.id) as { task_json: string }).task_json
    w.env.db.prepare('UPDATE issue SET task_json = ? WHERE id = ?').run(stored, made.id)
    const set = async (task: Row) => a.req('PATCH', `/issues/${made.id}`, { body: { title: 'olmaz', task }, headers: { 'if-match': await etag(made) } })
    for (const task of [{ verifyCmd: 'npm ci' }, { taskCode: 'F1' }, { verifyCmd: null }]) expect(subcode(await set(task)), JSON.stringify(task)).toEqual([409, 'verify_cmd_protected'])
    expect(read()).toBe(stored)
    expect(await get(made)).toMatchObject({ title: 'ajan işi', rowVersion: 1 })
    expect((await a.req('PATCH', `/issues/${made.id}`, { body: { title: 'başlık serbest' }, headers: { 'if-match': await etag(made) } })).statusCode).toBe(200)
    expect((await ceoPatch(made, { task: { verifyCmd: 'npm run lint' } })).statusCode).toBe(200)
    expect(JSON.parse(read())).toEqual({ verifyCmd: 'npm run lint' })
  })

  it('AC-11: denetim satırı doğrulama komutunun eski ve yeni değerini istek büyüklüğünden bağımsız taşır', async () => {
    const { p, a } = await lockEnv()
    const list = Array.from({ length: 20 }, (_, n) => `${n}`.padEnd(250, 'a'))
    const big = { fileOwnership: list, skillsRequired: list.map((s) => s.slice(0, 60)), deliverableRefs: list, checklist: list.map((text) => ({ kind: 'dod', text, done: false })) }
    const send = async (id: string, patch: Row) => a.req('PATCH', `/issues/${id}`, { body: patch, headers: { 'if-match': await etag({ id }) } })
    const sides = (action: string) => {
      const r = w.env.auditRows(`action='${action}' AND result='ok'`).at(-1)!
      return { before: JSON.parse(r.before ?? 'null') as Row, after: JSON.parse(r.after ?? 'null') as Row }
    }

    const created = await a.req('POST', '/issues', { body: { projectId: p.id, title: 'ajan işi', task: { verifyCmd: 'npm run ilk', ...big } }, headers: { 'idempotency-key': idemKey() } })
    expect(created.statusCode, created.body).toBe(201)
    expect(sides('createIssue').after).toMatchObject({ verifyCmd: 'npm run ilk', title: 'ajan işi', task: { fileOwnership: { count: 20, sha256: expect.any(String) }, checklist: { count: 20 } } })
    expect(sides('createIssue').after).not.toHaveProperty('truncated')

    const id = body(created).id as string
    const stateId = state(p, 'todo')
    expect((await send(id, { title: 'b'.repeat(200), stateId, task: { verifyCmd: 'npm run iki', fileOwnership: list.slice(1) } })).statusCode).toBe(200)
    expect(sides('updateIssue')).toMatchObject({ before: { verifyCmd: 'npm run ilk', status: 'backlog' }, after: { verifyCmd: 'npm run iki', status: 'todo', task: { fileOwnership: { count: 19 } } } })
    // yalnız değişen alt alanlar
    expect(Object.keys(sides('updateIssue').after.task)).toEqual(['fileOwnership'])

    expect((await send(id, { task: { verifyCmd: null, taskCode: 'F1' } })).statusCode).toBe(200)
    expect(sides('updateIssue')).toMatchObject({ before: { verifyCmd: 'npm run iki' }, after: { verifyCmd: null, task: { taskCode: 'F1' } } })

    // fark 4 KB sınırını aşsa bile komut kalır (JSON kaçışıyla uzayan metinler)
    const long = '\ud800'.repeat(500)
    const over = await send(id, { title: '\ud800'.repeat(200), task: { verifyCmd: long } })
    expect(over.statusCode, over.body).toBe(200)
    expect(sides('updateIssue').after).toMatchObject({ truncated: true, verifyCmd: long })
  })

  it('AC-11: denetim satırı görev listelerini tam yazar; yalnız 4 KB sınırını aşan tarafta sayı ve özet olur', async () => {
    const { p, a } = await lockEnv()
    const mid = ['a'.repeat(250), 'b'.repeat(40)]
    const next = ['c'.repeat(250)]
    const big = Array.from({ length: 20 }, (_, n) => `${n}`.padEnd(250, 'd'))
    const summary = { count: 20, sha256: expect.any(String) }
    const last = (action: string) => {
      const r = w.env.auditRows(`action='${action}' AND result='ok'`).at(-1)!
      return { before: JSON.parse(r.before ?? 'null') as Row, after: JSON.parse(r.after ?? 'null') as Row }
    }
    const created = await a.req('POST', '/issues', { body: { projectId: p.id, title: 'ajan işi', task: { fileOwnership: mid } }, headers: { 'idempotency-key': idemKey() } })
    expect(created.statusCode, created.body).toBe(201)
    expect(last('createIssue').after.task).toEqual({ fileOwnership: mid })

    const id = body(created).id as string
    const send = async (task: Row) => {
      const r = await a.req('PATCH', `/issues/${id}`, { body: { task }, headers: { 'if-match': await etag({ id }) } })
      expect(r.statusCode, r.body).toBe(200)
      const sides = last('updateIssue')
      return [sides.before.task, sides.after.task]
    }
    expect(await send({ fileOwnership: next })).toEqual([{ fileOwnership: mid }, { fileOwnership: next }])
    expect(await send({ fileOwnership: null })).toEqual([{ fileOwnership: next }, { fileOwnership: null }])
    expect(await send({ fileOwnership: ['x'] })).toEqual([{ fileOwnership: null }, { fileOwnership: ['x'] }])
    expect(await send({ fileOwnership: big })).toEqual([{ fileOwnership: ['x'] }, { fileOwnership: summary }])
    expect(await send({ fileOwnership: mid })).toEqual([{ fileOwnership: summary }, { fileOwnership: mid }])
    expect(last('updateIssue').before).not.toHaveProperty('truncated')
  })

  it('AC-11: dolu verifyCmd\'i yalnız CEO ve işi açan ajan değiştirir', async () => {
    const { p, a } = await lockEnv()
    const other = await w.agent('dev-b', ['read', 'write:issues'])
    const made = body(await a.req('POST', '/issues', { body: { projectId: p.id, title: 'ajan işi', task: { verifyCmd: 'npm test' } }, headers: { 'idempotency-key': idemKey() } })) as { id: string }
    const set = async (who: Agent, task: Row) => who.req('PATCH', `/issues/${made.id}`, { body: { task }, headers: { 'if-match': await etag(made) } })
    for (const task of [{ verifyCmd: 'rm' }, { verifyCmd: null }]) expect(subcode(await set(other, task))).toEqual([409, 'verify_cmd_protected'])
    expect((await set(other, { verifyCmd: 'npm test', taskCode: 'x' })).statusCode).toBe(200)
    expect((await set(a, { verifyCmd: 'npm run lint' })).statusCode).toBe(200)
    expect((await ceoPatch(made, { task: { verifyCmd: null } })).statusCode).toBe(200)
    expect((await set(other, { verifyCmd: 'npm ci' })).statusCode).toBe(200)
  })
})
