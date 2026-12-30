import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineTool, type ToolDef } from '../../../src/mcp/registry.js'
import { TOOLS } from '../../../src/mcp/tools/index.js'
import { identityEnv, type Env, type Session } from '../../auth/env.js'
import { addApiRoutes, anchorsSpooled, holdLock, queued, until } from '../testdb.js'

// Y13 (spec-0031 Ek B): yazma sırada beklerken yetki düşer ya da bakım açılır; en dış işlemin ilk komutu yetkiyi yeniden okur.

let e: Env
let ceo: Session
let agent: { tokenId: string; token: string }
let projectId: string
let mcpUrl: string
const tools = TOOLS as unknown as ToolDef[]
const toolCount = tools.length

const add = (v: string) => e.adb.run('INSERT INTO t (v) VALUES (?)', [v])
const rows = () => (e.db.prepare('SELECT v FROM t ORDER BY id').all() as Array<{ v: string }>).map((r) => r.v)
const denied = () => e.auditRows("result = 'denied'").length
const bearer = () => ({ authorization: `Bearer ${agent.token}` })

const testTool = (name: string, write: boolean) =>
  defineTool({
    name, title: name, description: 'test', input: z.object({ v: z.string() }).strict(), output: z.object({ ok: z.boolean() }).strict(),
    action: write ? 'addGlossaryTerm' : 'readRecords', recordType: 'glossary_term', write,
    handler: async (_c, i) => { await add(i.v); return { value: { ok: true }, summary: 'ok' } },
  }) as unknown as ToolDef

async function tool(name: string): Promise<{ status: number; body: string }> {
  const r = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...bearer() },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { v: 'mcp' } } }),
  })
  return { status: r.status, body: await r.text() }
}

beforeAll(async () => {
  e = identityEnv()
  e.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  const config = { action: 'addGlossaryTerm', recordType: 'glossary_term' }
  addApiRoutes(e.app, [
    { method: 'POST', url: '/test-write', config, handler: async (request) => { await add((request.body as { v: string }).v); return { ok: true } } },
    { method: 'POST', url: '/test-public', config: { auth: 'public' }, handler: async () => { await add('public'); return { ok: true } } },
    { method: 'POST', url: '/auth/test-public', config: { auth: 'public' }, handler: async () => { await add('giriş'); return { ok: true } } },
    { method: 'GET', url: '/test-read', config: { action: 'readRecords', recordType: 'glossary_term' }, handler: async () => { await add('yan etki'); return { ok: true } } },
    { method: 'POST', url: '/test-critical', config, handler: async () => {
      await add('ilk')
      await e.adb.tx(() => add('kritik'), { critical: true })
      return { ok: true }
    } },
  ])
  tools.push(testTool('test_write', true), testTool('test_read', false))
  await e.seedAdmin()
  const { auth, session } = await e.enroll()
  ceo = session
  expect((await e.req('POST', '/agents', { session, body: { id: 'yaris', displayName: 'yaris' } })).statusCode).toBe(201)
  const grant = { scopes: ['read', 'write:docs'], projects: ['*'], ttlDays: 14 }
  const s = await e.signed(session, auth, { subjectType: 'token', subjectId: 'yaris', bind: grant })
  agent = (await e.req('POST', '/agents/yaris/tokens', { session, body: { ...grant, ...s } })).json() as typeof agent
  const project = await e.req('POST', '/projects', { session, body: { code: 'YR', title: 'Yarış', startDate: '2026-01-01', targetDate: '2026-12-31' } })
  expect(project.statusCode, project.body).toBe(201)
  projectId = (project.json() as { id: string }).id
  await e.app.listen({ port: 0, host: '127.0.0.1' })
  mcpUrl = `http://127.0.0.1:${(e.app.server.address() as AddressInfo).port}/mcp`
  // `last_used_at` ve `last_seen_at` dakikada bir yazılır: kilit tutulurken senkron yazma kalmasın.
  expect((await e.req('GET', '/projects', { headers: bearer() })).statusCode).toBe(200)
  await anchorsSpooled(e.db)
  // Ajanın ilk sayılan isteği sayaç yazımını arka planda başlatır (spec-0041); testler boş sırayla başlar.
  await until(() => queued(e.adb) === 0, 4_000)
})
afterAll(async () => {
  tools.length = toolCount
  await e.close()
})
beforeEach(() => {
  e.db.exec("DELETE FROM glossary_term; DELETE FROM t; DELETE FROM system_flag WHERE key = 'maintenance'; UPDATE agent_token SET revoked_at = NULL, revoked_reason = NULL; UPDATE agent SET paused_at = NULL; UPDATE session SET revoked_at = NULL")
})

const MAINTENANCE = "INSERT INTO system_flag (key, value, updated_at) VALUES ('maintenance', '1', '2026-01-01')"
const REVOKE = "UPDATE agent_token SET revoked_at = '2026-01-01', revoked_reason = 'ceo'"
const PAUSE = "UPDATE agent SET paused_at = '2026-01-01' WHERE id = 'yaris'"

/** İstek sıradayken `sql` COMMIT olur, sonra sıra açılır. */
async function whileQueued<T>(sql: string | null, send: () => Promise<T>, waiting = 1): Promise<T> {
  const lock = holdLock(e.path)
  try {
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = send()
    await until(() => queued(e.adb) === waiting, 4_000)
    if (sql !== null) expect(lock.sql(sql)).toBeGreaterThan(0)
    lock.release()
    return await p
  } catch (error) {
    try { lock.release() } catch { /* zaten bırakıldı */ }
    throw error
  }
}
const asAgent = () => e.req('POST', '/test-write', { headers: bearer(), body: { v: 'rest' } })
const asCeo = () => e.req('POST', '/test-write', { session: ceo, body: { v: 'rest' } })

describe('Y13: sırada beklerken', () => {
  it.each([
    ['token iptali', REVOKE, asAgent, 401, 'unauthenticated'],
    ['ajan duraklatma', PAUSE, asAgent, 401, 'unauthenticated'],
    ['oturum iptali', "UPDATE session SET revoked_at = '2026-01-01'", asCeo, 401, 'unauthenticated'],
    ['bakım (ajan)', MAINTENANCE, asAgent, 503, 'maintenance'],
    ['bakım (CEO)', MAINTENANCE, asCeo, 503, 'maintenance'],
  ] as const)('REST POST, %s: 0 satır ve bir ret kaydı', async (_n, sql, send, status, code) => {
    const before = denied()
    const r = await whileQueued(sql, send)
    expect([r.statusCode, (r.json() as { code: string }).code]).toEqual([status, code])
    expect(rows()).toEqual([])
    expect(denied()).toBe(before + 1)
  })

  it.each([
    ['token iptali', REVOKE, '"status":401'],
    ['ajan duraklatma', PAUSE, '"status":401'],
    ['bakım', MAINTENANCE, '"status":503'],
  ])('MCP aracı, %s: 0 satır ve bir ret kaydı', async (_n, sql, status) => {
    const before = denied()
    const r = await whileQueued(sql, () => tool('test_write'))
    expect(r.body).toContain('"isError":true')
    expect(r.body).toContain(status)
    expect(rows()).toEqual([])
    expect(denied()).toBe(before + 1)
  })

  it('public yazma bakımda 503; /auth/* muaftır', async () => {
    const r = await whileQueued(MAINTENANCE, () => e.req('POST', '/test-public', { body: {} }))
    expect([r.statusCode, (r.json() as { code: string }).code]).toEqual([503, 'maintenance'])
    expect(rows()).toEqual([])
    e.db.exec("DELETE FROM system_flag WHERE key = 'maintenance'")
    expect((await whileQueued(MAINTENANCE, () => e.req('POST', '/auth/test-public', { body: {} }))).statusCode).toBe(200)
    expect(rows()).toEqual(['giriş'])
  })

  it('yan etki olarak yazan GET ve write:false araç bakımda çalışır, iptalde çalışmaz', async () => {
    const read = () => e.req('GET', '/test-read', { headers: bearer() })
    expect((await whileQueued(MAINTENANCE, read)).statusCode).toBe(200)
    expect((await tool('test_read')).body).toContain('"ok":true')
    expect(rows()).toEqual(['yan etki', 'mcp'])
    expect((await whileQueued(REVOKE, read)).statusCode).toBe(401)
    expect(rows()).toHaveLength(2)
  })

  it('daha önce COMMIT olmuş istekte critical yetkiyi yeniden okur', async () => {
    // İlk COMMIT ile critical işlem arasında iptal: ilk satırı gören tetikleyici token'ı düşürür.
    e.db.exec("CREATE TRIGGER t_revoke AFTER INSERT ON t WHEN NEW.v = 'ilk' BEGIN UPDATE agent_token SET revoked_at = '2026-01-01', revoked_reason = 'ceo'; END")
    try {
      const r = await e.req('POST', '/test-critical', { headers: bearer(), body: {} })
      expect(r.statusCode).toBe(401)
      expect(rows()).toEqual(['ilk'])
    } finally {
      e.db.exec('DROP TRIGGER t_revoke')
    }
  })

  it('MCP: sıra süresi dolunca write_busy, status 503, başlıksız', async () => {
    const lock = holdLock(e.path)
    const r = await tool('test_write')
    lock.release()
    expect(r.status).toBe(200)
    expect(r.body).toContain('write_busy')
    expect(r.body).toContain('"status":503')
    expect(rows()).toEqual([])
  })
})

// Aynı kol gerçek bir modülün ucunda (spec-0031 T1d-3): `POST /glossary`.
describe('Y13: POST /glossary', () => {
  const terms = () => (e.db.prepare('SELECT count(*) n FROM glossary_term').get() as { n: number }).n
  const addTerm = (headers: Record<string, string> = {}) => () => e.req('POST', '/glossary', { headers: { ...bearer(), ...headers }, body: { projectId, term: 'Pano', definition: 'x' } })
  const asSession = () => e.req('POST', '/glossary', { session: ceo, body: { projectId, term: 'Pano', definition: 'x' } })

  it.each([
    ['token iptali', REVOKE, addTerm(), 401, 'unauthenticated'],
    ['oturum iptali', "UPDATE session SET revoked_at = '2026-01-01'", asSession, 401, 'unauthenticated'],
    ['ajan duraklatma', PAUSE, addTerm(), 401, 'unauthenticated'],
    ['bakım', MAINTENANCE, addTerm(), 503, 'maintenance'],
  ] as const)('%s: 0 terim ve bir ret kaydı', async (_n, sql, send, status, code) => {
    const before = denied()
    const r = await whileQueued(sql, send)
    expect([r.statusCode, (r.json() as { code: string }).code]).toEqual([status, code])
    expect(terms()).toBe(0)
    expect(denied()).toBe(before + 1)
  })

  it('aynı terimi paralel ekleme: 1 başarı, 1 duplicate, 1 satır', async () => {
    const rs = await whileQueued(null, () => Promise.all([addTerm()(), asSession()]), 2)
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 422])
    expect(rs.find((r) => r.statusCode === 422)!.body).toContain('duplicate')
    expect(terms()).toBe(1)
  })

  it('aynı Idempotency-Key ile paralel iki istek: 1 satır', async () => {
    const send = addTerm({ 'idempotency-key': 'glossary-yaris-0001' })
    const rs = await whileQueued(null, () => Promise.all([send(), send()]), 2)
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409])
    expect(terms()).toBe(1)
  })
})
