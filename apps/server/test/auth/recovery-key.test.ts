import { afterEach, describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import { codeHash, generateCode } from '../../src/auth/words.js'
import { ADMIN, identityEnv, type Env, type Session } from './env.js'

// spec-0025: boş kurulumda kodsuz ilk admin, süresiz kurtarma anahtarı (8 kelime), anahtarla sıfırlama, oluştur/yenile.

let env: Env
afterEach(async () => env?.close())

const PROXY_NET = '172.30.0.1'
const NEW_PW = 'yepyeni-parola-55-incir'
const CTX = { ip: '127.0.0.1', userAgent: 'x', requestId: 'r' }
const LOCAL = { TABTAB_ORIGIN: 'http://localhost:7300' }
const OPEN = { ...LOCAL, TABTAB_SETUP_OPEN_SOURCE: PROXY_NET }
const code403 = (r: { statusCode: number; json(): unknown }) => [r.statusCode, (r.json() as { code: string }).code]

const status = async (from: string, headers: Record<string, string> = {}) =>
  ((await env.req('GET', '/auth/status', { remoteAddress: from, headers: { host: 'localhost:7300', ...headers } })).json() as { setupCodeRequired: boolean }).setupCodeRequired
const setup = (from: string, o: { setupCode?: string; headers?: Record<string, string> } = {}) =>
  env.req('POST', '/auth/setup-admin', { remoteAddress: from, headers: { host: 'localhost:7300', ...o.headers }, body: { username: ADMIN.username, password: ADMIN.password, ...(o.setupCode ? { setupCode: o.setupCode } : {}) } })

const reset = (code: string, newPassword = NEW_PW) => env.req('POST', '/auth/password/reset', { body: { code, newPassword } })
const keyOf = (r: { json(): unknown }) => (r.json() as { recoveryKey: string }).recoveryKey
const stored = () => env.db.prepare("SELECT recovery_key_hash h, recovery_key_created_at at FROM ceo_user WHERE id='ceo'").get() as { h: string | null; at: string | null }
const failures = () => (env.db.prepare("SELECT failed_logins f FROM ceo_user WHERE id='ceo'").get() as { f: number }).f

/** HTTP kurulumu: admin + anahtar + oturum. */
async function installed(): Promise<{ key: string; session: Session }> {
  const { res, session } = await env.setupAdmin()
  expect(res.statusCode, res.body).toBe(200)
  return { key: keyOf(res), session: session! }
}

describe('AC-1/AC-2 kodsuz kurulum', () => {
  it.each([PROXY_NET, `::ffff:${PROXY_NET}`, '127.0.0.1', '::1'])('yerel kip + izinli adres ayarı: %s kodsuz 200', async (from) => {
    env = identityEnv(OPEN)
    expect(await status(from)).toBe(false)
    const r = await setup(from)
    expect(r.statusCode, r.body).toBe(200)
  })

  it.each([{}, { TABTAB_SETUP_OPEN_SOURCE: '' }])('ayar yok ya da boş (%o): aynı adres kod ister, doğru kodla 200', async (over) => {
    env = identityEnv({ ...LOCAL, ...over })
    expect(await status(PROXY_NET)).toBe(true)
    expect(await status('127.0.0.1')).toBe(false)
    expect(code403(await setup(PROXY_NET))).toEqual([403, 'forbidden'])
    expect((await setup(PROXY_NET, { setupCode: (await asSystem(() => env.services.password.setupCode()))! })).statusCode).toBe(200)
  })

  it('izinli olmayan adres, sahte X-Forwarded-For ve yerel kip dışı kod ister', async () => {
    env = identityEnv(OPEN)
    const spoof = { 'x-forwarded-for': '127.0.0.1' }
    for (const from of ['172.30.0.4', '192.168.1.50']) {
      expect(await status(from), from).toBe(true)
      expect((await setup(from)).statusCode, from).toBe(403)
    }
    // güvenilir proxy adresi (172.30.0.2): request.ip başlıktan 127.0.0.1 olur ama soket adresi izinli değil
    expect(await status('172.30.0.2', spoof)).toBe(true)
    expect((await setup('172.30.0.2', { headers: spoof })).statusCode).toBe(403)
    await env.close()
    env = identityEnv({ TABTAB_SETUP_OPEN_SOURCE: PROXY_NET }) // ağ kipi
    expect((await env.setupAdmin({ remoteAddress: PROXY_NET })).res.statusCode).toBe(403)
    // ağ kipinde güvenilir Caddy üzerinden loopback bugünkü gibi kodsuz
    const viaProxy = await env.req('POST', '/auth/setup-admin', { remoteAddress: '172.30.0.2', headers: spoof, body: { username: 'ceo', password: ADMIN.password } })
    expect(viaProxy.statusCode, viaProxy.body).toBe(200)
  })

  const ROWS: Record<string, (e: Env) => void> = {
    ceo_user: (e) => void e.db.prepare("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', '2026-01-01')").run(),
    agent_token: (e) => {
      e.db.prepare("INSERT INTO agent (id, display_name, created_at) VALUES ('a1', 'a1', '2026-01-01')").run()
      e.db.prepare("INSERT INTO agent_token (id, agent_id, token_hash, prefix, scopes, projects, created_at, expires_at) VALUES ('t1', 'a1', 'h', 'p', '[]', '[]', '2026-01-01', '2099-01-01')").run()
    },
    project: (e) => void e.db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('p1', 'PP', 't', '2026-01-01', '2026-12-31', '2026-01-01', '2026-01-01')").run(),
  }

  it.each(Object.keys(ROWS))('admin yok ama %s satırı var: loopback dahil kod ister', async (table) => {
    env = identityEnv(OPEN)
    ROWS[table]!(env)
    for (const from of ['127.0.0.1', PROXY_NET]) {
      expect(await status(from), from).toBe(true)
      expect((await setup(from)).statusCode, from).toBe(403)
    }
    expect((await setup('127.0.0.1', { setupCode: (await asSystem(() => env.services.password.setupCode()))! })).statusCode).toBe(200)
  })

  it('denetim ile yazma arasında (scrypt sürerken) satır eklenirse kodsuz istek 403, hiçbir şey yazılmaz', async () => {
    env = identityEnv()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const pending = asSystem(() => env.services.password.createAdmin({ username: 'ceo', password: ADMIN.password }, CTX))
    ROWS.project!(env)
    await expect(pending).rejects.toMatchObject({ status: 403 })
    for (const t of ['ceo_user', 'session', 'audit_event']) expect(env.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get(), t).toEqual({ c: 0 })
  })
})

describe('AC-4 kurulumda anahtar', () => {
  it('yanıt 8 kelime taşır; yalnız özet ve tarih saklanır; durum ucu "var" döner; no-store', async () => {
    env = identityEnv()
    const { res, session } = await env.setupAdmin()
    const key = keyOf(res)
    expect(key.split('-')).toHaveLength(8)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(stored()).toEqual({ h: codeHash(`reckey:${key}`), at: env.clock.now().toISOString() })
    const st = await env.req('GET', '/auth/recovery-key', { session })
    expect(st.json()).toEqual({ exists: true, createdAt: env.clock.now().toISOString() })
    expect(st.headers['cache-control']).toBe('no-store')
    const created = env.auditRows("action='createSuperAdmin'")[0]!
    expect(JSON.parse(created.payload_json)).toMatchObject({ recoveryKeyIssued: true })
    expect(env.auditRows("action='recoveryKeyCreated'")).toHaveLength(0)
    expect(env.db.prepare('SELECT COUNT(*) c FROM notification').get()).toEqual({ c: 0 })
  })
})

describe('AC-5 anahtar ya da kodla sıfırlama', () => {
  it('büyük harf + boşlukla anahtar, hesap kilitliyken: 200 + yeni anahtar; eski parola, anahtar, kodlar, oturum ve kilit gider', async () => {
    env = identityEnv()
    const { key, session } = await installed()
    env.db.prepare("INSERT INTO password_reset_code (code_hash, created_at, expires_at) VALUES ('x', '2026-01-01', '2099-01-01')").run()
    env.db.prepare("UPDATE ceo_user SET failed_logins = 9, locked_until = '2099-01-01T00:00:00.000Z'").run()
    const r = await reset(key.toUpperCase().replaceAll('-', ' '))
    expect(r.statusCode, r.body).toBe(200)
    expect(r.headers['cache-control']).toBe('no-store')
    expect(keyOf(r)).not.toBe(key)
    expect(stored().h).toBe(codeHash(`reckey:${keyOf(r)}`))
    expect(env.db.prepare('SELECT COUNT(*) c FROM password_reset_code WHERE used_at IS NULL').get()).toEqual({ c: 0 })
    expect(env.db.prepare('SELECT failed_logins f, locked_until l FROM ceo_user').get()).toEqual({ f: 0, l: null })
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(401)
    expect((await reset(key)).statusCode).toBe(401)
    expect((await env.passwordLogin()).res.statusCode).toBe(401)
    expect((await env.passwordLogin({ password: NEW_PW })).res.statusCode).toBe(200)
    const audit = env.auditRows("action='passwordReset'")
    expect(JSON.parse(audit[0]!.payload_json)).toMatchObject({ via: 'key', recoveryKeyIssued: true })
    expect(env.db.prepare('SELECT title, to_path FROM notification').all()).toContainEqual({ title: 'Parola, kurtarma anahtarıyla sıfırlandı. Siz yapmadıysanız parolanızı değiştirin ve anahtarı yenileyin.', to_path: '/ayarlar/guvenlik' })
  })

  it('reset-password kodu anahtarı geçersiz kılar; kodla sıfırlama 200 + yeni anahtar, mevcut bildirim; parola değiştirme anahtara dokunmaz', async () => {
    env = identityEnv()
    const { key } = await installed()
    const { code } = await asSystem(() => env.services.password.issueResetCode())
    expect(stored()).toEqual({ h: null, at: null })
    expect((await reset(key)).statusCode).toBe(401)
    const r = await reset(code)
    expect(r.statusCode, r.body).toBe(200)
    expect(stored().h).toBe(codeHash(`reckey:${keyOf(r)}`))
    expect(JSON.parse(env.auditRows("action='passwordReset'")[0]!.payload_json)).toMatchObject({ via: 'code' })
    expect(env.db.prepare('SELECT title FROM notification').all()).toEqual([{ title: 'Parola sıfırlama kodu kullanıldı' }])
    const { session } = await env.passwordLogin({ password: NEW_PW })
    const before = stored()
    expect((await env.req('POST', '/auth/password', { session, body: { currentPassword: NEW_PW, newPassword: 'bir-baska-parola-66-nar' } })).statusCode).toBe(204)
    expect(stored()).toEqual(before)
  })

  it('aynı anahtarla eşzamanlı iki istekten biri 200, öbürü 401', async () => {
    env = identityEnv()
    const { key } = await installed()
    const r = await Promise.all([reset(key), reset(key, 'bir-baska-parola-66-nar')])
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 401])
    expect(env.auditRows("action='passwordReset'")).toHaveLength(1)
  })
})

describe('AC-6 redler', () => {
  it('yanlış anahtar, kullanılmış anahtar, süresi dolmuş kod, anahtarsız hesap ve admin yokluğu aynı 401; sayaç artmaz; zayıf parola anahtarı harcamaz', async () => {
    env = identityEnv()
    const bodies: unknown[] = []
    const rejected = async (code: string) => {
      const r = await reset(code)
      expect(r.statusCode, r.body).toBe(401)
      bodies.push({ ...(r.json() as object), instance: undefined, requestId: undefined })
      env.clock.set(new Date(env.clock.now().getTime() + 30_000).toISOString()) // adres kovası 10/dk
    }
    await rejected(generateCode()) // admin yok
    const { key } = await installed()
    const weak = await reset(key, 'password1234')
    expect(weak.statusCode).toBe(422)
    expect(stored().h).toBe(codeHash(`reckey:${key}`))
    await rejected(generateCode())
    const next = keyOf(await reset(key))
    await rejected(key)
    const { code } = await asSystem(() => env.services.password.issueResetCode())
    await rejected(next) // anahtarsız hesap
    env.clock.set(new Date(env.clock.now().getTime() + 11 * 60_000).toISOString())
    await rejected(code)
    expect(failures()).toBe(0)
    for (const b of bodies) expect(b).toEqual(bodies[0])
  })

  it('adres başına sınır aşılınca 429', async () => {
    env = identityEnv()
    const codes: number[] = []
    for (let i = 0; i < 11; i++) codes.push((await reset(generateCode())).statusCode)
    expect(codes.at(-1)).toBe(429)
  })
})

describe('AC-7 oluştur / yenile', () => {
  const renew = (session: Session | undefined, password: string = ADMIN.password, extra: Parameters<Env['req']>[2] = {}) => env.req('POST', '/auth/recovery-key', { session, body: { password }, ...extra })

  it('doğru parola 200, eski anahtar düşer; denetim (çapalı) ve bildirim', async () => {
    env = identityEnv()
    const { key, session } = await installed()
    const r = await renew(session)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.headers['cache-control']).toBe('no-store')
    expect(r.json()).toEqual({ recoveryKey: keyOf(r), createdAt: env.clock.now().toISOString() })
    expect((await reset(key)).statusCode).toBe(401)
    const rows = env.auditRows("action='recoveryKeyCreated'")
    expect(rows).toHaveLength(1)
    expect(env.db.prepare('SELECT COUNT(*) c FROM audit_anchor WHERE event_id = ?').get(rows[0]!.id)).toEqual({ c: 1 })
    expect(env.db.prepare('SELECT title, to_path FROM notification').all()).toEqual([{ title: 'Yeni kurtarma anahtarı oluşturuldu. Siz yapmadıysanız parolanızı değiştirin ve anahtarı yenileyin.', to_path: '/ayarlar/guvenlik' }])
  })

  it('yanlış parola 401 ve kilit sayacı; kilitliyken 429; oturumsuz/ajan 401; CSRF ve yabancı Origin 403; müşteri görünümünde 404', async () => {
    env = identityEnv()
    const { session } = await installed()
    const before = stored()
    expect((await renew(undefined)).statusCode).toBe(401)
    expect((await env.req('GET', '/auth/recovery-key')).statusCode).toBe(401)
    for (const m of ['GET', 'POST'] as const) {
      expect((await env.req(m, '/auth/recovery-key', { headers: { authorization: 'Bearer tt_agent_x' }, ...(m === 'POST' ? { body: { password: ADMIN.password } } : {}) })).statusCode, m).toBe(401)
    }
    expect(code403(await renew(session, ADMIN.password, { csrf: false }))).toEqual([403, 'csrf'])
    expect(code403(await renew(session, ADMIN.password, { origin: 'https://kotu.example' }))).toEqual([403, 'origin'])
    expect((await renew(session, 'yanlis-parola-77-limon')).statusCode).toBe(401)
    expect(failures()).toBe(1)
    env.db.prepare("UPDATE ceo_user SET locked_until = '2099-01-01T00:00:00.000Z'").run()
    expect((await renew(session)).statusCode).toBe(429)
    env.db.prepare('UPDATE ceo_user SET locked_until = NULL').run()
    expect((await env.req('PUT', '/me/customer-view', { session, body: { on: true } })).statusCode).toBe(200)
    expect((await env.req('GET', '/auth/recovery-key', { session })).statusCode).toBe(404)
    expect((await renew(session)).statusCode).toBe(404)
    expect(stored()).toEqual(before)
  })

  it.each([
    ['parola değişir', "UPDATE ceo_user SET password_hash = 'scrypt$disabled'"],
    ['oturum kapanır', "UPDATE session SET revoked_at = '2026-01-01T00:00:00.000Z'"],
  ])('parola denetimi ile yazma arasında %s: 401, hiçbir şey yazılmaz', async (_n, sql) => {
    env = identityEnv()
    await installed()
    const before = stored()
    const { idHash } = { idHash: (env.db.prepare('SELECT id_hash h FROM session').get() as { h: string }).h }
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const pending = asSystem(() => env.services.password.createRecoveryKey(ADMIN.password, { kind: 'ceo', sessionId: idHash }, CTX))
    env.db.prepare(sql).run()
    await expect(pending).rejects.toMatchObject({ status: 401 })
    expect(stored()).toEqual(before)
    expect(env.auditRows("action='recoveryKeyCreated'")).toHaveLength(0)
  })
})

describe('AC-8 anahtar ve kod hiçbir yere sızmaz', () => {
  it('tüm tablolar ve sunucu günlüğü anahtarı ve kodu içermez', async () => {
    env = identityEnv()
    const { key, session } = await installed()
    const renewed = keyOf(await env.req('POST', '/auth/recovery-key', { session, body: { password: ADMIN.password }, headers: { 'idempotency-key': '01J00000000000000000000000' } }))
    const after = keyOf(await reset(renewed))
    const { code } = await asSystem(() => env.services.password.issueResetCode())
    await reset(code, 'kisa')
    const last = keyOf(await reset(code, 'bir-baska-parola-66-nar'))
    const tables = (env.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name)
    const dump = JSON.stringify([tables.map((t) => env.db.prepare(`SELECT * FROM "${t}"`).all()), env.logs.lines])
    expect(tables).toContain('idempotency_key')
    for (const secret of [key, renewed, after, code, last]) {
      expect(secret.split('-')).toHaveLength(8)
      expect(dump).not.toContain(secret)
      expect(dump).not.toContain(secret.split('-').join(' '))
    }
  })
})

describe('AC-2 yerel kip: request.ip de izinli olmalı (yalnız soket adresi yetmez)', () => {
  it('izinli soketten güvenilen proxy başlığı LAN adresi gösteriyorsa kod istenir', async () => {
    env = identityEnv({ ...OPEN, TABTAB_TRUSTED_PROXY: `${PROXY_NET}/32` })
    const lan = { 'x-forwarded-for': '192.168.1.50' }
    expect(await status(PROXY_NET, lan)).toBe(true)
    expect((await setup(PROXY_NET, { headers: lan })).statusCode).toBe(403)
  })
})

describe('AC-2 yabancı Origin ile kodsuz kurulum', () => {
  it('izinli adresten bile 403, hesap oluşmaz', async () => {
    env = identityEnv(OPEN)
    const r = await env.req('POST', '/auth/setup-admin', { remoteAddress: PROXY_NET, origin: 'http://evil.example', headers: { host: 'localhost:7300' }, body: { username: ADMIN.username, password: ADMIN.password } })
    expect(code403(r)).toEqual([403, 'origin'])
    expect(env.db.prepare('SELECT COUNT(*) c FROM ceo_user').get()).toEqual({ c: 0 })
  })
})
