import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// Ajan çalışma kılavuzu: CEO kiti (JSON + zip) proje değerleriyle dolar, sır içermez; ajan `get_agent_guide` ile aynı metni ETag ile alır.
let m: McpEnv
afterEach(async () => m?.close())

describe('ajan kiti', () => {
  it('CEO kiti: proje adı/kodu, MCP adresi, kapsama göre araçlar; token ve yer tutucu kalmaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR', { title: 'Sicak Rota' })
    const r = await m.ceo('GET', `/projects/${p.id}/agent-kit?scopes=read`)
    expect(r.statusCode, r.body).toBe(200)
    const kit = r.json() as { project: { code: string; name: string; keyPrefix: string }; mcpUrl: string; tools: string[]; etag: string; files: Array<{ path: string; content: string }> }
    expect(kit.project).toMatchObject({ code: 'SR', name: 'Sicak Rota', keyPrefix: 'SR' })
    expect(kit.mcpUrl).toMatch(/\/mcp$/)
    expect(kit.files.map((f) => f.path)).toEqual(['CLAUDE.md', 'mcp.json.example', 'headers.sh.example', 'ajan-kontrol-listesi.md'])
    const md = kit.files[0]!.content
    expect(md).toContain('Sicak Rota')
    expect(md).toContain('SR-<n>')
    expect(md).toContain(kit.mcpUrl)
    for (const t of ['get_context', 'list_available_work', 'ask_question', 'save_work_summary']) expect(md).toContain(t)
    expect(kit.tools).toContain('get_context')
    expect(kit.tools).not.toContain('ask_question') // yalnız read kapsamı
    expect(kit.tools).not.toContain('record_gate_result')
    const all = kit.files.map((f) => f.content).join('\n')
    expect(all).not.toMatch(/tt_agent_[0-9A-Z]{26}/)
    expect(all).not.toContain('{{')
    expect(r.headers.etag).toBe(kit.etag)
    expect((await m.ceo('GET', `/projects/${p.id}/agent-kit?scopes=read`, { headers: { 'if-none-match': kit.etag } })).statusCode).toBe(304)
    expect((await m.ceo('GET', `/projects/${p.id}/agent-kit?scopes=bogus`)).statusCode).toBe(422)
  })

  it('zip indirme: geçerli zip, dosyalar içinde', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const r = await m.ceo('GET', `/projects/${p.id}/agent-kit.zip`)
    expect(r.statusCode).toBe(200)
    expect(r.headers['content-type']).toBe('application/zip')
    expect(r.headers['content-disposition']).toContain('tabtab-ajan-kiti-SR.zip')
    const b = r.rawPayload
    expect(b.readUInt32LE(0)).toBe(0x04034b50)
    expect(b.includes(Buffer.from('tabtab-ajan-kiti/CLAUDE.md'))).toBe(true)
    expect(b.readUInt32LE(b.length - 22)).toBe(0x06054b50)
  })

  it('ajan kiti uç noktasını kullanamaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('kit-agent', ALL_SCOPES)
    const rest = await m.env.app.inject({ method: 'GET', url: `/api/v1/projects/${p.id}/agent-kit`, headers: { authorization: `Bearer ${a.token}` } })
    expect(rest.statusCode).toBe(403)
  })

  it('get_agent_guide: kılavuz metni, proje başlığı yok (kod var), ETag ile notModified', async () => {
    m = await mcpEnv()
    const p = await m.project('SR', { title: 'KANARYA-PROJE' })
    const a = await m.agent('guide-agent', ['read', 'write:questions'])
    const c = await m.client(a.token)
    const r = await call(c, 'get_agent_guide', { projectId: 'SR' })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(r.s.notModified).toBe(false)
    expect(r.s.guide).toContain('get_context')
    expect(r.s.guide).toContain('`ask_question`')
    expect(r.s.guide).not.toContain('KANARYA-PROJE')
    expect(r.s.guide).not.toContain('record_gate_result')
    expect(r.text).not.toContain('get_context')
    const again = await call(c, 'get_agent_guide', { projectId: p.id, ifNoneMatch: r.s.etag })
    expect(again.s).toEqual({ etag: r.s.etag, notModified: true, guide: '' })
    // proje kapsamı dışı
    await m.project('XY')
    const narrow = await m.agent('narrow', ['read'], [p.id])
    const cn = await m.client(narrow.token)
    expect((await call(cn, 'get_agent_guide', { projectId: 'XY' })).isError).toBe(true)
  })
})
