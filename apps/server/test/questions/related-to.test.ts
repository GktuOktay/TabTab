import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, idemKey } from '../work/env.js'

// spec-0029 AC-10 (REQ-9): relatedTo üst kayda bağlar; yeni soruda origin_session_key boş kalır.
let m: McpEnv
afterEach(async () => m?.close())

type A = Awaited<ReturnType<McpEnv['agent']>>
const ask = async (a: A, projectId: string, title: string, extra: Record<string, unknown> = {}) => {
  const r = await a.req('POST', '/questions', { body: { projectId, title, body: 'x', options: [{ label: 'A', pros: 'a', cons: 'b' }, { label: 'B', pros: 'a', cons: 'b' }], ...extra }, headers: { 'idempotency-key': idemKey() } })
  return { status: r.statusCode, ...body<{ id: string; key: string }>(r) }
}
const link = (id: string) => m.env.db.prepare('SELECT parent_kind, parent_id, origin_session_key FROM question WHERE id = ?').get(id)

describe('soru relatedTo', () => {
  it('anahtar ve id ile üst işe bağlanır; runner_active satırı olsa bile origin_session_key null', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const issue = await m.issue(sr.id, { title: 'İş', status: 'doing', assignee: 'dev-a' })
    m.env.db.prepare("INSERT INTO runner_active (agent_id, item_kind, item_id, started_at) VALUES ('dev-a', 'issue', ?, ?)").run(issue.id, new Date().toISOString())
    for (const ref of [issue.key, issue.id]) {
      const q = await ask(a, sr.id, `bağlı ${ref}`, { relatedTo: ref })
      expect(q.status).toBe(201)
      expect(link(q.id)).toEqual({ parent_kind: 'issue', parent_id: issue.id, origin_session_key: null })
    }
    const free = await ask(a, sr.id, 'bağsız')
    expect(link(free.id)).toEqual({ parent_kind: null, parent_id: null, origin_session_key: null })
  })

  it('bilinmeyen relatedTo 422; başka projenin işi bulunamaz', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const other = await m.issue(tt.id, { title: 'Başka', status: 'todo' })
    expect((await ask(a, sr.id, 'x', { relatedTo: 'SR-999' })).status).toBe(422)
    expect((await ask(a, sr.id, 'y', { relatedTo: other.key })).status).toBe(422)
  })

  it('arşivlenmiş iş relatedTo olamaz: 422', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const old = await m.issue(sr.id, { title: 'Eski', status: 'todo' })
    m.env.db.prepare('UPDATE issue SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), old.id)
    expect((await ask(a, sr.id, 'x', { relatedTo: old.key })).status).toBe(422)
  })
})
