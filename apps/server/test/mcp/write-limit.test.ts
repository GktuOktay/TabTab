import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// §9.1/§11: yazma araçları token başına 30/dk; okuma araçları bu sayaca girmez. Her başarılı yazma tek `ok` denetim satırı (via=mcp, ajan kimliği).
let m: McpEnv
afterEach(async () => m?.close())

describe('yazma limiti 30/dk', () => {
  it('31. yazma 429 rate_limited (denied satırı yok); başka token etkilenmez; okuma araçları sayaca girmez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id)
    const a = await m.agent('writer-a', ALL_SCOPES)
    const b = await m.agent('writer-b', ALL_SCOPES)
    const c = await m.client(a.token)
    const before = m.env.auditRows().length
    for (let n = 1; n <= 30; n++) {
      const r = await call(c, 'comment', { recordType: 'issue', id: i.id, text: `yorum ${n}` })
      expect(r.isError, `#${n} ${JSON.stringify(r.s)}`).toBe(false)
    }
    const over = await call(c, 'comment', { recordType: 'issue', id: i.id, text: 'otuz bir' })
    expect(over.isError).toBe(true)
    expect(over.s).toMatchObject({ code: 'rate_limited', status: 429 })
    expect(m.env.auditRows("action='addIssueComment' AND actor_id='writer-a'")).toHaveLength(30)
    expect(m.env.auditRows().length).toBe(before + 30)
    expect(m.env.auditRows("result='denied'")).toHaveLength(0)
    // okuma limite takılmaz (token başına genel limit 120/dk içinde)
    expect((await call(c, 'list_projects')).isError).toBe(false)
    // diğer token'ın sayacı ayrı
    expect((await call(await m.client(b.token), 'comment', { recordType: 'issue', id: i.id, text: 'b' })).isError).toBe(false)
  })

  it('her yazma aracı bir ok satırı yazar: eylem adı, aktör, via=mcp, token', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dec = await m.decision(p.id)
    const a = await m.agent('writer-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const key = (n: string) => `audit-${n}-12345678`
    const steps: Array<[string, Record<string, unknown>, string]> = [
      ['create_issue', { projectId: p.id, title: 'x', idempotencyKey: key('i') }, 'createIssue'],
      ['ask_question', { projectId: p.id, title: 'q', idempotencyKey: key('q') }, 'createQuestion'],
      ['request_approval', { projectId: p.id, type: 'deploy', action: 'a', impact: 'i', reversible: true, evidence: [], idempotencyKey: key('a') }, 'requestApproval'],
      ['create_spec_from_decision', { decisionId: dec.id, body: '# b', lane: 1, idempotencyKey: key('s') }, 'createSpecFromDecision'],
    ]
    for (const [tool, args, action] of steps) {
      const n = m.env.auditRows(`actor_id='writer-a' AND action='${action}'`).length
      const r = await call(c, tool, args)
      expect(r.isError, `${tool} ${JSON.stringify(r.s)}`).toBe(false)
      const rows = m.env.auditRows(`actor_id='writer-a' AND action='${action}'`)
      expect(rows, tool).toHaveLength(n + 1)
      expect(rows.at(-1)).toMatchObject({ actor_kind: 'agent', via: 'mcp', result: 'ok', token_id: a.tokenId })
      expect(rows.at(-1)!.id).toBe(r.meta.auditId)
    }
    // okuma araçları başarıda satır yazmaz
    const n = m.env.auditRows().length
    for (const [tool, args] of [['list_projects', {}], ['list_issues', {}], ['get_my_audit', {}], ['get_context', { projectId: p.id }]] as const) await call(c, tool, args)
    expect(m.env.auditRows()).toHaveLength(n)
  })
})
