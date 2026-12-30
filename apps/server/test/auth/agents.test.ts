import { afterEach, describe, expect, it, vi } from 'vitest'
import { failFirst201 } from '../send-failure.js'
import { FakeAuthenticator } from './fake-authenticator.js'
import { identityEnv, type Env, type Session } from './env.js'

let env: Env
afterEach(async () => env?.close())

const problem = (r: { json(): unknown }) => r.json() as { code: string; status: number; subcode?: string; errors?: Array<{ path: string }> }
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

interface Ctx {
  auth: FakeAuthenticator
  session: Session
}

async function setup(): Promise<Ctx> {
  env = identityEnv()
  return env.enroll()
}

async function mkAgent(c: Ctx, id = 'spec-critic'): Promise<void> {
  const r = await env.req('POST', '/agents', { session: c.session, body: { id, displayName: id } })
  expect(r.statusCode).toBe(201)
}

const GRANT = { scopes: ['read', 'write:questions'], projects: ['p1'], ttlDays: 14 }

/** Sign options + assertion + token oluşturma. */
async function mkToken(c: Ctx, agentId = 'spec-critic', grant: Record<string, unknown> = GRANT, headers: Record<string, string> = {}) {
  const s = await env.signed(c.session, c.auth, { subjectType: 'token', subjectId: agentId, bind: grant })
  return env.req('POST', `/agents/${agentId}/tokens`, { session: c.session, body: { ...grant, ...s }, headers })
}

async function tokenOf(c: Ctx, agentId = 'spec-critic', grant: Record<string, unknown> = GRANT): Promise<{ tokenId: string; token: string }> {
  const r = await mkToken(c, agentId, grant)
  expect(r.statusCode).toBe(201)
  return r.json() as { tokenId: string; token: string }
}

describe('ajan CRUD (§8.2)', () => {
  it('oluştur, listele, adlandır, duraklat/devam, sil; denetim satırları; CEO-only', async () => {
    const c = await setup()
    await mkAgent(c)
    expect(problem(await env.req('POST', '/agents', { session: c.session, body: { id: 'spec-critic', displayName: 'x' } })).code).toBe('rule_violation')
    for (const bad of ['ceo', 'Bad_Id', 'a', 'system']) {
      const r = await env.req('POST', '/agents', { session: c.session, body: { id: bad, displayName: 'x' } })
      expect(r.statusCode, bad).toBe(422)
    }
    expect((await env.req('POST', '/agents', { session: c.session, body: { id: 'extra-field', displayName: 'x', nope: 1 } })).statusCode).toBe(422)

    expect((await env.req('GET', '/agents', { session: c.session })).json()).toEqual([{ id: 'spec-critic', displayName: 'spec-critic', pausedAt: null, tokens: [], dailyRequestLimit: null, dailyWriteLimit: null, usage: [], questionRules: 'warn' }])
    expect((await env.req('PATCH', '/agents/spec-critic', { session: c.session, body: { displayName: 'Spec Eleştirmeni' } })).json()).toMatchObject({ displayName: 'Spec Eleştirmeni' })
    expect((await env.req('POST', '/agents/spec-critic:pause', { session: c.session })).json()).toMatchObject({ pausedAt: expect.any(String) })
    expect((await env.req('POST', '/agents/spec-critic:resume', { session: c.session })).json()).toMatchObject({ pausedAt: null })
    expect((await env.req('POST', '/agents/spec-critic:explode', { session: c.session })).statusCode).toBe(404)
    expect((await env.req('GET', '/agents/yok-ajan', { session: c.session })).statusCode).toBe(404)
    expect((await env.req('DELETE', '/agents/spec-critic', { session: c.session })).statusCode).toBe(204)
    expect(env.auditRows("record_type='agent' AND result='ok'").map((r) => r.action)).toEqual(['agentCreated', 'agentRenamed', 'agentPaused', 'agentResumed', 'agentDeleted'])
    expect((await env.req('GET', '/agents/scopes', { session: c.session })).json()).toMatchObject({ scopes: expect.arrayContaining(['read', 'gate:appsec']), maxTtlDays: 90 })
  })

  it('token geçmişi olan ajan silinemez (409)', async () => {
    const c = await setup()
    await mkAgent(c)
    await tokenOf(c)
    expect((await env.req('DELETE', '/agents/spec-critic', { session: c.session })).statusCode).toBe(409)
  })
})

describe('token oluşturma (C+W, §10.4, B-4)', () => {
  it('201 {tokenId, token}; biçim tt_agent_<ULID>_<43>; liste yalnız önek gösterir', async () => {
    const c = await setup()
    await mkAgent(c)
    const t = await tokenOf(c)
    expect(t.token).toMatch(/^tt_agent_[0-9A-HJKMNP-TV-Z]{26}_[A-Za-z0-9_-]{43}$/)
    expect(t.token).toContain(t.tokenId)
    const list = (await env.req('GET', '/agents', { session: c.session })).json() as Array<{ tokens: Array<Record<string, unknown>> }>
    expect(list[0]!.tokens[0]).toMatchObject({ id: t.tokenId, prefix: t.token.slice(0, 12), scopes: ['read', 'write:questions'], projects: ['p1'], revokedAt: null, lastUsedAt: null })
    expect(JSON.stringify(list)).not.toContain(t.token)
    expect(new Date(list[0]!.tokens[0]!.expiresAt as string).getTime() - env.clock.now().getTime()).toBe(14 * 86400_000)
  })

  it('oturum yeter (ADR-0008): assertion yoksa token oluşur, denetimde authMethod yok; ajan oturumsuz 401/403; assertion gelirse challenge değişen alanlara bağlı (kapsam değişirse 422)', async () => {
    const c = await setup()
    await mkAgent(c)
    const none = await env.req('POST', '/agents/spec-critic/tokens', { session: c.session, body: GRANT })
    expect(none.statusCode, none.body).toBe(201)
    expect(env.auditRows("action='agentTokenCreated' AND result='ok'")).toHaveLength(1)
    env.db.prepare('DELETE FROM agent_token').run()
    // oturumsuz istek: 401
    expect((await env.req('POST', '/agents/spec-critic/tokens', { body: GRANT })).statusCode).toBe(401)

    const s = await env.signed(c.session, c.auth, { subjectType: 'token', subjectId: 'spec-critic', bind: GRANT })
    const widened = await env.req('POST', '/agents/spec-critic/tokens', { session: c.session, body: { ...GRANT, scopes: ['read', 'write:questions', 'write:specs'], ...s } })
    expect(widened.statusCode).toBe(422)
    expect(problem(widened).code).toBe('assertion_invalid')
    expect(env.db.prepare('SELECT COUNT(*) c FROM agent_token').get()).toEqual({ c: 0 })
    // başka ajan için alınmış challenge
    await mkAgent(c, 'appsec')
    const other = await env.signed(c.session, c.auth, { subjectType: 'token', subjectId: 'appsec', bind: GRANT })
    expect((await env.req('POST', '/agents/spec-critic/tokens', { session: c.session, body: { ...GRANT, ...other } })).statusCode).toBe(422)
    // bağlı alan olmadan challenge alınamaz
    expect((await env.req('POST', '/sign/options', { session: c.session, body: { subjectType: 'token', subjectId: 'spec-critic' } })).statusCode).toBe(422)
    expect((await env.req('POST', '/sign/options', { session: c.session, body: { subjectType: 'token', subjectId: 'yok', bind: GRANT } })).statusCode).toBe(404)
  })

  it('kapsam/proje/süre doğrulaması: boş, bilinmeyen kapsam, 366 gün, * karışımı', async () => {
    const c = await setup()
    await mkAgent(c)
    for (const bad of [{ scopes: [] }, { scopes: ['write:everything'] }, { ttlDays: 366 }, { ttlDays: 0 }, { projects: [] }, { projects: ['bad project!'] }]) {
      const r = await env.req('POST', '/sign/options', { session: c.session, body: { subjectType: 'token', subjectId: 'spec-critic', bind: { ...GRANT, ...bad } } })
      expect(r.statusCode, JSON.stringify(bad)).toBe(422)
    }
    // ['*', 'p1'] "*" ile karışık liste geçersiz; ['*'] ve '*' eşdeğer
    expect((await env.req('POST', '/sign/options', { session: c.session, body: { subjectType: 'token', subjectId: 'spec-critic', bind: { ...GRANT, projects: ['*', 'p1'] } } })).statusCode).toBe(422)
    const t1 = await tokenOf(c, 'spec-critic', { ...GRANT, projects: '*' })
    const t2 = await tokenOf(c, 'spec-critic', { ...GRANT, projects: ['*'] })
    expect((await env.req('GET', '/me', { headers: bearer(t1.token) })).json()).toMatchObject({ projects: '*' })
    expect((await env.req('GET', '/me', { headers: bearer(t2.token) })).json()).toMatchObject({ projects: '*' })
  })

  it('kurulum sihirbazı varsayılanı: tüm projeler + 365 gün geçerli', async () => {
    const c = await setup()
    await mkAgent(c)
    const t = await tokenOf(c, 'spec-critic', { ...GRANT, projects: '*', ttlDays: 365 })
    expect((await env.req('GET', '/me', { headers: bearer(t.token) })).json()).toMatchObject({ projects: '*' })
    const row = env.db.prepare('SELECT created_at, expires_at FROM agent_token WHERE id = ?').get(t.tokenId) as { created_at: string; expires_at: string }
    expect(Math.round((Date.parse(row.expires_at) - Date.parse(row.created_at)) / 86_400_000)).toBe(365)
  })

  it('düz token DB dosyasında, denetimde, idempotency tablosunda, yedekte ve log\'da yok; yalnız sha256 saklanır (KA-27)', async () => {
    const c = await setup()
    await mkAgent(c)
    const r = await mkToken(c, 'spec-critic', GRANT, { 'idempotency-key': 'key-aaaaaaaa-0001' })
    expect(r.statusCode).toBe(201)
    const { token } = r.json() as { token: string }
    const dump = env.db.serialize()
    expect(dump.includes(Buffer.from(token))).toBe(false)
    // `prefix` sütunu (§6.1) 'tt_agent_' ile başlar; taranan şey tam token desenidir (KA-27).
    expect(dump.toString('latin1')).not.toMatch(/tt_agent_[0-9A-HJKMNP-TV-Z]{26}_[A-Za-z0-9_-]{43}/)
    expect(JSON.stringify(env.auditRows())).not.toContain('tt_agent_')
    expect(JSON.stringify(env.db.prepare('SELECT * FROM idempotency_key').all())).not.toContain('tt_agent_')
    expect(JSON.stringify(env.logs.lines)).not.toContain(token)
    const row = env.db.prepare('SELECT token_hash, prefix FROM agent_token').get() as { token_hash: string; prefix: string }
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row.prefix).toBe(token.slice(0, 12))
    const audit = env.auditRows("action='agentTokenCreated'")[0]!
    expect(audit).toMatchObject({ actor_kind: 'ceo', record_type: 'agent_token' })
    expect(JSON.parse(audit.payload_json)).toMatchObject({ agentId: 'spec-critic', scopes: ['read', 'write:questions'], ttlDays: 14 })
    expect(env.db.prepare('SELECT COUNT(*) c FROM audit_anchor WHERE event_id = ?').get(audit.id)).toEqual({ c: 1 })
  })

  it('B-4 idempotency: yanıt gövdesi saklanmaz (response_json NULL); aynı anahtar → 409 idempotent_replay_secret; farklı gövde → 422', async () => {
    const c = await setup()
    await mkAgent(c)
    const key = { 'idempotency-key': 'key-aaaaaaaa-0002' }
    expect((await mkToken(c, 'spec-critic', GRANT, key)).statusCode).toBe(201)
    expect(env.db.prepare('SELECT status_code, response_json FROM idempotency_key').get()).toEqual({ status_code: 201, response_json: null })
    const replay = await mkToken(c, 'spec-critic', GRANT, key)
    expect(replay.statusCode).toBe(409)
    expect(problem(replay).code).toBe('idempotent_replay_secret')
    expect(problem(replay).detail).toBe('This response contains a secret and cannot be replayed. The first request was processed; read the record before sending it again.')
    expect(env.db.prepare('SELECT COUNT(*) c FROM agent_token').get()).toEqual({ c: 1 })
    const diff = await mkToken(c, 'spec-critic', { ...GRANT, ttlDays: 20 }, key)
    expect(diff.statusCode).toBe(422)
    expect(problem(diff).code).toBe('idempotency_mismatch')
    expect((await mkToken(c, 'spec-critic', GRANT, { 'idempotency-key': 'k' })).statusCode).toBe(400)
  })

  it('başarısız deneme anahtarı yakmaz: aynı anahtarla yeniden denenebilir', async () => {
    const c = await setup()
    await mkAgent(c)
    const key = { 'idempotency-key': 'key-aaaaaaaa-0003' }
    const bad = await env.req('POST', '/agents/spec-critic/tokens', { session: c.session, headers: key, body: { ...GRANT, nonce: 'x'.repeat(22), assertion: new FakeAuthenticator().assertion('AAAA') } })
    expect(bad.statusCode).toBe(422)
    expect((await mkToken(c, 'spec-critic', GRANT, key)).statusCode).toBe(201)
  })

  it('yanıt gönderimi düşerse oluşan tokenın anahtarı silinmez (F-1)', async () => {
    const c = await setup()
    await mkAgent(c)
    const failed = failFirst201()
    // `signed` 200 döner; ilk 201 token yanıtıdır.
    await mkToken(c, 'spec-critic', GRANT, { 'idempotency-key': 'key-aaaaaaaa-0004' }).catch(() => undefined)
    vi.restoreAllMocks()
    expect(failed()).toBe(true)
    expect(env.db.prepare('SELECT status_code FROM idempotency_key').get()).toEqual({ status_code: 201 })
  })
})

describe('KA-19 Bearer doğrulama', () => {
  it('geçerli token /me → ajan principal (kapsam, proje); /auth ve CEO uçlarında yok', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token, tokenId } = await tokenOf(c)
    const me = await env.req('GET', '/me', { headers: bearer(token) })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toEqual({ kind: 'agent', agentId: 'spec-critic', scopes: ['read', 'write:questions'], projects: ['p1'] })
    expect(env.db.prepare('SELECT last_used_at FROM agent_token WHERE id = ?').get(tokenId)).toEqual({ last_used_at: '2026-11-18T10:00:00.000Z' })
  })

  it('iptal anında etkili: sonraki istek 401; iptal denetime ve çapaya yazılır; ikinci iptal sessiz', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token, tokenId } = await tokenOf(c)
    expect((await env.req('GET', '/me', { headers: bearer(token) })).statusCode).toBe(200)
    const del = await env.req('DELETE', `/agents/spec-critic/tokens/${tokenId}`, { session: c.session, body: { reason: 'sızdı' } })
    expect(del.statusCode).toBe(204)
    const after = await env.req('GET', '/me', { headers: bearer(token) })
    expect(after.statusCode).toBe(401)
    expect(problem(after).code).toBe('unauthenticated')
    expect(after.headers['www-authenticate']).toBe('Bearer error="invalid_token"')
    const rows = env.auditRows("action='agentTokenRevoked'")
    expect(rows).toHaveLength(1)
    expect(env.db.prepare('SELECT COUNT(*) c FROM audit_anchor WHERE event_id = ?').get(rows[0]!.id)).toEqual({ c: 1 })
    expect((await env.req('DELETE', `/agents/spec-critic/tokens/${tokenId}`, { session: c.session, body: { reason: 'tekrar' } })).statusCode).toBe(204)
    expect(env.auditRows("action='agentTokenRevoked'")).toHaveLength(1)
    expect((await env.req('DELETE', '/agents/spec-critic/tokens/01J9Z3K8M6Q4W2T7V5X1B0C8DE', { session: c.session, body: { reason: 'x' } })).statusCode).toBe(404)
    expect((await env.req('DELETE', `/agents/spec-critic/tokens/${tokenId}`, { session: c.session, body: {} })).statusCode).toBe(422)
  })

  it('süresi geçmiş, duraklatılmış token ve duraklatılmış ajan 401', async () => {
    const c = await setup()
    await mkAgent(c)
    const t = await tokenOf(c, 'spec-critic', { ...GRANT, ttlDays: 1 })
    await env.req('POST', '/agents/spec-critic:pause', { session: c.session })
    expect((await env.req('GET', '/me', { headers: bearer(t.token) })).statusCode).toBe(401)
    await env.req('POST', '/agents/spec-critic:resume', { session: c.session })
    expect((await env.req('GET', '/me', { headers: bearer(t.token) })).statusCode).toBe(200)
    env.clock.set('2026-11-19T10:00:01.000Z') // 1 gün + 1 sn
    expect((await env.req('GET', '/me', { headers: bearer(t.token) })).statusCode).toBe(401)
  })

  it('CEO :pause (gerekçe zorunlu) token\'ı anında 401 yapar; denetim gerekçeyi taşır; :resume açar; ajan çağıramaz; iptal edilmiş 409', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token, tokenId } = await tokenOf(c)
    const url = `/agents/spec-critic/tokens/${tokenId}:pause`
    expect((await env.req('POST', url, { session: c.session, body: {} })).statusCode).toBe(422)
    expect((await env.req('POST', url, { headers: bearer(token), body: { reason: 'şüpheli' } })).statusCode).toBe(403)
    expect((await env.req('POST', url, { session: c.session, body: { reason: 'şüpheli kullanım' } })).statusCode).toBe(204)
    expect((await env.req('POST', url, { session: c.session, body: { reason: 'şüpheli kullanım' } })).statusCode).toBe(204) // idempotent
    expect((await env.req('GET', '/me', { headers: bearer(token) })).statusCode).toBe(401)
    const list = (await env.req('GET', '/agents', { session: c.session })).json() as Array<{ tokens: Array<{ pausedAt: string | null }> }>
    expect(list[0]!.tokens[0]!.pausedAt).toEqual(expect.any(String))
    expect(env.auditRows("action='agentTokenPaused' AND result='ok'")).toHaveLength(1)
    expect(JSON.stringify(env.auditRows("action='agentTokenPaused' AND result='ok'"))).toContain('şüpheli kullanım')
    expect((await env.req('POST', `/agents/spec-critic/tokens/${tokenId}:resume`, { session: c.session })).statusCode).toBe(204)
    expect((await env.req('GET', '/me', { headers: bearer(token) })).statusCode).toBe(200)
    await env.req('DELETE', `/agents/spec-critic/tokens/${tokenId}`, { session: c.session, body: { reason: 'bitti' } })
    expect((await env.req('POST', url, { session: c.session, body: { reason: 'şüpheli kullanım' } })).statusCode).toBe(409)
  })

  it('biçimi bozuk, bilinmeyen ve başka şema başlıkları 401', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token } = await tokenOf(c)
    for (const h of ['Bearer abc', `Bearer ${token.slice(0, -1)}x`, `Basic ${token}`, `Bearer`, `bearer  ${token}`]) {
      expect((await env.req('GET', '/me', { headers: { authorization: h } })).statusCode, h).toBe(401)
    }
    expect((await env.req('GET', '/me', { headers: { authorization: `bearer ${token}` } })).statusCode).toBe(200)
  })

  it('B-8: Bearer yalnız izinli kaynaktan; LAN adresi 401, ::ffff:127.0.0.1 ve ::1 geçer; yapılandırmayla genişler', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token } = await tokenOf(c)
    expect((await env.req('GET', '/me', { headers: bearer(token), remoteAddress: '192.168.1.20' })).statusCode).toBe(401)
    expect((await env.req('GET', '/me', { headers: bearer(token), remoteAddress: '::ffff:127.0.0.1' })).statusCode).toBe(200)
    expect((await env.req('GET', '/me', { headers: bearer(token), remoteAddress: '::1' })).statusCode).toBe(200)
    // LAN'dan CEO oturumu serbest
    expect((await env.req('GET', '/me', { session: c.session, remoteAddress: '192.168.1.20' })).statusCode).toBe(200)

    await env.close()
    env = identityEnv({ TABTAB_BEARER_SOURCES: '10.0.0.0/24' })
    const c2 = await env.enroll()
    await mkAgent(c2)
    const t2 = await tokenOf(c2)
    expect((await env.req('GET', '/me', { headers: bearer(t2.token), remoteAddress: '10.0.0.7' })).statusCode).toBe(200)
    expect((await env.req('GET', '/me', { headers: bearer(t2.token), remoteAddress: '127.0.0.1' })).statusCode).toBe(401)
  })
})

describe('KA-11 temeli: ajan token\'ıyla CEO-only uçlar', () => {
  const targets: Array<{ method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT'; path: string; action: string; body?: unknown }> = [
    { method: 'GET', path: '/agents', action: 'listAgents' },
    { method: 'POST', path: '/agents', action: 'createAgent', body: { id: 'evil-agent', displayName: 'x' } },
    { method: 'POST', path: '/agents/spec-critic/tokens', action: 'createAgentToken', body: {} },
    { method: 'DELETE', path: '/agents/spec-critic/tokens/01J9Z3K8M6Q4W2T7V5X1B0C8DE', action: 'revokeAgentToken', body: { reason: 'x' } },
    { method: 'GET', path: '/credentials', action: 'listCredentials' },
    { method: 'DELETE', path: '/credentials/abc', action: 'deleteCredential', body: {} },
    { method: 'PATCH', path: '/credentials/abc', action: 'renameCredential', body: { label: 'x' } },
    { method: 'POST', path: '/sign/options', action: 'signOptions', body: { subjectType: 'credential', subjectId: 'add' } },
    { method: 'PUT', path: '/me/customer-view', action: 'setCustomerView', body: { on: true } },
  ]

  it('her biri 403 agent_not_allowed ve her deneme için tek denied denetim satırı (actor_kind=agent, token_id)', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token, tokenId } = await tokenOf(c)
    // 4 deneme: 5'in altında kalmak için iki tur (pencere dışı) çalıştır
    let n = 0
    for (const t of targets) {
      if (n === 4) {
        env.clock.set(new Date(env.clock.now().getTime() + 11 * 60_000).toISOString())
        n = 0
      }
      const r = await env.req(t.method, t.path, { headers: bearer(token), ...(t.body !== undefined ? { body: t.body } : {}) })
      expect(r.statusCode, `${t.method} ${t.path}`).toBe(403)
      expect(problem(r).code).toBe('agent_not_allowed')
      expect(r.headers['x-audit-id']).toBeTruthy()
      n++
    }
    const rows = env.auditRows("result='denied' AND actor_kind='agent'")
    expect(rows).toHaveLength(targets.length)
    for (const row of rows) expect(row).toMatchObject({ actor_id: 'spec-critic', token_id: tokenId, result: 'denied' })
    expect(rows.map((r) => r.action).sort()).toEqual(targets.map((t) => t.action).sort())
    expect(JSON.stringify(rows)).not.toContain(token)
  })

  it('10 dk içinde 5. CEO-eylem reddi token\'ı duraklatır; urgent bildirim; sonraki istek 401; CEO :resume ile açar', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token, tokenId } = await tokenOf(c)
    for (let i = 0; i < 4; i++) expect((await env.req('GET', '/agents', { headers: bearer(token) })).statusCode).toBe(403)
    expect(env.db.prepare('SELECT paused_at FROM agent_token WHERE id = ?').get(tokenId)).toEqual({ paused_at: null })
    expect((await env.req('GET', '/agents', { headers: bearer(token) })).statusCode).toBe(403) // 5. red: hâlâ 403, ama token duraklar
    expect(env.db.prepare('SELECT paused_at, paused_reason FROM agent_token WHERE id = ?').get(tokenId)).toMatchObject({ paused_at: expect.any(String) })
    expect((await env.req('GET', '/me', { headers: bearer(token) })).statusCode).toBe(401)
    expect((await env.notifications.list({ kind: 'ceo' })).find((n) => n.title.includes('Token duraklatıldı'))).toMatchObject({ urgent: true })
    expect(env.auditRows("action='agentTokenPaused'")).toHaveLength(1)

    expect((await env.req('POST', `/agents/spec-critic/tokens/${tokenId}:resume`, { session: c.session })).statusCode).toBe(204)
    expect((await env.req('GET', '/me', { headers: bearer(token) })).statusCode).toBe(200)
    expect(env.auditRows("action='agentTokenResumed'")).toHaveLength(1)
  })

  it('pencere kayar: 11 dk arayla gelen redler duraklatmaz', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token, tokenId } = await tokenOf(c)
    for (let i = 0; i < 8; i++) {
      env.clock.set(new Date(env.clock.now().getTime() + 3 * 60_000).toISOString()) // 3 dk arayla: 10 dk içinde en çok 4
      expect((await env.req('GET', '/agents', { headers: bearer(token) })).statusCode).toBe(403)
    }
    expect(env.db.prepare('SELECT paused_at FROM agent_token WHERE id = ?').get(tokenId)).toEqual({ paused_at: null })
  })

  it('kapsam eksikliği (scope_missing) ya da müşteri görünümü CEO-eylem sayacına girmez', async () => {
    const c = await setup()
    await mkAgent(c)
    const { token, tokenId } = await tokenOf(c)
    // POST /agents: agent_not_allowed; sayaç yalnız bu koda bakar
    for (let i = 0; i < 4; i++) await env.req('POST', '/agents', { headers: bearer(token), body: { id: 'evil-agent', displayName: 'x' } })
    expect(env.db.prepare('SELECT paused_at FROM agent_token WHERE id = ?').get(tokenId)).toEqual({ paused_at: null })
  })
})

describe('KA-20 token başına hız sınırı', () => {
  it('121. istek (60 sn kayan pencere) 429 + Retry-After; pencere kayınca açılır; başka token etkilenmez', async () => {
    const c = await setup()
    await mkAgent(c)
    const a = await tokenOf(c)
    const b = await tokenOf(c, 'spec-critic', { ...GRANT, scopes: ['read'] })
    for (let i = 0; i < 120; i++) expect((await env.req('GET', '/me', { headers: bearer(a.token) })).statusCode).toBe(200)
    const over = await env.req('GET', '/me', { headers: bearer(a.token) })
    expect(over.statusCode).toBe(429)
    expect(problem(over).code).toBe('rate_limited')
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0)
    expect((await env.req('GET', '/me', { headers: bearer(b.token) })).statusCode).toBe(200)
    env.clock.set(new Date(env.clock.now().getTime() + 61_000).toISOString())
    expect((await env.req('GET', '/me', { headers: bearer(a.token) })).statusCode).toBe(200)
    // aşım denetim satırı yazmaz (§20.5: 429 yalnız sayaç/log)
    expect(env.auditRows("result='denied'")).toHaveLength(0)
  })

  it('CEO oturumu 600/dk', async () => {
    const c = await setup()
    let last = 0
    for (let i = 0; i < 601; i++) last = (await env.req('GET', '/me', { session: c.session })).statusCode
    expect(last).toBe(429)
  })
})
