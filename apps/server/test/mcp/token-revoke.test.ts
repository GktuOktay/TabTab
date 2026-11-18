import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// KA-19: token iptal edilince, süresi dolunca ya da ajan duraklatılınca MCP bir sonraki istekte 401 verir (durumsuz, tek kod); REST'te de 401.
let m: McpEnv
afterEach(async () => m?.close())

const auth = (t: string) => ({ authorization: `Bearer ${t}` })

describe('KA-19: oturum düşmesi = bir sonraki çağrı 401', () => {
  it('iptal: list_projects başarılı, DELETE /agents/{id}/tokens/{tokenId} sonrası MCP 401 ve REST 401', async () => {
    m = await mcpEnv()
    await m.project('SR')
    const a = await m.agent('claude-a', ['read'])
    const c = await m.client(a.token)
    expect((await call(c, 'list_projects')).isError).toBe(false)
    expect((await m.raw(auth(a.token))).status).toBe(200)
    const del = await m.ceo('DELETE', `/agents/${a.id}/tokens/${a.tokenId}`, { body: { reason: 'sızdı' } })
    expect(del.statusCode, del.body).toBe(204)
    const r = await m.raw(auth(a.token))
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toContain('invalid_token')
    expect((await call(c, 'list_projects')).isError).toBe(true)
    expect((await a.req('GET', '/projects')).statusCode).toBe(401)
  })

  it('süresi geçmiş token: 401', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'], ['*'], 1)
    expect((await m.raw(auth(a.token))).status).toBe(200)
    m.env.clock.set(new Date(m.env.clock.now().getTime() + 25 * 3600_000).toISOString())
    expect((await m.raw(auth(a.token))).status).toBe(401)
    expect((await a.req('GET', '/projects')).statusCode).toBe(401)
  })

  it('duraklatılmış ajan: 401; devam ettirilince yeniden 200', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ALL_SCOPES)
    expect((await m.ceo('POST', `/agents/${a.id}:pause`, { body: {} })).statusCode).toBe(200)
    expect((await m.raw(auth(a.token))).status).toBe(401)
    expect((await a.req('GET', '/projects')).statusCode).toBe(401)
    expect((await m.ceo('POST', `/agents/${a.id}:resume`, { body: {} })).statusCode).toBe(200)
    expect((await m.raw(auth(a.token))).status).toBe(200)
  })

  it('yalnız iptal edilen token düşer: aynı ajanın ikinci token\'ı çalışır', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    const b = await m.agent('claude-b', ['read'])
    expect((await m.ceo('DELETE', `/agents/${a.id}/tokens/${a.tokenId}`, { body: { reason: 'x' } })).statusCode).toBe(204)
    expect((await m.raw(auth(a.token))).status).toBe(401)
    expect((await m.raw(auth(b.token))).status).toBe(200)
  })
})
