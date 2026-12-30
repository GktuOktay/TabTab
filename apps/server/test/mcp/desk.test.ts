import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { asSystem } from '../helpers.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, describe, expect, it } from 'vitest'
import { TOOLS } from '../../src/mcp/tools/index.js'
import { deskTools } from '../../src/mcp/desk.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// spec-0034: yalın adres `/mcp/desk` ve iki adreste ortak yineleme anahtarı / proje kodu kuralları.
let m: McpEnv
const clients: Client[] = []
afterEach(async () => {
  await Promise.allSettled(clients.splice(0).map((c) => c.close()))
  await m?.close()
})

const LEAN = [
  ...['get_answers_since', 'ack_answers', 'list_available_work', 'get_issue', 'get_work_summary', 'get_spec', 'get_decision', 'get_question', 'get_approval', 'list_deliveries', 'read_document', 'search_records'],
  ...['ask_question', 'reply_to_question', 'create_issue', 'move_issue', 'update_issue', 'comment', 'claim_issue', 'renew_claim', 'release_claim', 'create_spec_from_decision', 'revise_spec', 'submit_spec', 'record_gate_result', 'close_finding', 'create_delivery', 'update_delivery', 'create_report', 'request_approval', 'request_git_action', 'save_work_summary'],
].sort()

const desk = async (token: string): Promise<Client> => {
  const c = new Client({ name: 'test', version: '0.0.0' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${m.url}/desk`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  clients.push(c)
  return c
}

describe('AC-1 yalın adres yalnız yalın seti sunar', () => {
  it('tools/list 32 ad; set dışı araç /mcp/desk’te çalışmaz, /mcp’de çalışır', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('claude-a', [...ALL_SCOPES, 'write:projects'])
    const d = await desk(a.token)
    expect(LEAN).toHaveLength(32)
    expect((await d.listTools()).tools.map((t) => t.name).sort()).toEqual(LEAN)
    const args = { anchorProjectId: p.id, code: 'NEWP', title: 'Yeni', startDate: '2026-01-01', targetDate: '2026-12-31', idempotencyKey: idem() }
    const before = m.count('project_request')
    expect((await call(d, 'create_project', args)).isError).toBe(true)
    expect(m.count('project_request')).toBe(before)
    const ok = await call(await m.client(a.token), 'create_project', args)
    expect(ok.isError, ok.text).toBe(false)
    expect(m.count('project_request')).toBe(before + 1)
  })

  it('yalın listede araç karşılığı olmayan ad yüksek sesle kırılır', () => {
    expect(() => deskTools(TOOLS.filter((t) => t.name !== 'comment'))).toThrow(/comment/)
  })
})

const JSONH = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' }

describe.each(['/mcp', '/mcp/desk'])('AC-3 ortak denetimler: %s', (path) => {
  it('Host, Origin, Bearer, çerez, kaynak, iptal, GET/DELETE, kapsam, bakım', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id)
    const a = await m.agent('claude-a', ['read'])
    const w = await m.agent('writer-a', ALL_SCOPES)
    const auth = { authorization: `Bearer ${a.token}` }
    const post = (headers: Record<string, string>, remoteAddress = '127.0.0.1') =>
      m.env.app.inject({ method: 'POST', url: path, remoteAddress, headers: { host: 'tabtab.home.arpa', ...JSONH, ...headers }, payload: LIST })
    expect((await post(auth)).statusCode).toBe(200)
    expect((await post({ ...auth, host: 'evil.example' })).statusCode).toBe(421)
    expect((await post({ ...auth, origin: 'https://evil.example' })).statusCode).toBe(403)
    expect((await post({})).statusCode).toBe(401)
    expect((await post({ ...auth, cookie: '__Host-tt_sid=x' })).statusCode).toBe(400)
    expect((await post(auth, '10.9.9.9')).statusCode).toBe(401)
    for (const method of ['GET', 'DELETE'] as const) {
      const r = await m.env.app.inject({ method, url: path, headers: { host: 'tabtab.home.arpa', ...auth } })
      expect([r.statusCode, r.headers.allow]).toEqual([405, 'POST'])
    }
    const connect = async (token: string): Promise<Client> => (path === '/mcp' ? m.client(token) : desk(token))
    const args = { recordType: 'issue', id: i.id, text: 'yorum' }
    const denied = await call(await connect(a.token), 'comment', args)
    expect(denied.s).toMatchObject({ code: 'scope_missing', status: 403 })
    expect(m.env.auditRows("result='denied' AND actor_id='claude-a'")).toHaveLength(1)
    const wc = await connect(w.token)
    await asSystem(() => m.env.services.updates.setMaintenance(true))
    expect((await call(wc, 'comment', args)).s).toMatchObject({ code: 'maintenance', status: 503 })
    await asSystem(() => m.env.services.updates.setMaintenance(false))
    expect((await m.ceo('DELETE', `/agents/${a.id}/tokens/${a.tokenId}`, { body: { reason: 'sızdı' } })).statusCode).toBe(204)
    expect((await post(auth)).statusCode).toBe(401)
  })
})

describe('AC-4 yazma sayacı iki adres için ortak', () => {
  it('30 yazma /mcp, 31’inci /mcp/desk’te rate_limited', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id)
    const a = await m.agent('writer-a', ALL_SCOPES)
    const c = await m.client(a.token)
    for (let n = 1; n <= 30; n++) expect((await call(c, 'comment', { recordType: 'issue', id: i.id, text: `y${n}` })).isError).toBe(false)
    expect((await call(await desk(a.token), 'comment', { recordType: 'issue', id: i.id, text: 'otuz bir' })).s).toMatchObject({ code: 'rate_limited', status: 429 })
  })
})

describe('AC-9 yineleme anahtarı', () => {
  it('comment tek yorum bırakır; release_claim aynı sonucu döner', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id, { status: 'todo' })
    const a = await m.agent('writer-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const key = idem()
    const args = { recordType: 'issue', id: i.id, text: 'bir', idempotencyKey: key }
    const before = m.count('comment')
    const first = await call(c, 'comment', args)
    const again = await call(await desk(a.token), 'comment', args)
    expect([first.isError, again.s]).toEqual([false, first.s])
    expect(m.count('comment')).toBe(before + 1)
    expect((await call(c, 'comment', { ...args, text: 'iki' })).s).toMatchObject({ code: 'idempotency_mismatch', status: 422 })

    const claim = await call(c, 'claim_issue', { issue: i.id })
    expect(claim.isError, claim.text).toBe(false)
    const rel = { claimId: claim.s.claimId, idempotencyKey: idem() }
    const r1 = await call(c, 'release_claim', rel)
    m.env.clock.set(new Date(m.env.clock.now().getTime() + 60_000).toISOString())
    const r2 = await call(c, 'release_claim', rel)
    expect(r1.s).toEqual({ claimId: rel.claimId, released: true, alreadyReleased: false })
    expect(r2.s).toEqual(r1.s)
  })

  it('renew_claim ve ack_answers anahtar almaz ve bunu söyler', async () => {
    const manifest = TOOLS.filter((t) => t.name === 'renew_claim' || t.name === 'ack_answers')
    expect(manifest).toHaveLength(2)
    for (const t of manifest) {
      expect(t.description, t.name).toContain('A retry needs no idempotency key.')
      expect(Object.keys(t.input.shape), t.name).not.toContain('idempotencyKey')
    }
  })
})

describe('AC-10 create_issue proje kodu', () => {
  it('ULID, kod, eski kod; kapsam dışı ve olmayan aynı 404; arşivli 409', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    for (const code of ['AR', 'OT', 'OA']) await m.project(code)
    m.env.db.exec(`INSERT INTO project_key_alias (project_id, old_code) SELECT id, code || 'OLD' FROM project WHERE code IN ('SR', 'OT');
      UPDATE project SET archived_at = '2026-01-01T00:00:00.000Z', status = 'archived' WHERE code IN ('AR', 'OA')`)
    const a = await m.agent('writer-a', ALL_SCOPES, ['SR', 'AR'])
    const c = await m.client(a.token)
    const make = (projectId: string) => call(c, 'create_issue', { projectId, title: 'x', idempotencyKey: idem() })
    for (const ref of [sr.id, 'SR', 'SROLD']) {
      const r = await make(ref)
      expect(r.isError, `${ref} ${r.text}`).toBe(false)
      expect(r.s.key).toMatch(/^SR-/)
    }
    const n = m.count('issue')
    for (const ref of ['OT', 'OTOLD', 'OA', 'NOPE']) {
      const r = await make(ref)
      expect([r.isError, r.s.code, r.s.title, r.s.status, r.s.subcode, r.text], ref).toEqual([true, 'not_found', 'Not found', 404, undefined, 'not_found: Not found'])
    }
    expect((await make('AR')).s).toMatchObject({ status: 409, subcode: 'project_archived' })
    expect(m.count('issue')).toBe(n)
  })

  it('proje alanı yalnız kod ve kimlik karakterleri alır', async () => {
    m = await mcpEnv()
    await m.project('SR')
    const c = await m.client((await m.agent('writer-a', ALL_SCOPES, ['SR'])).token)
    const n = m.count('issue')
    for (const projectId of ['S R', 'S\nR']) {
      const r = await call(c, 'create_issue', { projectId, title: 'x', idempotencyKey: idem() })
      expect(r.isError, projectId).toBe(true)
      expect(r.text, projectId).toContain('Input validation error')
    }
    expect(m.count('issue')).toBe(n)
  })
})

describe('iş-spec bağı güncelleme kuralı (/mcp/desk)', () => {
  it('AC-3: update_issue ile bağlı işin bağı kaldırılamaz; her ret denetlenir, token çalışmaya devam eder', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 1)
    const i = await m.issue(p.id, { specRef: spec.id })
    const a = await m.agent('dev-a', ALL_SCOPES)
    const c = await desk(a.token)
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

describe('spec-0043 bağımlılık kilidi (/mcp/desk)', () => {
  it('AC-1 ve AC-10: addDependsOn ekler, move_issue kilitli işi başlatmaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dep = await m.issue(p.id)
    const i = await m.issue(p.id, { status: 'todo' })
    const c = await desk((await m.agent('dev-a', ALL_SCOPES)).token)
    const added = await call(c, 'update_issue', { id: i.id, ifRowVersion: 1, patch: { addDependsOn: [dep.key] } })
    expect(added.s, added.text).toEqual({ id: i.id, version: 1, changed: ['addDependsOn'] })
    const moved = await call(c, 'move_issue', { id: i.id, ifRowVersion: 1, status: 'doing' })
    expect(moved.s, moved.text).toMatchObject({ code: 'rule_violation', status: 409, subcode: 'dependency_open' })
    expect((await call(c, 'get_issue', { idOrKey: i.id })).s).toMatchObject({ version: 1, issue: { status: 'todo', openDependencies: { keys: [dep.key], hidden: 0 } } })
  })
})
