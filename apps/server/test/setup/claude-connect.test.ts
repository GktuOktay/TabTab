import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import { body, problem, workEnv } from '../work/env.js'

// Tek tık Claude bağlantısı: token URL'ye/yanıta girmez; kod tek kullanımlık ve 10 dk; betik token'ı 0600 dosyaya yazar.

const pathOf = (command: string): string => /'https:\/\/tabtab\.home\.arpa\/api\/v1(\/[^']+)'/.exec(command)![1]!

describe('setup: Claude tek tık bağlantı', () => {
  it('ajan+token üretir, düz token yanıtta yok; betik bir kez iner, token içerir ve token çalışır', async () => {
    const w = await workEnv()
    try {
      const r = await w.ceo('POST', '/setup/claude-connect', { body: {} })
      expect(r.statusCode, r.body).toBe(200)
      const out = body<{ agentId: string; tokenId: string; command: string; expiresAt: string }>(r)
      expect(out.agentId).toBe('claude-code')
      expect(r.body).not.toContain('tt_agent_')
      expect(out.command).toMatch(/^curl -fsSL 'https:\/\/tabtab\.home\.arpa\/api\/v1\/setup\/claude-install\?code=[A-Za-z0-9_-]{40,}' \| sh$/)
      expect(Date.parse(out.expiresAt) - w.env.clock.now().getTime()).toBe(10 * 60_000)
      // ajan hesabı ve 1 yıllık, tüm projeler, kapı olmayan izinli token kaydı
      const list = body<Array<{ id: string; tokens: Array<{ id: string; projects: unknown; scopes: string[]; expiresAt: string }> }>>(await w.ceo('GET', '/agents'))
      const tok = list.find((a) => a.id === 'claude-code')!.tokens.find((t) => t.id === out.tokenId)!
      expect(tok.projects).toBe('*')
      expect(tok.scopes).toContain('read')
      expect(tok.scopes.some((s) => s.startsWith('gate:'))).toBe(false)
      expect(Date.parse(tok.expiresAt) - w.env.clock.now().getTime()).toBe(365 * 86_400_000)

      // kimliksiz betik: token burada
      const path = pathOf(out.command)
      const s = await w.env.req('GET', path)
      expect(s.statusCode).toBe(200)
      expect(s.headers['cache-control']).toBe('no-store')
      expect(s.headers['content-type']).toContain('text/x-shellscript')
      const token = /tt_agent_[A-Za-z0-9_-]+/.exec(s.body)![0]
      expect(s.body).toContain('claude mcp add-json tabtab')
      expect(s.body).not.toMatch(/runner|docker/i)
      expect((await w.env.req('GET', `/setup/agent-test?tokenId=${out.tokenId}`, { headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(403) // 401 değil: token geçerli

      // tek kullanım
      const again = await w.env.req('GET', path)
      expect(again.statusCode).toBe(404)
      expect(problem(again).code).toBe('not_found')
      // token log'a girmedi
      expect(JSON.stringify(w.env.logs.lines)).not.toContain(token)
    } finally {
      await w.close()
    }
  })

  it('10 dk sonra kod geçersiz; rastgele/kısa kod 404/422; oturumsuz üretim 401; ajan token\'ı üretemez', async () => {
    const w = await workEnv()
    try {
      const out = body<{ command: string }>(await w.ceo('POST', '/setup/claude-connect', { body: {} }))
      w.env.clock.set(new Date(w.env.clock.now().getTime() + 10 * 60_000 + 1).toISOString())
      expect((await w.env.req('GET', pathOf(out.command))).statusCode).toBe(404)
      expect((await w.env.req('GET', '/setup/claude-install?code=' + 'a'.repeat(43))).statusCode).toBe(404)
      expect((await w.env.req('GET', '/setup/claude-install?code=x')).statusCode).toBe(422)
      expect((await w.env.req('POST', '/setup/claude-connect', { body: {} })).statusCode).toBe(401)
      const ag = await w.agent('dev', ['read'])
      expect([401, 403]).toContain((await ag.req('POST', '/setup/claude-connect', { body: {} })).statusCode)
    } finally {
      await w.close()
    }
  })

  it('özelleştirme (süre/proje/izin) uygulanır; ikinci çağrı aynı ajana ikinci token ekler', async () => {
    const w = await workEnv()
    try {
      const p = await w.project('AB')
      const r1 = body<{ tokenId: string }>(await w.ceo('POST', '/setup/claude-connect', { body: { ttlDays: 30, projects: [p.id], scopes: ['read'] } }))
      const r2 = body<{ tokenId: string }>(await w.ceo('POST', '/setup/claude-connect', { body: {} }))
      expect(r1.tokenId).not.toBe(r2.tokenId)
      const list = body<Array<{ id: string; tokens: Array<{ id: string; projects: unknown; scopes: string[] }> }>>(await w.ceo('GET', '/agents'))
      const toks = list.find((a) => a.id === 'claude-code')!.tokens
      expect(toks).toHaveLength(2)
      expect(toks.find((t) => t.id === r1.tokenId)).toMatchObject({ projects: [p.id], scopes: ['read'] })
      expect((await w.ceo('POST', '/setup/claude-connect', { body: { ttlDays: 9999 } })).statusCode).toBe(422)
    } finally {
      await w.close()
    }
  })

  it('betik gerçekten çalışır: token 0600 dosyaya yazılır, claude mcp add-json çağrılır (token komut satırına girmez)', async () => {
    const w = await workEnv()
    const home = mkdtempSync(join(tmpdir(), 'tabtab-home-'))
    try {
      const out = body<{ command: string }>(await w.ceo('POST', '/setup/claude-connect', { body: {} }))
      const script = (await w.env.req('GET', pathOf(out.command))).body
      writeFileSync(join(home, 'install.sh'), script)
      const bin = join(home, 'bin')
      mkdirSync(bin)
      writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$@" >> "${home}/claude.log"\n`, { mode: 0o755 })
      writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "$@" >> "${home}/docker.log"\n`, { mode: 0o755 })
      expect(script).not.toMatch(/runner|docker/i) // spec 0029 AC-13
      execFileSync('/bin/sh', [join(home, 'install.sh')], { env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` } })
      const tf = join(home, '.config/tabtab/claude-code.token')
      expect(readFileSync(tf, 'utf8').trim()).toMatch(/^tt_agent_[A-Za-z0-9_-]+$/)
      expect(statSync(tf).mode & 0o777).toBe(0o600)
      const log = readFileSync(join(home, 'claude.log'), 'utf8')
      expect(log).toContain('mcp add-json tabtab')
      expect(existsSync(join(home, 'docker.log'))).toBe(false)
      expect(log).toContain('"url":"https://tabtab.home.arpa/mcp"')
      expect(log).toContain('headersHelper')
      expect(log).not.toContain('tt_agent_')
      expect(execFileSync('/bin/sh', [join(home, '.config/tabtab/header.sh'), 'claude-code'], { env: { HOME: home } }).toString()).toMatch(/^\{"Authorization":"Bearer tt_agent_/)
    } finally {
      rmSync(home, { recursive: true, force: true })
      await w.close()
    }
  })
})

/* ---------- agency-gate kimliği (WP-2: AC-1..13) ---------- */

const GATE_ALLOW = ['gate:appsec', 'gate:architecture-board', 'gate:spec-critic', 'read', 'write:comments']
const DAY = 86_400_000
type W = Awaited<ReturnType<typeof workEnv>>
type ConnectOut = { agentId: string; tokenId: string; command: string; expiresAt: string }

const connectGate = (w: W, extra: Record<string, unknown> = {}) => w.ceo('POST', '/setup/claude-connect', { body: { role: 'agency-gate', ...extra } })
async function issueGate(w: W): Promise<ConnectOut> {
  const r = await connectGate(w)
  expect(r.statusCode, r.body).toBe(200)
  return body<ConnectOut>(r)
}
async function consume(w: W, out: { command: string }): Promise<{ status: number; token: string | null; script: string }> {
  const s = await w.env.req('GET', pathOf(out.command))
  return { status: s.statusCode, token: /tt_agent_[A-Za-z0-9_-]+/.exec(s.body)?.[0] ?? null, script: s.body }
}
const confirm = (w: W, token: string) => w.env.req('POST', '/setup/agency-gate/confirm', { headers: { authorization: `Bearer ${token}` } })
const read = (w: W, token: string) => w.env.req('GET', '/projects', { headers: { authorization: `Bearer ${token}` } })
const mcp = (w: W, token: string) =>
  w.env.app.inject({ method: 'POST', url: '/mcp', headers: { host: 'tabtab.home.arpa', authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })
const tokensOf = async (w: W, agentId: string) =>
  body<Array<{ id: string; tokens: Array<{ id: string; scopes: string[]; projects: unknown; expiresAt: string; revokedAt: string | null }> }>>(await w.ceo('GET', '/agents')).find((a) => a.id === agentId)?.tokens ?? []
const revokedAudits = (w: W) => w.env.auditRows("action = 'agentTokenRevoked'")

describe('setup: agency-gate kimliği (Connect rolü, izin listesi, döndürme)', () => {
  it('AC-5: izin listesinin kapı kısmı GATE_NAMES ile aynı', async () => {
    const { AGENCY_GATE_SCOPES } = await import('../../src/agents/service.js')
    const { GATE_NAMES } = await import('@tabtab/domain')
    expect(AGENCY_GATE_SCOPES.filter((s) => s.startsWith('gate:'))).toEqual(GATE_NAMES.map((g) => `gate:${g}`))
    expect([...AGENCY_GATE_SCOPES].sort()).toEqual(GATE_ALLOW)
  })

  it('AC-1: rol agency-gate → beş izin, 90 gün, tüm projeler (sonraki dahil); denetimde token değeri yok', async () => {
    const w = await workEnv()
    try {
      const out = await issueGate(w)
      expect(out.agentId).toBe('agency-gate')
      const tok = (await tokensOf(w, 'agency-gate')).find((t) => t.id === out.tokenId)!
      expect([...tok.scopes].sort()).toEqual(GATE_ALLOW)
      expect(tok.projects).toBe('*')
      expect(Date.parse(tok.expiresAt) - w.env.clock.now().getTime()).toBe(90 * DAY)
      const actions = w.env.auditRows().map((r) => r.action)
      expect(actions.indexOf('agentCreated')).toBeGreaterThanOrEqual(0)
      expect(actions.indexOf('agentCreated')).toBeLessThan(actions.indexOf('agentTokenCreated'))
      const { token } = await consume(w, out)
      expect(token).not.toBeNull()
      expect(JSON.stringify(w.env.auditRows())).not.toContain(token!)
      const p = await w.project('LT')
      expect((await w.env.req('GET', `/projects/${p.id}`, { headers: { authorization: `Bearer ${token!}` } })).statusCode).toBe(200)
      // ikinci Connect ajanı yeniden oluşturmaz
      await issueGate(w)
      expect(w.env.auditRows("action = 'agentCreated' AND record_id = 'agency-gate'")).toHaveLength(1)
    } finally {
      await w.close()
    }
  })

  it('AC-2/4: izin listesi dışı ya da read yok → 422 scopes, satır yok; token API aynı; listedeki alt küme kabul', async () => {
    const w = await workEnv()
    try {
      for (const scopes of [['read', 'write:specs'], ['read', 'write:approvals'], ['read', 'gate:unknown'], ['gate:appsec']]) {
        const r = await connectGate(w, { scopes })
        expect(r.statusCode, JSON.stringify(scopes)).toBe(422)
        expect(problem(r).code).toBe('validation_failed')
        expect(problem(r).errors?.[0]?.path).toMatch(/^scopes(\.\d+)?$/) // gate:unknown: şema reddi 'scopes.<i>'
      }
      expect(await tokensOf(w, 'agency-gate')).toHaveLength(0)
      expect(w.env.auditRows("action IN ('agentCreated','agentTokenCreated')")).toHaveLength(0)
      // token API (S-05)
      expect((await w.ceo('POST', '/agents', { body: { id: 'agency-gate', displayName: 'Agency gate' } })).statusCode).toBe(201)
      for (const scopes of [['read', 'write:specs'], ['read', 'write:approvals'], ['gate:appsec']]) {
        const r = await w.ceo('POST', '/agents/agency-gate/tokens', { body: { scopes, projects: ['*'], ttlDays: 30 } })
        expect(r.statusCode, r.body).toBe(422)
        expect(problem(r).errors?.[0]?.path).toBe('scopes')
      }
      expect(await tokensOf(w, 'agency-gate')).toHaveLength(0)
      const ok = body<ConnectOut>(await connectGate(w, { scopes: ['read', 'gate:spec-critic'] }))
      expect([...(await tokensOf(w, 'agency-gate')).find((t) => t.id === ok.tokenId)!.scopes].sort()).toEqual(['gate:spec-critic', 'read'])
    } finally {
      await w.close()
    }
  })

  it('AC-3: ttlDays 91 → 422 (Connect ve token API); 1 ve 90 → 200', async () => {
    const w = await workEnv()
    try {
      const bad = await connectGate(w, { ttlDays: 91 })
      expect(bad.statusCode).toBe(422)
      expect(problem(bad).errors?.[0]?.path).toBe('ttlDays')
      expect((await connectGate(w, { ttlDays: 1 })).statusCode).toBe(200)
      expect((await connectGate(w, { ttlDays: 90 })).statusCode).toBe(200)
      const api = await w.ceo('POST', '/agents/agency-gate/tokens', { body: { scopes: ['read'], projects: ['*'], ttlDays: 91 } })
      expect(api.statusCode).toBe(422)
      expect(problem(api).errors?.[0]?.path).toBe('ttlDays')
      expect((await w.ceo('POST', '/agents/agency-gate/tokens', { body: { scopes: ['read'], projects: ['*'], ttlDays: 90 } })).statusCode).toBe(201)
    } finally {
      await w.close()
    }
  })

  it('AC-7/13: rol yok → bugünkü kapı-dışı izinler; claude-code + kapı izni → 422', async () => {
    const w = await workEnv()
    try {
      const out = body<ConnectOut>(await w.ceo('POST', '/setup/claude-connect', { body: {} }))
      const { ALL_SCOPES } = await import('../../src/agents/service.js')
      const tok = (await tokensOf(w, 'claude-code')).find((t) => t.id === out.tokenId)!
      expect([...tok.scopes].sort()).toEqual(ALL_SCOPES.filter((s) => !s.startsWith('gate:') && s !== 'write:projects').sort())
      for (const role of [undefined, 'claude-code']) {
        const r = await w.ceo('POST', '/setup/claude-connect', { body: { ...(role ? { role } : {}), scopes: ['read', 'gate:appsec'] } })
        expect(r.statusCode).toBe(422)
        expect(problem(r).errors?.[0]?.path).toBe('scopes')
      }
      expect((await w.ceo('POST', '/setup/claude-connect', { body: { role: 'nobody' } })).statusCode).toBe(422)
    } finally {
      await w.close()
    }
  })

  it('AC-11: http + loopback değil → 422 insecure_origin; loopback ve https → 200', async () => {
    const { ClaudeConnectService } = await import('../../src/setup/claude-connect.js')
    const w = await workEnv()
    try {
      const ceo = { kind: 'ceo' as const, sessionId: 'sess-test', customerView: false }
      const ctx = { requestId: null }
      const svc = (origin: string) => new ClaudeConnectService({ agents: w.env.services.agents, clock: { nowIso: () => w.env.clock.now().toISOString() }, origin })
      const err = await asSystem(() => svc('http://192.168.1.5:7300').issue({ role: 'agency-gate' }, ceo, ctx)).catch((e: unknown) => e as { status: number; extra: Record<string, unknown> })
      expect(err).toMatchObject({ status: 422, extra: { subcode: 'insecure_origin', errors: [{ path: 'role', message: 'insecure_origin' }] } })
      expect(await tokensOf(w, 'agency-gate')).toHaveLength(0)
      // claude-code rolü etkilenmez
      expect((await asSystem(() => svc('http://192.168.1.5:7300').issue({}, ceo, ctx))).agentId).toBe('claude-code')
      for (const origin of ['http://localhost', 'http://127.0.0.1', 'http://[::1]', 'https://x.example']) {
        expect((await asSystem(() => svc(origin).issue({ role: 'agency-gate' }, ceo, ctx))).agentId, origin).toBe('agency-gate')
      }
    } finally {
      await w.close()
    }
  })

  it('AC-6: betik yalnız token dosyasını ve header yardımcısını yazar; onayı dosyadan okunan bearer ile gönderir', async () => {
    const w = await workEnv()
    const home = mkdtempSync(join(tmpdir(), 'tabtab-home-'))
    try {
      const bin = join(home, 'bin')
      mkdirSync(bin)
      for (const c of ['claude', 'docker']) writeFileSync(join(bin, c), `#!/bin/sh\necho "${c} $@" >> "${home}/calls.log"\n`, { mode: 0o755 })
      writeFileSync(join(bin, 'curl'), `#!/bin/sh\necho "curl $@" >> "${home}/calls.log"\ncat > "${home}/curl.stdin"\n`, { mode: 0o755 })
      const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` }
      // önce claude-code kurulumu (karşılaştırma için header.sh ve token)
      const cc = (await consume(w, body<ConnectOut>(await w.ceo('POST', '/setup/claude-connect', { body: {} })))).script
      writeFileSync(join(home, 'cc.sh'), cc)
      execFileSync('/bin/sh', [join(home, 'cc.sh')], { env })
      rmSync(join(home, 'calls.log'), { force: true })
      const dir = join(home, '.config/tabtab')
      const header = readFileSync(join(dir, 'header.sh'))
      const ccToken = readFileSync(join(dir, 'claude-code.token'))
      const headerMtime = statSync(join(dir, 'header.sh')).mtimeMs

      const { script } = await consume(w, await issueGate(w))
      expect(script).not.toMatch(/claude mcp|docker/)
      writeFileSync(join(home, 'ag.sh'), script)
      execFileSync('/bin/sh', [join(home, 'ag.sh')], { env })
      const tf = join(dir, 'agency-gate.token')
      const token = readFileSync(tf, 'utf8').trim()
      expect(token).toMatch(/^tt_agent_[A-Za-z0-9_-]+$/)
      expect(statSync(tf).mode & 0o777).toBe(0o600)
      expect(readFileSync(join(dir, 'header.sh')).equals(header)).toBe(true)
      expect(statSync(join(dir, 'header.sh')).mtimeMs).toBe(headerMtime)
      expect(statSync(join(dir, 'header.sh')).mode & 0o777).toBe(0o700)
      expect(readFileSync(join(dir, 'claude-code.token')).equals(ccToken)).toBe(true)
      const calls = readFileSync(join(home, 'calls.log'), 'utf8')
      expect(calls).not.toMatch(/^(claude|docker) /m)
      expect(calls).toMatch(/^curl .*https:\/\/tabtab\.home\.arpa\/api\/v1\/setup\/agency-gate\/confirm/m)
      expect(calls).not.toContain('tt_agent_')
      expect(readFileSync(join(home, 'curl.stdin'), 'utf8')).toContain(`Authorization: Bearer ${token}`)

      // temiz HOME: header.sh yazılır, claude-code betiğinin yazdığıyla bayt bayt aynı
      const home2 = mkdtempSync(join(tmpdir(), 'tabtab-home-'))
      try {
        writeFileSync(join(home2, 'ag.sh'), (await consume(w, await issueGate(w))).script)
        execFileSync('/bin/sh', [join(home2, 'ag.sh')], { env: { ...env, HOME: home2 } })
        const h2 = join(home2, '.config/tabtab/header.sh')
        expect(readFileSync(h2).equals(header)).toBe(true)
        expect(statSync(h2).mode & 0o777).toBe(0o700)
      } finally {
        rmSync(home2, { recursive: true, force: true })
      }
    } finally {
      rmSync(home, { recursive: true, force: true })
      await w.close()
    }
  })

  it('AC-8: onaylı O; B tüketilir → O çalışır; B onaylanır → O 401 rotated, B çalışır, claude-code dokunulmaz; tek agentTokenRevoked', async () => {
    const w = await workEnv()
    try {
      const cc = (await consume(w, body<ConnectOut>(await w.ceo('POST', '/setup/claude-connect', { body: {} })))).token!
      const o = (await consume(w, await issueGate(w))).token!
      expect((await confirm(w, o)).statusCode).toBe(204)
      const before = revokedAudits(w).length
      const b = (await consume(w, await issueGate(w))).token!
      expect((await read(w, o)).statusCode).toBe(200)
      expect((await confirm(w, b)).statusCode).toBe(204)
      const ro = await read(w, o)
      expect(ro.statusCode).toBe(401)
      expect(ro.json().reason).toBe('rotated')
      const mo = await mcp(w, o)
      expect(mo.statusCode).toBe(401)
      expect(mo.json().reason).toBe('rotated')
      expect((await read(w, b)).statusCode).toBe(200)
      expect((await read(w, cc)).statusCode).toBe(200)
      expect(revokedAudits(w).length - before).toBe(1)
      expect(JSON.parse(revokedAudits(w).at(-1)!.payload_json)).toMatchObject({ agentId: 'agency-gate', reason: 'rotated' })
      // onaylanmış token yeniden onaylanamaz
      expect((await confirm(w, b)).statusCode).toBe(409)
      // claude-code token'ı onay ucunu kullanamaz
      expect((await confirm(w, cc)).statusCode).toBe(403)
    } finally {
      await w.close()
    }
  })

  it('AC-9: B tüketilir, betik onaydan önce düşer → O çalışır; sonraki onaylı kurulum O ve B\'yi iptal eder', async () => {
    const w = await workEnv()
    try {
      const o = (await consume(w, await issueGate(w))).token!
      expect((await confirm(w, o)).statusCode).toBe(204)
      const b = (await consume(w, await issueGate(w))).token!
      expect((await read(w, o)).statusCode).toBe(200)
      const c = (await consume(w, await issueGate(w))).token!
      expect((await confirm(w, c)).statusCode).toBe(204)
      expect((await read(w, o)).statusCode).toBe(401)
      const rb = await read(w, b)
      expect(rb.statusCode).toBe(401)
      expect(rb.json().reason).toBe('rotated')
      expect((await read(w, c)).statusCode).toBe(200)
      expect((await tokensOf(w, 'agency-gate')).filter((t) => t.revokedAt === null)).toHaveLength(1)
    } finally {
      await w.close()
    }
  })

  it('AC-10: A, B verilir; B tüketilir, sonra A → 404, A token 401; B onaylanır → yalnız B etkin. A, B tüketilir, A onaylanır → 401', async () => {
    const w = await workEnv()
    try {
      const a = await issueGate(w)
      const b = await issueGate(w)
      const tb = (await consume(w, b)).token!
      const ca = await consume(w, a)
      expect(ca.status).toBe(404)
      expect(ca.token).toBeNull()
      const tokA = await tokensOf(w, 'agency-gate')
      expect(tokA.find((t) => t.id === a.tokenId)!.revokedAt).not.toBeNull()
      expect((await confirm(w, tb)).statusCode).toBe(204)
      expect((await tokensOf(w, 'agency-gate')).filter((t) => t.revokedAt === null).map((t) => t.id)).toEqual([b.tokenId])

      const a2 = await issueGate(w)
      const b2 = await issueGate(w)
      const ta2 = (await consume(w, a2)).token!
      expect((await consume(w, b2)).status).toBe(404) // A2 tüketilince B2 kodu düştü
      expect((await read(w, ta2)).statusCode).toBe(200)
      const a3 = await issueGate(w)
      const tb3 = (await consume(w, a3)).token!
      const r = await confirm(w, ta2)
      expect(r.statusCode).toBe(401)
      expect(r.json().reason).toBe('rotated')
      expect((await confirm(w, tb3)).statusCode).toBe(204)
    } finally {
      await w.close()
    }
  })

  it('AC-12: süresi dolmuş agency-gate → 401 expired; bozuk/bilinmeyen/diğer ajan → tekdüze 401 (reason yok)', async () => {
    const w = await workEnv()
    try {
      const t = (await consume(w, await issueGate(w, ))).token!
      const dev = await w.agent('dev', ['read'], ['*'], 1)
      w.env.clock.set(new Date(w.env.clock.now().getTime() + 91 * DAY).toISOString())
      const r = await read(w, t)
      expect(r.statusCode).toBe(401)
      expect(r.json().reason).toBe('expired')
      expect((await mcp(w, t)).json().reason).toBe('expired')
      for (const bad of [dev.token, 'tt_agent_' + 'x'.repeat(40), 'garbage']) {
        const u = await read(w, bad)
        expect(u.statusCode).toBe(401)
        expect(u.json().reason).toBeUndefined()
        const m = await mcp(w, bad)
        expect(m.statusCode).toBe(401)
        expect(m.json().reason).toBeUndefined()
      }
    } finally {
      await w.close()
    }
  })
})
