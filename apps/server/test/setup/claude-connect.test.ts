import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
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
      expect(s.body).toContain('set-token')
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
      execFileSync('/bin/sh', [join(home, 'install.sh')], { env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, TABTAB_SKIP_RUNNER: '1' } })
      const tf = join(home, '.config/tabtab/claude-code.token')
      expect(readFileSync(tf, 'utf8').trim()).toMatch(/^tt_agent_[A-Za-z0-9_-]+$/)
      expect(statSync(tf).mode & 0o777).toBe(0o600)
      const log = readFileSync(join(home, 'claude.log'), 'utf8')
      expect(log).toContain('mcp add-json tabtab')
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
