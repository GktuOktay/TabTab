import { AGENCY_GATE_SCOPES } from '@tabtab/domain'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, describe, expect, it } from 'vitest'
import { call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, etagOf, idemKey, problem, type Agent } from '../work/env.js'

// spec-0040 REQ-4/5: kapı ajanının izinli eylemleri, alan ve sahiplik sınırı; REST, /mcp, /mcp/desk.
type Rec = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let m: McpEnv
const clients: Client[] = []
afterEach(async () => {
  await Promise.allSettled(clients.splice(0).map((c) => c.close()))
  await m?.close()
})

async function setup() {
  m = await mcpEnv()
  const p = await m.project('SR')
  const gate = await m.agent('agency-gate', [...AGENCY_GATE_SCOPES])
  const desk = new Client({ name: 'test', version: '0.0.0' })
  await desk.connect(new StreamableHTTPClientTransport(new URL(`${m.url}/desk`), { requestInit: { headers: { authorization: `Bearer ${gate.token}` } } }))
  clients.push(desk)
  const mcp = await m.client(gate.token)
  return { p, gate, mcp, surfaces: [mcp, desk] }
}
const post = (a: Agent, path: string, input: unknown) => a.req('POST', path, { body: input, headers: { 'idempotency-key': idemKey() } })
const patch = async (a: Agent, id: string, input: unknown) => a.req('PATCH', `/issues/${id}`, { body: input, headers: { 'if-match': etagOf(await a.req('GET', `/issues/${id}`)) } })
const postMatch = async (a: Agent, id: string, action: string, input: unknown, kind = 'questions') =>
  a.req('POST', `/${kind}/${id}:${action}`, { body: input, headers: { 'if-match': etagOf(await m.ceo('GET', `/${kind}/${id}`)), 'idempotency-key': idemKey() } })
const snapshot = () => JSON.stringify(['issue', 'question', 'comment', 'issue_claim', 'delivery', 'risk', 'requirement'].map((t) => m.env.db.prepare(`SELECT * FROM ${t}`).all()))
const denied = (x: Awaited<ReturnType<Agent['req']>>) => {
  expect([x.statusCode, problem(x).code], x.body).toEqual([403, 'scope_missing'])
}
const deniedTool = async (c: Client, name: string, args: Rec) => {
  const r = await call(c, name, args)
  expect([r.isError, r.s.code], `${name} ${r.text}`).toEqual([true, 'scope_missing'])
}

describe('AC-3 kapı ajanı iş ve soru açar, kendi açtığını düzeltir', () => {
  it('REST: iki biçimde iş, güncelleme, soru, yanıt, geri çekme, sohbetten iş', async () => {
    const { p, gate } = await setup()
    for (const input of [{ projectId: p.id, title: 'Yalın' }, { projectId: p.id, title: 'Dört alan', body: 'metin', priority: 'high' }]) {
      const r = await post(gate, '/issues', input)
      expect(r.statusCode, r.body).toBe(201)
      expect(body(r).status).toBe('backlog')
      const u = await patch(gate, body(r).id, { title: 'Yeni', body: 'yeni metin' })
      expect(u.statusCode, u.body).toBe(200)
    }
    const q = await post(gate, '/questions', { projectId: p.id, title: 'Soru', options: [{ label: 'A' }] })
    expect(q.statusCode, q.body).toBe(201)
    const got = await m.ceo('GET', `/questions/${body(q).id}`)
    await m.ceoMatch('POST', `/questions/${body(q).id}:clarify`, etagOf(got), { text: 'hangisi' })
    const reply = await postMatch(gate, body(q).id, 'reply', { text: 'yanıt' })
    expect(reply.statusCode, reply.body).toBe(200)
    const wd = await postMatch(gate, body(q).id, 'withdraw', { reason: 'gerek kalmadı' })
    expect(wd.statusCode, wd.body).toBe(200)
    const channels = body<Array<{ id: string; projectId: string | null }>>(await gate.req('GET', '/chat/channels'))
    const list = (Array.isArray(channels) ? channels : (channels as { items: Array<{ id: string; projectId: string | null }> }).items)
    const msg = await post(gate, `/chat/channels/${list.find((c) => c.projectId === p.id)!.id}/messages`, { text: 'Sohbetten iş' })
    const conv = await post(gate, `/chat/messages/${body(msg).id}:convert`, { to: 'issue', title: 'Sohbet işi' })
    expect(conv.statusCode, conv.body).toBe(201)
    expect((m.env.db.prepare("SELECT status FROM issue WHERE title = 'Sohbet işi'").get() as Rec).status).toBe('backlog')
  })

  it('/mcp ve /mcp/desk: iki biçimde iş, güncelleme, soru, yanıt; /mcp geri çekme', async () => {
    const { p, mcp, surfaces } = await setup()
    for (const c of surfaces) {
      for (const input of [{ projectId: p.id, title: 'Yalın' }, { projectId: p.id, title: 'Dört alan', body: 'metin', priority: 'high' }]) {
        const r = await call(c, 'create_issue', { ...input, idempotencyKey: idem() })
        expect([r.isError, r.s.status], r.text).toEqual([false, 'backlog'])
        const u = await call(c, 'update_issue', { id: r.s.id, ifRowVersion: r.s.version, patch: { title: 'Yeni', body: 'yeni' } })
        expect(u.isError, u.text).toBe(false)
      }
      const q = await call(c, 'ask_question', { projectId: p.id, title: 'Soru', options: [{ label: 'A' }], idempotencyKey: idem() })
      expect(q.isError, q.text).toBe(false)
      const got = await m.ceo('GET', `/questions/${q.s.id}`)
      await m.ceoMatch('POST', `/questions/${q.s.id}:clarify`, etagOf(got), { text: 'hangisi' })
      const r = await call(c, 'reply_to_question', { id: q.s.id, text: 'yanıt', idempotencyKey: idem() })
      expect(r.isError, r.text).toBe(false)
      if (c === mcp) {
        const w = await call(c, 'withdraw_question', { id: q.s.id, ifRowVersion: r.s.version, reason: 'gerek kalmadı' })
        expect(w.isError, w.text).toBe(false)
      }
    }
  })
})

describe('AC-4 kapı ajanı sınırın dışındaki isteklerde scope_missing alır', () => {
  async function fixtures() {
    const s = await setup()
    const own = body(await post(s.gate, '/issues', { projectId: s.p.id, title: 'Benim' }))
    const other = await m.issue(s.p.id, { status: 'todo' })
    const writer = await m.agent('writer', ['read', 'write:questions'])
    const q = body(await post(writer, '/questions', { projectId: s.p.id, title: 'Başkasının', options: [{ label: 'A' }] }))
    await m.ceoMatch('POST', `/questions/${q.id}:clarify`, etagOf(await m.ceo('GET', `/questions/${q.id}`)), { text: 'hangisi' })
    const extra: Rec[] = [{ status: 'backlog' }, { status: 'doing' }, { status: 'done' }, { assignee: 'writer' }, { parentId: other.id }, { specRef: 'spec-0001' }, { labels: [] }]
    return { ...s, own, other, q, extra }
  }

  it('REST', async () => {
    const { p, gate, own, other, q, extra } = await fixtures()
    const before = snapshot()
    for (const x of extra) denied(await post(gate, '/issues', { projectId: p.id, title: 'x', ...x }))
    denied(await patch(gate, other.id, { title: 'x' }))
    for (const x of [{ assignee: 'writer' }, { specRef: null }, { priority: 'high' }, { title: 'Benim', paused: true }]) denied(await patch(gate, own.id, x))
    denied(await postMatch(gate, own.id, 'move', { status: 'doing' }, 'issues'))
    denied(await post(gate, '/issues:bulk', { ids: [own.id], patch: { title: 'x' }, ifVersions: { [own.id]: 1 } }))
    denied(await postMatch(gate, q.id, 'reply', { text: 'x' }))
    denied(await postMatch(gate, q.id, 'withdraw', { reason: 'x' }))
    denied(await post(gate, '/deliveries', { projectId: p.id, title: 'x' }))
    denied(await post(gate, '/risks', { projectId: p.id, title: 'x', probability: 1, impact: 1 }))
    denied(await post(gate, '/requirements', { projectId: p.id, title: 'x' }))
    expect(snapshot()).toBe(before)
  })

  it('başkasının sorusunu eski If-Match ile geri çekme de scope_missing alır', async () => {
    const { gate, q } = await fixtures()
    const before = snapshot()
    const headers = { 'if-match': `W/"${q.id}:0"`, 'idempotency-key': idemKey() }
    denied(await gate.req('POST', `/questions/${q.id}:withdraw`, { body: { reason: 'x' }, headers }))
    expect(snapshot()).toBe(before)
  })

  it('/mcp ve /mcp/desk; art arda retler tokenı duraklatmaz', async () => {
    const { p, gate, mcp, surfaces, own, other, q, extra } = await fixtures()
    const before = snapshot()
    for (const c of surfaces) {
      for (const x of extra) await deniedTool(c, 'create_issue', { projectId: p.id, title: 'x', ...x, idempotencyKey: idem() })
      await deniedTool(c, 'update_issue', { id: other.id, ifRowVersion: other.rowVersion, patch: { title: 'x' } })
      // Aynı değeri göndermek de alanı istekte sayar.
      await deniedTool(c, 'update_issue', { id: own.id, ifRowVersion: own.rowVersion, patch: { priority: 'none' } })
      await deniedTool(c, 'claim_issue', { issue: own.id })
      await deniedTool(c, 'move_issue', { id: own.id, ifRowVersion: own.rowVersion, status: 'doing' })
      await deniedTool(c, 'reply_to_question', { id: q.id, text: 'x', idempotencyKey: idem() })
      await deniedTool(c, 'create_delivery', { projectId: p.id, title: 'x', idempotencyKey: idem() })
    }
    await deniedTool(mcp, 'withdraw_question', { id: q.id, ifRowVersion: (m.env.db.prepare('SELECT version FROM question WHERE id = ?').get(q.id) as Rec).version, reason: 'x' })
    await deniedTool(mcp, 'create_risk', { projectId: p.id, title: 'x', probability: 1, impact: 1, idempotencyKey: idem() })
    await deniedTool(mcp, 'create_requirement', { projectId: p.id, title: 'x', idempotencyKey: idem() })
    expect(snapshot()).toBe(before)
    expect((await gate.req('GET', `/issues/${own.id}`)).statusCode).toBe(200)
  })
})

describe('spec-0043 kapı ajanı görev alanı ve bağımlılık yazamaz', () => {
  it('REST ve MCP: task ve addDependsOn reddedilir, hiçbir şey yazılmaz', async () => {
    const { p, gate, surfaces } = await setup()
    const made = body(await post(gate, '/issues', { projectId: p.id, title: 'Kapı işi' }))
    const other = body(await post(gate, '/issues', { projectId: p.id, title: 'Öteki' }))
    const before = snapshot()
    denied(await post(gate, '/issues', { projectId: p.id, title: 'x', task: { verifyCmd: 'npm test' } }))
    denied(await patch(gate, made.id, { task: { verifyCmd: 'npm test' } }))
    for (const c of surfaces) {
      await deniedTool(c, 'create_issue', { projectId: p.id, title: 'x', task: { taskCode: 'F1' }, idempotencyKey: idem() })
      for (const change of [{ task: { taskCode: 'F1' } }, { addDependsOn: [other.key] }]) await deniedTool(c, 'update_issue', { id: made.id, ifRowVersion: made.rowVersion, patch: change })
    }
    expect(snapshot()).toBe(before)
  })
})
