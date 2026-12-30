import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineTool, type ToolDef } from '../../../src/mcp/registry.js'
import { TOOLS } from '../../../src/mcp/tools/index.js'
import { identityEnv, type Env } from '../../auth/env.js'
import { anchorsSpooled, holdLock, queued, until } from '../testdb.js'

// Y1 ve Y18'in MCP kolu (spec-0031 Ek A): idempotency anahtarı araç çağrısında da önce eklenir, sonra karar verilir.

let e: Env
let token: string
let projectId: string
let mcpUrl: string
const tools = TOOLS as unknown as ToolDef[]
const toolCount = tools.length

interface Result {
  isError?: boolean
  structuredContent?: Record<string, unknown>
  _meta?: Record<string, unknown>
}

async function call(name: string, args: Record<string, unknown>): Promise<Result> {
  const r = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  })
  return ((await r.json()) as { result: Result }).result
}

const count = (sql: string) => (e.db.prepare(sql).get() as { n: number }).n
const issues = () => count('SELECT count(*) n FROM issue')
const rows = () => count('SELECT count(*) n FROM t')
const create = (key: string) => call('create_issue', { projectId, title: 'Yarış işi', idempotencyKey: key })
const code = (r: Result) => r.structuredContent?.code

// Önce COMMIT eder, sonra düşer: dış dünyaya hata, veritabanında kayıt.
const failsAfterCommit = defineTool({
  name: 'test_fails_after_commit', title: 'test', description: 'test',
  input: z.object({ idempotencyKey: z.string() }).strict(), output: z.object({ ok: z.boolean() }).strict(),
  action: 'createIssue', recordType: 'issue', write: true,
  handler: async () => {
    await e.adb.tx(() => e.adb.run("INSERT INTO t (v) VALUES ('x')"))
    throw new Error('COMMIT sonrası')
  },
}) as unknown as ToolDef

beforeAll(async () => {
  e = identityEnv()
  e.db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  tools.push(failsAfterCommit)
  await e.seedAdmin()
  const { auth, session } = await e.enroll()
  expect((await e.req('POST', '/agents', { session, body: { id: 'yaris', displayName: 'yaris' } })).statusCode).toBe(201)
  const grant = { scopes: ['read', 'write:issues'], projects: ['*'], ttlDays: 14 }
  const s = await e.signed(session, auth, { subjectType: 'token', subjectId: 'yaris', bind: grant })
  token = ((await e.req('POST', '/agents/yaris/tokens', { session, body: { ...grant, ...s } })).json() as { token: string }).token
  const project = await e.req('POST', '/projects', { session, body: { code: 'YR', title: 'Yarış', startDate: '2026-01-01', targetDate: '2026-12-31' } })
  expect(project.statusCode, project.body).toBe(201)
  projectId = (project.json() as { id: string }).id
  await e.app.listen({ port: 0, host: '127.0.0.1' })
  mcpUrl = `http://127.0.0.1:${(e.app.server.address() as AddressInfo).port}/mcp`
  // `last_used_at` dakikada bir yazılır: kilit tutulurken senkron yazma kalmasın.
  expect((await e.req('GET', '/projects', { headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200)
  await anchorsSpooled(e.db)
  // Ajanın ilk sayılan isteği sayaç yazımını arka planda başlatır (spec-0041); testler boş sırayla başlar.
  await until(() => queued(e.adb) === 0, 4_000)
})
afterAll(async () => {
  tools.length = toolCount
  await e.close()
})
beforeEach(() => {
  e.db.exec('DELETE FROM t; UPDATE agent_token SET revoked_at = NULL, revoked_reason = NULL')
})

describe('Y1: MCP idempotency', () => {
  it('aynı anahtar ve gövde paralel: 1 kayıt; ötekiler in_flight ya da saklanan yanıt', async () => {
    const before = issues()
    const lock = holdLock(e.path)
    let rs: Result[]
    try {
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const p = Promise.all(Array.from({ length: 10 }, () => create('mcp-yaris-paralel')))
      await until(() => queued(e.adb) === 10, 4_000)
      lock.release()
      rs = await p
    } finally {
      try { lock.release() } catch { /* zaten bırakıldı */ }
    }
    expect(issues()).toBe(before + 1)
    const ok = rs.filter((r) => !r.isError)
    expect(ok.length).toBeGreaterThan(0)
    expect(new Set(ok.map((r) => r.structuredContent?.id)).size).toBe(1)
    for (const r of rs.filter((x) => x.isError)) expect(code(r)).toBe('idempotency_in_flight')
  })

  it('anahtar sırada beklerken token iptali: saklanan yanıt verilmez, 401', async () => {
    const first = await create('mcp-yaris-iptal')
    expect(first.isError).toBeFalsy()
    const before = issues()
    const lock = holdLock(e.path)
    let r: Result
    try {
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const p = create('mcp-yaris-iptal')
      await until(() => queued(e.adb) === 1, 4_000)
      expect(lock.sql("UPDATE agent_token SET revoked_at = '2026-01-01', revoked_reason = 'ceo'")).toBeGreaterThan(0)
      lock.release()
      r = await p
    } finally {
      try { lock.release() } catch { /* zaten bırakıldı */ }
    }
    expect([r.isError, r.structuredContent?.status]).toEqual([true, 401])
    expect(JSON.stringify(r)).not.toContain(first.structuredContent!.id as string)
    expect(issues()).toBe(before)
  })
})

describe('Y18: MCP, COMMIT sonrası hata', () => {
  it('yineleme idempotent_replay_secret alır (isError); ikinci etki yok', async () => {
    const send = () => call('test_fails_after_commit', { idempotencyKey: 'mcp-yaris-commit' })
    expect(code(await send())).toBe('internal_error')
    const again = await send()
    expect([again.isError, code(again)]).toEqual([true, 'idempotent_replay_secret'])
    expect(rows()).toBe(1)
  })

  it('anahtar kapanamazsa sonuç değişmez; yineleme ikinci kayıt açmaz', async () => {
    const before = issues()
    e.db.exec("CREATE TRIGGER idem_kapanmaz BEFORE UPDATE OF response_json ON idempotency_key BEGIN SELECT RAISE(ABORT, 'x'); END")
    try {
      expect((await create('mcp-yaris-kapanmaz')).isError).toBeFalsy()
      expect(code(await create('mcp-yaris-kapanmaz'))).toBe('idempotency_in_flight')
      expect(issues()).toBe(before + 1)
    } finally {
      e.db.exec('DROP TRIGGER idem_kapanmaz')
    }
  })
})
