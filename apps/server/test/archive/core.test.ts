import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, idemKey, problem, workEnv, type WorkEnv } from '../work/env.js'
import { countRows, seedApproval, seedClaim, seedQuestion, seedSpec } from './seed.js'

// spec-0018 AC-1 (REQ-1,2,9), K-2 (yazma koruması), K-4 (API), kenar-durumlar D-5.

let w: WorkEnv
afterEach(async () => w?.close())

const patch = async (code: string, b: unknown) => w.ceoMatch('PATCH', `/projects/${code}`, etagOf(await w.ceo('GET', `/projects/${code}`)), b)
const PROJECT_TABLES = ['issue', 'question', 'approval', 'spec', 'issue_claim', 'phase', 'issue_state', 'label', 'project_counter']

describe('AC-1: arşivleme', () => {
  it('200: status archived, archived_at dolu, bağlı satırlar silinmez, tek archiveProject denetimi, yanıtta işlemde hesaplanan sayılar', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const dev = await w.agent('dev', ['read', 'write:issues'])
    const issue = await w.issue(p.id)
    seedQuestion(w, p.id)
    seedQuestion(w, p.id, 'answered')
    seedApproval(w, p.id)
    seedSpec(w, p.id)
    seedClaim(w, issue.id, dev.id)
    const before = Object.fromEntries(PROJECT_TABLES.map((t) => [t, countRows(w, t)]))

    const r = await patch('SR', { status: 'archived' })
    expect(r.statusCode, r.body).toBe(200)
    const v = body(r)
    expect(v.status).toBe('archived')
    expect(typeof v.archivedAt).toBe('string')
    expect(v.archiveCounts).toEqual({ openQuestions: 1, pendingApprovals: 1, pendingSignatures: 1, activeClaims: 1 })
    const row = w.env.db.prepare('SELECT status, archived_at FROM project WHERE id = ?').get(p.id) as { status: string; archived_at: string | null }
    expect(row.status).toBe('archived')
    expect(row.archived_at).toBe(v.archivedAt)
    expect(Object.fromEntries(PROJECT_TABLES.map((t) => [t, countRows(w, t)]))).toEqual(before)
    const rows = w.env.auditRows("action IN ('archiveProject','unarchiveProject','updateProject') AND record_id = ?", p.id)
    expect(rows.map((a) => a.action)).toEqual(['archiveProject'])
    expect(r.headers['x-audit-id']).toBe(rows[0]!.id)
  })

  it('sayılar arşivleme işleminde yeniden hesaplanır; önizleme yalnız bilgidir (önizleme sonrası eklenen soru sayılır)', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    seedQuestion(w, p.id)
    const pre = await w.ceo('GET', '/projects/SR/archive-preview')
    expect(pre.statusCode).toBe(200)
    expect(body(pre)).toEqual({ openQuestions: 1, pendingApprovals: 0, pendingSignatures: 0, activeClaims: 0 })
    seedQuestion(w, p.id)
    expect(body(await patch('SR', { status: 'archived' })).archiveCounts.openQuestions).toBe(2)
    expect(countRows(w, 'project', 'archived_at IS NOT NULL')).toBe(1)
  })

  it('arşivlenmiş projeyi yeniden arşivleme: değişiklik yok, sürüm artmaz, denetim olayı yok', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await patch('SR', { status: 'archived' })
    const cur = w.env.db.prepare('SELECT version, updated_at, archived_at FROM project WHERE id = ?').get(p.id)
    const audits = countRows(w, 'audit_event', "result = 'ok'")
    const again = await patch('SR', { status: 'archived' })
    expect(again.statusCode).toBe(200)
    expect(again.headers['x-audit-id']).toBeUndefined()
    expect(w.env.db.prepare('SELECT version, updated_at, archived_at FROM project WHERE id = ?').get(p.id)).toEqual(cur)
    expect(countRows(w, 'audit_event', "result = 'ok'")).toBe(audits)
  })

  it('arşivden çıkarma: status active, archived_at NULL, tek unarchiveProject denetimi', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await patch('SR', { status: 'archived' })
    const r = await patch('SR', { status: 'active' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ status: 'active', archivedAt: null })
    expect(body(r).archiveCounts).toBeUndefined()
    expect(w.env.db.prepare('SELECT status, archived_at FROM project WHERE id = ?').get(p.id)).toEqual({ status: 'active', archived_at: null })
    expect(w.env.auditRows("record_id = ? AND action IN ('archiveProject','unarchiveProject')", p.id).map((a) => a.action)).toEqual(['archiveProject', 'unarchiveProject'])
  })

  it('arşivlide yalnız {status:active}: başka alan ya da durum 409 project_archived, satır ve denetim değişmez', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await patch('SR', { status: 'archived' })
    const cur = w.env.db.prepare('SELECT * FROM project WHERE id = ?').get(p.id)
    const audits = countRows(w, 'audit_event', "result = 'ok'")
    for (const b of [{ title: 'Yeni' }, { status: 'paused' }, { status: 'active', title: 'Yeni' }, { color: '#112233' }]) {
      const r = await patch('SR', b)
      expect(r.statusCode, JSON.stringify(b)).toBe(409)
      expect(problem(r)).toMatchObject({ code: 'rule_violation', subcode: 'project_archived' })
    }
    expect(w.env.db.prepare('SELECT * FROM project WHERE id = ?').get(p.id)).toEqual(cur)
    expect(countRows(w, 'audit_event', "result = 'ok'")).toBe(audits)
  })

  it('ajan: PATCH arşivle 403, önizleme 403 (kapsamı ne olursa olsun); bilinmeyen proje CEO için 404', async () => {
    w = await workEnv()
    await w.project('SR')
    const ag = await w.agent('dev', ['read', 'write:issues', 'write:projects'])
    const etag = etagOf(await w.ceo('GET', '/projects/SR'))
    expect((await ag.req('PATCH', '/projects/SR', { body: { status: 'archived' }, headers: { 'if-match': etag } })).statusCode).toBe(403)
    expect((await ag.req('GET', '/projects/SR/archive-preview')).statusCode).toBe(403)
    expect(countRows(w, 'project', 'archived_at IS NOT NULL')).toBe(0)
    expect((await w.ceo('GET', '/projects/ZZ/archive-preview')).statusCode).toBe(404)
  })

  it('arşivli kodla yeni proje reddedilir (kod kalıcı)', async () => {
    w = await workEnv()
    await w.project('SR')
    await patch('SR', { status: 'archived' })
    const r = await w.ceo('POST', '/projects', { body: { code: 'SR', title: 'Aynı', startDate: '2026-01-01', targetDate: '2026-12-31' } })
    expect(r.statusCode).toBe(409)
    expect(problem(r).code).toBe('rule_violation')
    expect(countRows(w, 'project')).toBe(1)
  })
})

describe('K-4: okuma (arşivli yalnız CEO, adlandırılınca)', () => {
  it('GET /projects varsayılan gizler; includeArchived=true yalnız CEO; ajanda yok sayılır; GET /projects/{kod} CEO 200, ajan 404', async () => {
    w = await workEnv()
    await w.project('SR')
    await w.project('TW')
    const ag = await w.agent('reader', ['read'])
    await patch('TW', { status: 'archived' })
    const keys = (r: { body: string }) => (JSON.parse(r.body).items as Array<{ key: string }>).map((i) => i.key)
    expect(keys(await w.ceo('GET', '/projects'))).toEqual(['SR'])
    expect(keys(await w.ceo('GET', '/projects?includeArchived=true'))).toEqual(['SR', 'TW'])
    expect(keys(await ag.req('GET', '/projects?includeArchived=true'))).toEqual(['SR'])
    const one = await w.ceo('GET', '/projects/TW')
    expect(one.statusCode).toBe(200)
    expect(body(one)).toMatchObject({ status: 'archived' })
    expect(body(one).archivedAt).toEqual(expect.any(String))
    expect((await ag.req('GET', '/projects/TW')).statusCode).toBe(404)
    expect((await ag.req('GET', `/projects/${body(one).id}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', '/projects/TW/states')).statusCode).toBe(200)
    expect((await ag.req('GET', '/projects/TW/states')).statusCode).toBe(404)
  })

  it('müşteri görünümü: arşivli proje 404 ve listede yok (CEO bile)', async () => {
    w = await workEnv()
    await w.project('SR', { visibility: 'customer' })
    await w.project('TW', { visibility: 'customer' })
    await patch('TW', { status: 'archived' })
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBeLessThan(300)
    expect((await w.ceo('GET', '/projects/TW')).statusCode).toBe(404)
    const list = JSON.parse((await w.ceo('GET', '/projects?includeArchived=true')).body).items as Array<{ key: string }>
    expect(list.map((i) => i.key)).toEqual(['SR'])
  })
})

describe('K-2: yazma koruması (mustProject)', () => {
  it('arşivli projeye yazma: CEO ve kapsamdaki ajan 409 project_archived; kapsam dışı ajan 404; satır eklenmez', async () => {
    w = await workEnv()
    const p = await w.project('TW')
    await w.project('SR')
    const inScope = await w.agent('dev', ['read', 'write:issues'], ['TW'])
    const outScope = await w.agent('other', ['read', 'write:issues'], ['SR'])
    await patch('TW', { status: 'archived' })
    const issues = countRows(w, 'issue')
    const c = await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'x' } })
    expect(c.statusCode, c.body).toBe(409)
    expect(problem(c)).toMatchObject({ code: 'rule_violation', subcode: 'project_archived' })
    const a = await inScope.req('POST', '/issues', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })
    expect(a.statusCode, a.body).toBe(409)
    expect(problem(a)).toMatchObject({ code: 'rule_violation', subcode: 'project_archived' })
    const o = await outScope.req('POST', '/issues', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })
    expect(o.statusCode, o.body).toBe(404)
    expect(countRows(w, 'issue')).toBe(issues)
  })

  it('proje alt yazmaları (bağlantı, etiket, cycle, WIP) arşivlide 409; arşivden çıkarınca yeniden çalışır', async () => {
    w = await workEnv()
    const p = await w.project('TW')
    await patch('TW', { status: 'archived' })
    const stateId = p.states[0]!.id
    const rs = [
      await w.ceo('POST', '/projects/TW/links', { body: { label: 'a', url: 'https://example.com' } }),
      await w.ceo('POST', '/labels', { body: { projectId: p.id, name: 'yeni', color: '#112233' }, headers: { 'idempotency-key': idemKey() } }),
      await w.ceo('POST', '/cycles', { body: { projectId: p.id, name: 'C', start: '2026-01-01', end: '2026-02-01' }, headers: { 'idempotency-key': idemKey() } }),
      await w.ceo('PATCH', `/projects/TW/states/${stateId}`, { body: { wipLimit: 3 } }),
    ]
    for (const r of rs) {
      expect(r.statusCode, r.body).toBe(409)
      expect(problem(r).subcode).toBe('project_archived')
    }
    expect((await patch('TW', { status: 'active' })).statusCode).toBe(200)
    expect((await w.ceo('POST', '/projects/TW/links', { body: { label: 'a', url: 'https://example.com' } })).statusCode).toBe(201)
  })
})
