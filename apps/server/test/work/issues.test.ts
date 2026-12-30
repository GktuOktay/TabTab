import { afterEach, describe, expect, it } from 'vitest'
import { Issue as IssueSchema } from '@tabtab/api-contract'
import { body, etagOf, idemKey, problem, workEnv, type Issue, type Project, type WorkEnv } from './env.js'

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
