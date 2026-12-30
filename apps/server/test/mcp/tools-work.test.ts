import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// İş alanı araçları (§9.2): get_project, list_issues, create_issue, update_issue, move_issue, list_cycles_modules.
let m: McpEnv
afterEach(async () => m?.close())

describe('proje ve iş araçları', () => {
  it('get_project: durumlar, etiketler, cycle/modül; açıklama untrusted; kapsam dışı not_found', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR', { description: 'AÇIKLAMA' })
    const tt = await m.project('TT')
    const a = await m.agent('narrow', ['read'], ['SR'])
    const c = await m.client(a.token)
    const r = await call(c, 'get_project', { idOrCode: 'SR' })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(r.s.project).toMatchObject({ id: sr.id, code: 'SR', status: 'active' })
    expect(r.s.states.map((s: { slug: string }) => s.slug)).toEqual(expect.arrayContaining(['backlog', 'todo', 'doing', 'done']))
    expect(r.s.untrusted.description).toBe('AÇIKLAMA')
    expect(JSON.stringify(r.s.project)).not.toContain('AÇIKLAMA')
    expect((await call(c, 'get_project', { idOrCode: tt.key })).s.code).toBe('not_found')
    const cm = await call(c, 'list_cycles_modules', { projectId: 'SR' })
    expect(Object.keys(cm.s).sort()).toEqual(['cycles', 'labels', 'modules', 'untrusted'])
    expect((await call(c, 'list_cycles_modules', { projectId: tt.id })).s.code).toBe('not_found')
  })

  it('create_issue → get_issue → update_issue → move_issue; sürüm çakışması 412; denetim satırları via=mcp; durum update_issue ile değişmez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const created = await call(c, 'create_issue', { projectId: p.id, title: 'Yeni iş', body: 'gövde', priority: 'high', estimate: 3, due: '2026-12-01', assignee: 'dev-a', idempotencyKey: idem() })
    expect(created.isError, JSON.stringify(created.s)).toBe(false)
    expect(created.s).toMatchObject({ key: 'SR-1', status: 'backlog', blockedBy: [], version: 1 })
    const got = await call(c, 'get_issue', { idOrKey: created.s.key })
    expect(got.s.issue).toMatchObject({ priority: 'high', assignees: ['dev-a'] })

    const upd = await call(c, 'update_issue', { id: created.s.id, ifRowVersion: 1, patch: { title: 'Yeni başlık', estimate: 5 } })
    expect(upd.s).toMatchObject({ id: created.s.id, version: 2 })
    expect(upd.s.changed).toEqual(expect.arrayContaining(['title', 'estimate']))
    const stale = await call(c, 'update_issue', { id: created.s.id, ifRowVersion: 1, patch: { title: 'x' } })
    expect(stale.s).toMatchObject({ code: 'precondition_failed', status: 412 })
    expect((await call(c, 'update_issue', { id: created.s.id, ifRowVersion: 2, patch: {} })).isError).toBe(true)

    const mv = await call(c, 'move_issue', { id: created.s.key, ifRowVersion: 2, status: 'doing' })
    expect(mv.s).toMatchObject({ status: 'doing', version: 3 })
    expect((await m.ceo('GET', `/issues/${created.s.id}`)).json()).toMatchObject({ status: 'doing', title: 'Yeni başlık' })

    const rows = m.env.auditRows("actor_id='dev-a' AND result='ok'")
    expect(rows.map((r) => [r.action, r.via])).toEqual([
      ['createIssue', 'mcp'],
      ['updateIssue', 'mcp'],
      ['moveIssue', 'mcp'],
    ])
    expect(rows[0]!.id).toBe(created.meta.auditId)
  })

  it('move_issue: imzasız spec\'e bağlı iş başlatılamaz (spec_unsigned); create_issue bağlı işi blocked açar ve blockedBy döner', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 1)
    const a = await m.agent('dev-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const created = await call(c, 'create_issue', { projectId: p.id, title: 'Spec bağlı', status: 'todo', specRef: spec.id, idempotencyKey: idem() })
    expect(created.s).toMatchObject({ status: 'blocked', blockedBy: [spec.key] })
    const mv = await call(c, 'move_issue', { id: created.s.id, ifRowVersion: created.s.version, status: 'doing' })
    expect(mv.isError).toBe(true)
    expect(mv.s.code === 'spec_unsigned' || mv.s.code === 'rule_violation').toBe(true)
  })

  it('list_issues: süzgeçler, sayfalama, sort ayrıştırma; kapsam dışı proje görünmez', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    await m.agent('dev-a', ['read'])
    for (let i = 0; i < 3; i++) await m.issue(sr.id, { title: `İş ${i}`, assignee: 'dev-a', priority: i === 0 ? 'urgent' : 'low' })
    await m.issue(tt.id, { title: 'Gizli' })
    const a = await m.agent('narrow', ['read'], ['SR'])
    const c = await m.client(a.token)
    const all = await call(c, 'list_issues', {})
    expect(all.s.total).toBe(3)
    expect(all.s.items[0]).toHaveProperty('version')
    const p1 = await call(c, 'list_issues', { limit: 2 })
    expect(p1.s.items).toHaveLength(2)
    expect(p1.s.nextCursor).toEqual(expect.any(String))
    const p2 = await call(c, 'list_issues', { limit: 2, cursor: p1.s.nextCursor })
    expect(p2.s.items).toHaveLength(1)
    expect((await call(c, 'list_issues', { assignee: 'dev-a', sort: 'priority:asc', status: ['backlog'] })).s.total).toBe(3)
    expect((await call(c, 'list_issues', { q: 'İş 1' })).s.total).toBe(1)
    expect((await call(c, 'list_issues', { sort: 'bogus:asc' })).s.code).toBe('validation_failed')
    expect((await call(c, 'list_issues', { project: 'TT' })).s.total).toBe(0)
    expect((await call(c, 'list_issues', { cursor: '!!' })).isError).toBe(true)
    expect((await call(c, 'list_issues', { limit: 201 })).isError).toBe(true)
  })

  it('kapsam: write:issues yoksa create/update/move scope_missing + denied satırı; okuma ajanı yazamaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id)
    const a = await m.agent('reader', ['read'])
    const c = await m.client(a.token)
    const before = m.env.auditRows("result='denied'").length
    for (const [name, args] of [
      ['create_issue', { projectId: p.id, title: 'x', idempotencyKey: idem() }],
      ['update_issue', { id: i.id, ifRowVersion: 1, patch: { title: 'x' } }],
      ['move_issue', { id: i.id, ifRowVersion: 1, status: 'doing' }],
    ] as const) {
      const r = await call(c, name, args)
      expect(r.s, name).toMatchObject({ code: 'scope_missing', status: 403 })
    }
    const rows = m.env.auditRows("result='denied'")
    expect(rows).toHaveLength(before + 3)
    expect(rows.slice(-3).map((r) => [r.action, r.via, r.actor_id])).toEqual([
      ['createIssue', 'mcp', 'reader'],
      ['updateIssue', 'mcp', 'reader'],
      ['moveIssue', 'mcp', 'reader'],
    ])
  })
})

describe('iş-spec bağı güncelleme kuralı', () => {
  it('AC-3: update_issue ile bağlı işin bağı kaldırılamaz; her ret denetlenir, token çalışmaya devam eder', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 1)
    const i = await m.issue(p.id, { specRef: spec.id })
    const a = await m.agent('dev-a', ALL_SCOPES)
    const c = await m.client(a.token)
    for (let n = 1; n <= 5; n++) {
      const r = await call(c, 'update_issue', { id: i.id, ifRowVersion: 1, patch: { specRef: null } })
      expect(r.s, r.text).toMatchObject({ code: 'rule_violation', status: 409, subcode: 'spec_unsigned' })
    }
    expect(m.env.auditRows("action='updateIssue' AND result='denied' AND actor_id='dev-a'")).toHaveLength(5)
    const after = await call(c, 'get_issue', { idOrKey: i.id })
    expect(after.isError, after.text).toBe(false)
    expect((await m.ceo('GET', `/issues/${i.id}`)).json()).toMatchObject({ specRef: spec.key, rowVersion: 1 })
  })
})
