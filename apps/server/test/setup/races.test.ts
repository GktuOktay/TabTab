import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClaudeConnectService } from '../../src/setup/claude-connect.js'
import { realExec } from '../../src/update/adapters.js'
import { identityEnv, type Env } from '../auth/env.js'
import { asSystem } from '../helpers.js'
import { anchorsSpooled, holdLock, queued, until } from '../db/testdb.js'

// Kurulum ve güncelleme servislerinin yarışları (spec-0031 Ek A: Y14, Y20, Y21).

let e: Env
let svc: ClaudeConnectService
const ctx = { requestId: null }
const ceo = { kind: 'ceo' as const, sessionId: 'sess-test', customerView: false }

beforeEach(() => {
  e = identityEnv()
  svc = new ClaudeConnectService({ agents: e.services.agents, clock: { nowIso: () => e.clock.now().toISOString() }, origin: e.config.origin })
})
afterEach(async () => {
  vi.restoreAllMocks()
  await e.close()
})

const issue = () => asSystem(() => svc.issue({ role: 'agency-gate' }, ceo, ctx))
const consume = (command: string) => asSystem(() => svc.consume(/code=([^']+)/.exec(command)![1]!, ctx))
const confirm = (tokenId: string) => asSystem(() => svc.confirm({ kind: 'agent', agentId: 'agency-gate', tokenId, scopes: ['read'], projects: '*', via: 'rest' }, ctx))
const revoked = (tokenId: string) => (e.db.prepare('SELECT revoked_at AS r FROM agent_token WHERE id = ?').get(tokenId) as { r: string | null }).r !== null

describe('Y20: agency-gate kurulum belleği', () => {
  it('iki paralel kurulum: ikisi de kod alır', async () => {
    const [a, b] = await Promise.all([issue(), issue()])
    expect([a.agentId, b.agentId]).toEqual(['agency-gate', 'agency-gate'])
  })

  it('onay sırada beklerken tüketilen kurulum ezilmez', async () => {
    const a = await issue()
    await consume(a.command)
    const b = await issue()
    await anchorsSpooled(e.db)
    const lock = holdLock(e.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const first = confirm(a.tokenId)
    await until(() => queued(e.adb) === 1, 4_000)
    await consume(b.command)
    lock.release()
    await first
    await expect(confirm(b.tokenId)).resolves.toBeUndefined()
  })

  it('tüketim sırada beklerken ezilen kurulum onaylanamaz', async () => {
    const a = await issue()
    await consume(a.command)
    const b = await issue()
    await anchorsSpooled(e.db)
    const lock = holdLock(e.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const second = consume(b.command)
    await until(() => queued(e.adb) === 1, 4_000)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const early = confirm(a.tokenId).then(() => 'ok', (err: unknown) => (err as { code: string }).code)
    lock.release()
    await second
    expect(await early).toBe('not_pending')
    expect(revoked(b.tokenId)).toBe(false)
  })

  it('tüketimdeki iptal düşerse sonraki kurulum eski token’ı yine iptal eder', async () => {
    const a = await issue()
    await consume(a.command)
    const b = await issue()
    vi.spyOn(e.services.agents, 'revokeActive').mockRejectedValueOnce(new Error('yazılamadı'))
    await expect(consume(b.command)).rejects.toThrow('yazılamadı')
    expect(revoked(a.tokenId)).toBe(false)
    const c = await issue()
    await consume(c.command)
    expect([revoked(a.tokenId), revoked(b.tokenId), revoked(c.tokenId)]).toEqual([true, true, false])
  })

  it('onaydaki iptal düşerse aynı onay yinelenebilir', async () => {
    const a = await issue()
    await consume(a.command)
    vi.spyOn(e.services.agents, 'revokeActive').mockRejectedValueOnce(new Error('yazılamadı'))
    await expect(confirm(a.tokenId)).rejects.toThrow('yazılamadı')
    await expect(confirm(a.tokenId)).resolves.toBeUndefined()
  })
})

describe('Y14: claude-connect ilk bağlantı', () => {
  it('ajan satırı yazıldıktan sonra oturum iptali: satır kalır, token yok', async () => {
    await e.seedAdmin()
    const { session } = await e.passwordLogin()
    e.db.exec("CREATE TRIGGER t_revoke AFTER INSERT ON agent BEGIN UPDATE session SET revoked_at = '2026-01-01'; END")
    const r = await e.req('POST', '/setup/claude-connect', { session, body: {} })
    expect(r.statusCode).toBe(401)
    const count = (t: string) => (e.db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number }).c
    expect([count('agent'), count('agent_token')]).toEqual([1, 0])
  })
})

describe('Y21: kurulum adımı verisi', () => {
  it('paralel iki kayıt birbirini ezmez', async () => {
    await Promise.all([
      asSystem(() => e.services.setup.saveData('aktarim', { bir: 1 })),
      asSystem(() => e.services.setup.saveData('aktarim', { iki: 2 })),
    ])
    const row = e.db.prepare("SELECT data_json AS d FROM setup_state WHERE step_id = 'aktarim'").get() as { d: string }
    expect(JSON.parse(row.d)).toEqual({ bir: 1, iki: 2 })
  })
})

describe('dış komut', () => {
  it('güncelleyicinin komut yürütücüsü açık işlem içinden çağrılamaz', async () => {
    await expect(asSystem(() => e.adb.tx(() => realExec('true', [])))).rejects.toThrow('external call refused')
  })
})
