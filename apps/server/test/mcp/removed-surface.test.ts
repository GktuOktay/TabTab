import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// spec-0029 AC-4, AC-5: runner ve ajan kiti uçları ve aracı sunulmaz.
let m: McpEnv
afterEach(async () => m?.close())

describe('spec-0029 kaldırılan yüzey', () => {
  it('AC-4: kaldırılan uçlar CEO oturumuyla ve ajan token\'ıyla 404', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const gone = [
      ['GET', '/agent/inbox?wait=0'], ['POST', '/agent/runner-runs'], ['POST', '/agent/runner-runs/start'],
      ['GET', '/runner/settings'], ['PATCH', '/runner/settings'], ['GET', '/runner/metrics'], ['POST', '/runner/baseline'],
      ['GET', `/projects/${p.id}/agent-kit`], ['GET', `/projects/${p.id}/agent-kit.zip`],
    ] as const
    for (const [method, path] of gone) {
      const opts = method === 'GET' ? {} : { body: {} }
      expect((await m.ceo(method, path, opts)).statusCode, `ceo ${method} ${path}`).toBe(404)
      expect((await a.req(method, path, opts)).statusCode, `agent ${method} ${path}`).toBe(404)
    }
  })

  it('AC-5: tools/list içinde get_agent_guide yok, iş özeti araçları var', async () => {
    m = await mcpEnv()
    const a = await m.agent('dev-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const names = (await c.listTools()).tools.map((t) => t.name)
    expect(names).not.toContain('get_agent_guide')
    expect(names).toEqual(expect.arrayContaining(['save_work_summary', 'get_work_summary']))
    expect((await call(c, 'get_agent_guide', { projectId: 'SR' })).isError).toBe(true)
  })
})
