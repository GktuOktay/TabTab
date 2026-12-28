import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import { call, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, problem } from '../work/env.js'

// spec-0011 AC-1/AC-2: `write:projects` yalnız açıkça, tüm projelerle ve en çok 90 günle verilir; tüm verme yolları aynı kuraldan geçer.

let m: McpEnv
afterEach(async () => m?.close())

const errs = (r: { json(): unknown }) => (r.json() as { errors?: Array<{ path: string; message: string }> }).errors ?? []
const tokenCount = (): number => m.count('agent_token')
const grant = (over: Record<string, unknown> = {}) => ({ scopes: ['read', 'write:projects'], projects: ['*'], ttlDays: 30, ...over })

async function mkAgent(id = 'arch') {
  expect((await m.ceo('POST', '/agents', { body: { id, displayName: id } })).statusCode).toBe(201)
}

describe('AC-2 createToken (REST)', () => {
  it('liste + write:projects 422 scopes; "*" + 91 gün 422 ttlDays; "*" + 90 gün başarı; redde agent_token sayısı sabit', async () => {
    m = await mcpEnv()
    await mkAgent()
    const post = async (g: Record<string, unknown>) => m.ceo('POST', '/agents/arch/tokens', { body: { ...g, ...(await m.signedFor({ subjectType: 'token', subjectId: 'arch', bind: g })) } })
    const before = tokenCount()
    const sr = await m.project('SR')
    const list = await post(grant({ projects: [sr.id] })).catch((e: unknown) => e)
    // challenge `bind` yolu kuralı zaten reddeder (sign/options 422); doğrudan uca assertion'sız gidilir
    expect(String(list)).toContain('422')
    const direct = await m.ceo('POST', '/agents/arch/tokens', { body: grant({ projects: [sr.id] }) })
    expect(direct.statusCode).toBe(422)
    expect(errs(direct)).toEqual([{ path: 'scopes', message: 'write:projects requires projects "*"' }])
    const long = await m.ceo('POST', '/agents/arch/tokens', { body: grant({ ttlDays: 91 }) })
    expect(long.statusCode).toBe(422)
    expect(errs(long)).toEqual([{ path: 'ttlDays', message: 'ttlDays must be 1..90 with write:projects' }])
    expect(tokenCount()).toBe(before)
    const ok = await post(grant({ ttlDays: 90 }))
    expect(ok.statusCode, ok.body).toBe(201)
    expect(tokenCount()).toBe(before + 1)
  })

  it('agency-gate kimliği + write:projects 422', async () => {
    m = await mcpEnv()
    expect((await m.ceo('POST', '/agents', { body: { id: 'agency-gate', displayName: 'Gate' } })).statusCode).toBe(201)
    const before = tokenCount()
    const r = await m.ceo('POST', '/agents/agency-gate/tokens', { body: { scopes: ['read', 'write:comments', 'write:projects'], projects: ['*'], ttlDays: 30 } })
    expect(r.statusCode).toBe(422)
    expect(tokenCount()).toBe(before)
  })
})

describe('AC-2 challenge bind', () => {
  it('sign/options write:projects + liste için 422 scopes, 91 gün için 422 ttlDays', async () => {
    m = await mcpEnv()
    await mkAgent()
    const sr = await m.project('SR')
    const opt = (bind: Record<string, unknown>) => m.ceo('POST', '/sign/options', { body: { subjectType: 'token', subjectId: 'arch', bind } })
    const a = await opt(grant({ projects: [sr.id] }))
    expect([a.statusCode, errs(a)[0]?.path]).toEqual([422, 'scopes'])
    const b = await opt(grant({ ttlDays: 91 }))
    expect([b.statusCode, errs(b)[0]?.path]).toEqual([422, 'ttlDays'])
    expect((await opt(grant({ ttlDays: 90 }))).statusCode).toBe(200)
  })
})

describe('AC-1/AC-2 claude-connect', () => {
  it('kapsamsız issue: write:projects ve gate:* yok', async () => {
    m = await mcpEnv()
    const out = body<{ tokenId: string }>(await m.ceo('POST', '/setup/claude-connect', { body: {} }))
    const list = body<Array<{ id: string; tokens: Array<{ id: string; scopes: string[] }> }>>(await m.ceo('GET', '/agents'))
    const tok = list.find((a) => a.id === 'claude-code')!.tokens.find((t) => t.id === out.tokenId)!
    expect(tok.scopes).toContain('read')
    expect(tok.scopes).not.toContain('write:projects')
    expect(tok.scopes.some((s) => s.startsWith('gate:'))).toBe(false)
  })

  it('açık kapsam: liste 422 scopes; "*" + 91 gün 422 ttlDays; "*" + 90 gün başarı; redde ajan ve token satırı sabit', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const connect = (b: Record<string, unknown>) => m.ceo('POST', '/setup/claude-connect', { body: b })
    const agents = (): number => m.count('agent')
    const a0 = agents()
    const t0 = tokenCount()
    const l = await connect({ scopes: ['read', 'write:projects'], projects: [sr.id], ttlDays: 30 })
    expect([l.statusCode, errs(l)[0]?.path]).toEqual([422, 'scopes'])
    const t = await connect({ scopes: ['read', 'write:projects'], projects: '*', ttlDays: 91 })
    expect([t.statusCode, errs(t)[0]?.path]).toEqual([422, 'ttlDays'])
    const noTtl = await connect({ scopes: ['read', 'write:projects'] }) // varsayılan 365 gün > 90
    expect(noTtl.statusCode).toBe(422)
    expect([agents(), tokenCount()]).toEqual([a0, t0])
    const ok = await connect({ scopes: ['read', 'write:projects'], projects: '*', ttlDays: 90 })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(tokenCount()).toBe(t0 + 1)
  })
})

describe('AC-2 verme yolları ve eski kod', () => {
  it('normalizeGrant( çağrıları yalnız createToken, challenge bind ve claude-connect yollarında', () => {
    const dir = new URL('../../src/', import.meta.url).pathname
    const hits: string[] = []
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (p.endsWith('.ts') && /normalizeGrant\(/.test(readFileSync(p, 'utf8'))) hits.push(p.slice(dir.length))
      }
    }
    walk(dir)
    expect(hits.sort()).toEqual(['agents/service.ts', 'setup/claude-connect.ts'])
  })

  it('bilinmeyen kapsamlı (write:future) DB token\'ı corrupt_grant ile kapalı; revokeToken başarılı, revoked_at dolu', async () => {
    m = await mcpEnv()
    const a = await m.agent('old', ['read'])
    m.env.db.prepare('UPDATE agent_token SET scopes = ? WHERE id = ?').run(JSON.stringify(['read', 'write:future']), a.tokenId)
    const r = await asSystem(() => m.env.services.agents.authenticateBearer(a.token, 'mcp'))
    expect(r).toMatchObject({ ok: false, reason: 'corrupt_grant' })
    const http = await a.req('GET', '/projects')
    expect(http.statusCode).toBe(401)
    expect(problem(http).code).toBe('unauthenticated')
    expect((await m.ceo('DELETE', `/agents/old/tokens/${a.tokenId}`, { body: { reason: 'geri alma' } })).statusCode).toBe(204)
    const row = m.env.db.prepare('SELECT revoked_at FROM agent_token WHERE id = ?').get(a.tokenId) as { revoked_at: string | null }
    expect(row.revoked_at).not.toBeNull()
    void call
  })
})
