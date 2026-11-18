import { afterEach, describe, expect, it } from 'vitest'
import { COOKIE_NAME } from '../../src/auth/sessions.js'
import { mcpEnv, type McpEnv } from './env.js'

// T-23 (§9, KA-19, KA-21): SDK istemcisiyle uçtan uca. Token yok/iptal 401, yanlış Origin 403, kapsam süzgeci, denetim.
let m: McpEnv
afterEach(async () => m?.close())

const structured = (r: unknown) => (r as { structuredContent: Record<string, any> }).structuredContent // eslint-disable-line @typescript-eslint/no-explicit-any
const isError = (r: unknown) => (r as { isError?: boolean }).isError === true
const JSONH = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' }

describe('kimlik (Bearer, her çağrıda)', () => {
  it('Bearer yok 401 (çerez olsa da yok sayılır), çerez + Bearer 400, bozuk token 401, WWW-Authenticate', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    const none = await m.raw({})
    expect(none.status).toBe(401)
    expect(none.headers.get('www-authenticate')).toBe('Bearer')
    expect((await m.raw({ cookie: `${COOKIE_NAME}=${m.session.cookie}` })).status).toBe(401)
    const both = await m.raw({ cookie: `${COOKIE_NAME}=x`, authorization: `Bearer ${a.token}` })
    expect(both.status).toBe(400)
    expect(((await both.json()) as { code: string }).code).toBe('ambiguous_auth')
    const bad = await m.raw({ authorization: 'Bearer tt_agent_nope' })
    expect(bad.status).toBe(401)
    expect(bad.headers.get('www-authenticate')).toContain('invalid_token')
    expect((await m.raw({ authorization: `Bearer ${a.token}` })).status).toBe(200)
  })

  it('KA-19: token iptal edilince bir sonraki çağrı 401', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    const c = await m.client(a.token)
    expect(isError(await c.callTool({ name: 'list_projects', arguments: {} }))).toBe(false)
    const del = await m.ceo('DELETE', `/agents/${a.id}/tokens/${a.tokenId}`, { body: { reason: 'sızdı' } })
    expect(del.statusCode, del.body).toBe(204)
    expect((await m.raw({ authorization: `Bearer ${a.token}` })).status).toBe(401)
    await expect(c.callTool({ name: 'list_projects', arguments: {} })).rejects.toThrow()
  })

  it('B-8: izinli olmayan kaynak adres 401', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    const r = await m.env.app.inject({ method: 'POST', url: '/mcp', remoteAddress: '10.9.9.9', headers: { host: 'tabtab.home.arpa', authorization: `Bearer ${a.token}`, ...JSONH }, payload: LIST })
    expect(r.statusCode).toBe(401)
  })
})

describe('DNS rebinding (Origin/Host)', () => {
  it('yabancı Origin 403, doğru Origin geçer; yabancı Host 421; GET/DELETE 405', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    const auth = { authorization: `Bearer ${a.token}` }
    expect((await m.raw({ ...auth, origin: 'https://evil.example' })).status).toBe(403)
    expect((await m.raw({ ...auth, origin: 'http://127.0.0.1:1234' })).status).toBe(403)
    expect((await m.raw({ ...auth, origin: 'https://tabtab.home.arpa' })).status).toBe(200)
    const r = await m.env.app.inject({ method: 'POST', url: '/mcp', headers: { host: 'evil.example', ...auth, ...JSONH }, payload: LIST })
    expect(r.statusCode).toBe(421)
    expect((await fetch(m.url, { method: 'GET', headers: { ...auth, accept: 'text/event-stream' } })).status).toBe(405)
    expect((await fetch(m.url, { method: 'DELETE', headers: auth })).status).toBe(405)
  })
})

describe('araçlar', () => {
  it('tools/list: yalnız iki örnek araç, JSON Schema, oturum başlığı yok', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    const c = await m.client(a.token)
    const { tools } = await c.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(['get_issue', 'list_projects'])
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object')
      expect(t.outputSchema?.type).toBe('object')
    }
    const r = await m.raw({ authorization: `Bearer ${a.token}` })
    expect(r.headers.get('mcp-session-id')).toBeNull()
  })

  it('list_projects ajanın proje kapsamıyla süzülür', async () => {
    m = await mcpEnv()
    await m.project('SR')
    await m.project('TT')
    const narrow = await m.agent('narrow', ['read'], ['SR'])
    const wide = await m.agent('wide', ['read'], ['*'])
    const names = async (t: string) => structured(await (await m.client(t)).callTool({ name: 'list_projects', arguments: {} })).items.map((p: { code: string }) => p.code).sort()
    expect(await names(narrow.token)).toEqual(['SR'])
    expect(await names(wide.token)).toEqual(['SR', 'TT'])
    const item = structured(await (await m.client(wide.token)).callTool({ name: 'list_projects', arguments: {} })).items[0]
    expect(Object.keys(item).sort()).toEqual(['code', 'id', 'status', 'title'])
  })

  it('get_issue: kapsam içi tam kayıt (untrusted ayrı), kapsam dışı ve yok not_found; sürüm yanıtta', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const i1 = await m.issue(sr.id, { title: 'Birinci', body: 'gövde metni' })
    const i2 = await m.issue(tt.id, { title: 'Gizli' })
    const cm = await m.ceo('POST', `/issues/${i1.id}/comments`, { body: { text: 'merhaba' } })
    expect(cm.statusCode, cm.body).toBe(201)
    const a = await m.agent('narrow', ['read'], ['SR'])
    const c = await m.client(a.token)
    const ok = await c.callTool({ name: 'get_issue', arguments: { idOrKey: i1.key } })
    expect(isError(ok)).toBe(false)
    const s = structured(ok)
    expect(s.issue).toMatchObject({ id: i1.id, key: i1.key, title: 'Birinci', projectId: sr.id })
    expect(typeof s.version).toBe('number')
    expect(s.untrusted.description).toBe('gövde metni')
    expect(s.untrusted.comments[0]).toMatchObject({ text: 'merhaba' })
    expect(s.issue.description).toBeUndefined()
    expect((ok as { content: Array<{ text: string }> }).content[0]!.text).not.toContain('gövde')
    for (const ref of [i2.key, i2.id, 'SR-9999']) {
      const r = await c.callTool({ name: 'get_issue', arguments: { idOrKey: ref } })
      expect(isError(r), ref).toBe(true)
      expect(structured(r)).toMatchObject({ code: 'not_found', status: 404 })
      expect(structured(r)).not.toHaveProperty('untrusted')
    }
  })

  it('girdi şeması strict: bilinmeyen alan, boş anahtar ve eksik alan araç hatası', async () => {
    m = await mcpEnv()
    const a = await m.agent('agent-a', ['read'])
    const c = await m.client(a.token)
    for (const args of [{ idOrKey: '' }, { idOrKey: 'SR-1', x: 1 }, {}]) {
      const r = await c.callTool({ name: 'get_issue', arguments: args }).catch(() => ({ isError: true }))
      expect(isError(r), JSON.stringify(args)).toBe(true)
    }
  })
})

describe('denetim', () => {
  it('kapsamsız ajan (read yok): scope_missing hata biçimi + tek denied satırı, ajan kimliğiyle', async () => {
    m = await mcpEnv()
    const a = await m.agent('writer', ['write:issues'])
    const c = await m.client(a.token)
    const before = m.env.auditRows("result='denied'").length
    const r = await c.callTool({ name: 'list_projects', arguments: {} })
    expect(isError(r)).toBe(true)
    const e = structured(r)
    expect(e).toMatchObject({ code: 'scope_missing', status: 403 })
    const rows = m.env.auditRows("result='denied'")
    expect(rows).toHaveLength(before + 1)
    const row = rows.at(-1)!
    expect(row).toMatchObject({ action: 'readRecords', actor_id: 'writer', result: 'denied' })
    expect(row.id).toBe(e.auditId)
    expect(JSON.parse(row.payload_json)).toEqual({ code: 'scope_missing' })
  })

  it('okuma araçları başarıda satır yazmaz (§9.2); kapsam dışı okuma 404 sayaç (satır yok)', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const i2 = await m.issue(tt.id)
    await m.issue(sr.id)
    const a = await m.agent('narrow', ['read'], ['SR'])
    const c = await m.client(a.token)
    const n = m.env.auditRows().length
    await c.callTool({ name: 'list_projects', arguments: {} })
    await c.callTool({ name: 'get_issue', arguments: { idOrKey: i2.key } })
    expect(m.env.auditRows()).toHaveLength(n)
  })
})
