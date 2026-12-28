import { once } from 'node:events'
import { asSystem } from '../helpers.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hashPassword, passwordIssue, SCRYPT, verifyPassword } from '../../src/auth/password.js'
import { LOCK_AFTER, RESET_TTL_MS } from '../../src/auth/password-auth.js'
import { IDLE_MS } from '../../src/auth/sessions.js'
import { ADMIN, identityEnv, ORIGIN, type Env } from './env.js'

// ADR-0008: parola girişi, süper admin (yalnız bir kez; loopback ya da kurulum kodu), kilit/geri çekilme, parola değiştirme,
// host CLI sıfırlama kodu, oturum süresi. scrypt maliyeti nedeniyle HTTP akışları az ve öz tutulur.

let env: Env
afterEach(async () => env?.close())

const problem = (r: { json(): unknown }) => r.json() as { code: string; status: number; errors?: Array<{ path: string; message: string }> }
const LAN = '192.168.1.50'

describe('scrypt özeti', () => {
  it('biçim scrypt$N$r$p$tuz$özet (N=2^15, r=8, p=1); her özet farklı tuz; doğru parola doğrulanır, yanlış/bozuk biçim false', async () => {
    const a = await hashPassword('doğru at pil zımba 42')
    const b = await hashPassword('doğru at pil zımba 42')
    const [alg, n, r, p, salt, hash] = a.split('$')
    expect([alg, Number(n), Number(r), Number(p)]).toEqual(['scrypt', 2 ** 15, 8, 1])
    expect([SCRYPT.N, SCRYPT.r, SCRYPT.p]).toEqual([2 ** 15, 8, 1])
    expect(Buffer.from(salt!, 'base64url')).toHaveLength(16)
    expect(Buffer.from(hash!, 'base64url')).toHaveLength(64)
    expect(a).not.toBe(b) // kullanıcıya özgü tuz
    expect(await verifyPassword('doğru at pil zımba 42', a)).toBe(true)
    expect(await verifyPassword('doğru at pil zımba 43', a)).toBe(false)
    expect(await verifyPassword('x', 'scrypt$disabled')).toBe(false)
    expect(await verifyPassword('x', 'bcrypt$1$2$3$4$5')).toBe(false)
    expect(await verifyPassword('x', `scrypt$${2 ** 25}$8$1$${salt}$${hash}`)).toBe(false) // aşırı N reddedilir (DoS)
  })

  it('parola politikası: en az 12, kullanıcı adı, yaygın/tek tip/ardışık', () => {
    expect(passwordIssue('kısa', 'ceo')).toBe('too_short')
    expect(passwordIssue('x'.repeat(257))).toBe('too_long')
    expect(passwordIssue('benim-ceo-parolam-1', 'ceo')).toBe('contains_username')
    expect(passwordIssue('password1234')).toBe('too_common')
    expect(passwordIssue('zzzzzzzzzzzzz')).toBe('too_simple')
    expect(passwordIssue('mnopqrstuvwxy')).toBe('too_simple')
    expect(passwordIssue('123456789012')).toBe('too_common')
    expect(passwordIssue('kirmizi-armut-12-gece', 'ceo')).toBeNull()
  })
})

describe('ilk süper admin (yalnız bir kez; loopback ya da kurulum kodu)', () => {
  it('loopback: kod gerekmez; oturum açar; /me kullanıcı adını verir; denetim + çapa; ikinci çağrı 409; kurulum kodu kapanır', async () => {
    env = identityEnv()
    expect((await env.req('GET', '/auth/status')).json()).toEqual({ adminExists: false, setupCodeRequired: false, passkeyLogin: false })
    const { res, session } = await env.setupAdmin()
    expect(res.statusCode, res.body).toBe(200)
    expect(res.cookies.find((c) => c.name === '__Host-tt_sid')).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' })
    expect((await env.req('GET', '/me', { session })).json()).toMatchObject({ kind: 'ceo', username: ADMIN.username })
    const row = env.auditRows("action='createSuperAdmin'")
    expect(row).toHaveLength(1)
    expect(env.db.prepare('SELECT COUNT(*) c FROM audit_anchor WHERE event_id = ?').get(row[0]!.id)).toEqual({ c: 1 })
    expect(JSON.stringify(env.auditRows())).not.toContain(ADMIN.password) // parola denetime girmez
    expect(JSON.stringify(env.db.prepare('SELECT password_hash FROM ceo_user').all())).not.toContain(ADMIN.password)
    const second = await env.setupAdmin({ username: 'baska', password: 'bambaska-parola-77-zeytin' })
    expect([second.res.statusCode, problem(second.res).code]).toEqual([409, 'admin_exists'])
    expect(await asSystem(() => env.services.password.setupCode())).toBeNull()
    expect((await env.req('GET', '/auth/status')).json()).toMatchObject({ adminExists: true })
  })

  it('LAN adresinden kod olmadan 403; yanlış kod 403; doğru kodla 200 (kod tek ömürlük, admin sonrası geçersiz)', async () => {
    env = identityEnv()
    expect((await env.req('GET', '/auth/status', { remoteAddress: LAN })).json()).toMatchObject({ adminExists: false, setupCodeRequired: true })
    const noCode = await env.setupAdmin({ remoteAddress: LAN })
    expect([noCode.res.statusCode, problem(noCode.res).code]).toEqual([403, 'forbidden'])
    const wrong = await env.setupAdmin({ remoteAddress: LAN, setupCode: 'aaaaa-bbbbb-ccccc-ddddd' })
    expect(wrong.res.statusCode).toBe(403)
    expect(env.db.prepare('SELECT COUNT(*) c FROM ceo_user WHERE password_hash IS NOT NULL').get()).toEqual({ c: 0 })
    const code = (await asSystem(() => env.services.password.setupCode()))!
    expect(code).toMatch(/^[0-9a-f]{5}(-[0-9a-f]{5}){3}$/)
    const ok = await env.setupAdmin({ remoteAddress: LAN, setupCode: code })
    expect(ok.res.statusCode, ok.res.body).toBe(200)
    const again = await env.setupAdmin({ remoteAddress: LAN, setupCode: code })
    expect(again.res.statusCode).toBe(409)
  })

  it('kurulum kodu veri dizinine de yazılır (0600), koşul aynı kalır; admin oluşunca dosya silinir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-code-'))
    try {
      env = identityEnv({ TABTAB_DATA_DIR: dir })
      const code = (await asSystem(() => env.services.password.setupCode()))!
      const f = join(dir, 'setup-code.txt')
      expect(readFileSync(f, 'utf8').trim()).toBe(code)
      expect(statSync(f).mode & 0o777).toBe(0o600)
      // dosyadaki kod da yetmez: LAN'dan yanlış kod yine 403, doğru kod 200 (tek kullanımlık)
      expect((await env.setupAdmin({ remoteAddress: LAN, setupCode: 'aaaaa-bbbbb-ccccc-ddddd' })).res.statusCode).toBe(403)
      expect((await env.setupAdmin({ remoteAddress: LAN, setupCode: code })).res.statusCode).toBe(200)
      expect(existsSync(f)).toBe(false)
    } finally {
      await env?.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('zayıf parola 422 (admin oluşmaz); Origin zorunlu', async () => {
    env = identityEnv()
    for (const [password, code] of [['kisa', 'too_short'], ['password1234', 'too_common'], ['benimceoparolam99', 'contains_username']] as const) {
      const r = await env.setupAdmin({ password, username: password === 'benimceoparolam99' ? 'ceo' : undefined })
      expect(r.res.statusCode, password).toBe(422)
      if (password !== 'kisa') expect(problem(r.res).errors?.[0]?.message).toBe(code)
    }
    expect(env.db.prepare('SELECT COUNT(*) c FROM ceo_user WHERE password_hash IS NOT NULL').get()).toEqual({ c: 0 })
    const noOrigin = await env.req('POST', '/auth/setup-admin', { origin: null, body: { username: 'ceo', password: ADMIN.password } })
    expect(problem(noOrigin).code).toBe('origin')
  })
})

describe('parola girişi, kilit ve geri çekilme', () => {
  it('doğru parola oturum verir (eski oturum iptal); yanlış parola ve yanlış kullanıcı adı aynı 401; kullanıcı adı büyük/küçük harf duyarsız', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const a = await env.passwordLogin({ username: 'CEO' })
    expect(a.res.statusCode, a.res.body).toBe(200)
    const b = await env.passwordLogin({ previous: a.session })
    expect(b.res.statusCode).toBe(200)
    expect((await env.req('GET', '/me', { session: a.session })).statusCode).toBe(401) // önceki oturum düştü
    expect((await env.req('GET', '/me', { session: b.session })).statusCode).toBe(200)
    const badPw = await env.passwordLogin({ password: 'yanlis-parola-77-limon' })
    const badUser = await env.passwordLogin({ username: 'yok-boyle-biri' })
    expect([badPw.res.statusCode, badUser.res.statusCode]).toEqual([401, 401])
    expect(badPw.res.json()).toEqual(badUser.res.json()) // oracle yok
    expect(env.auditRows("action='login'")).toHaveLength(2)
  })

  it(`${LOCK_AFTER} art arda hatadan sonra kilit (429 + Retry-After, doğru parola da reddedilir); süre dolunca açılır; başarı sayacı sıfırlar`, async () => {
    env = identityEnv()
    await env.seedAdmin()
    for (let i = 0; i < LOCK_AFTER; i++) {
      const r = await env.passwordLogin({ password: `yanlis-parola-${i}-limon-x` })
      expect(r.res.statusCode, `deneme ${i}`).toBe(401)
      env.clock.set(new Date(env.clock.now().getTime() + 5_000).toISOString()) // sınır kovasını (10/dk) aşmamak için
    }
    const locked = await env.passwordLogin()
    expect(locked.res.statusCode).toBe(429)
    expect(problem(locked.res).code).toBe('rate_limited')
    expect(Number(locked.res.headers['retry-after'])).toBeGreaterThan(0)
    expect(env.auditRows("action='loginLocked'")).toHaveLength(1)
    expect((await env.notifications.list({ kind: 'ceo' })).some((n) => n.urgent && n.title.includes('başarısız giriş'))).toBe(true)
    env.clock.set(new Date(env.clock.now().getTime() + 31_000).toISOString())
    const ok = await env.passwordLogin()
    expect(ok.res.statusCode, ok.res.body).toBe(200)
    expect(env.db.prepare("SELECT failed_logins f, locked_until l FROM ceo_user WHERE id='ceo'").get()).toEqual({ f: 0, l: null })
  })

  it('geri çekilme katlanır (30 sn → 60 sn) ve 15 dk ile sınırlanır', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const at = () => env.clock.now().getTime()
    for (let i = 0; i < LOCK_AFTER; i++) await env.passwordLogin({ password: `yanlis-${i}-parola-limon` })
    const l1 = Date.parse((env.db.prepare("SELECT locked_until l FROM ceo_user").get() as { l: string }).l) - at()
    expect(l1).toBe(30_000)
    env.clock.set(new Date(at() + 31_000).toISOString())
    await env.passwordLogin({ password: 'yanlis-bir-daha-limon' })
    const l2 = Date.parse((env.db.prepare("SELECT locked_until l FROM ceo_user").get() as { l: string }).l) - at()
    expect(l2).toBe(60_000)
    env.db.prepare("UPDATE ceo_user SET failed_logins = 40, locked_until = NULL").run()
    env.clock.set(new Date(at() + 61_000).toISOString())
    await env.passwordLogin({ password: 'yanlis-yine-parola-limon' })
    const cap = Date.parse((env.db.prepare("SELECT locked_until l FROM ceo_user").get() as { l: string }).l) - at()
    expect(cap).toBe(15 * 60_000)
  })

  it('oturum süresi yapılandırılabilir: varsayılan 12 sa, TABTAB_SESSION_IDLE_HOURS ile değişir', async () => {
    expect(IDLE_MS).toBe(12 * 3600_000)
    env = identityEnv({ TABTAB_SESSION_IDLE_HOURS: '1' })
    await env.seedAdmin()
    const { session } = await env.passwordLogin()
    env.clock.set(new Date(env.clock.now().getTime() + 59 * 60_000).toISOString())
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(200) // kayan süre yenilendi
    env.clock.set(new Date(env.clock.now().getTime() + 61 * 60_000).toISOString())
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(401)
  })
})

describe('parola değiştirme (yeniden doğrulama) ve host CLI sıfırlama', () => {
  it('mevcut parola şart (yanlış 401, oturum düşmez); zayıf yeni parola 422; başarıda diğer oturumlar düşer, mevcut kalır; eski parola artık geçmez', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const a = (await env.passwordLogin()).session!
    const other = (await env.passwordLogin()).session! // iki cihaz (ilk oturum önceki oturumu iptal etmez: `previous` verilmedi)
    const bad = await env.req('POST', '/auth/password', { session: a, body: { currentPassword: 'yanlis-parola-77-limon', newPassword: 'yepyeni-parola-55-incir' } })
    expect([bad.statusCode, problem(bad).code]).toEqual([401, 'unauthenticated'])
    const weak = await env.req('POST', '/auth/password', { session: a, body: { currentPassword: ADMIN.password, newPassword: 'password1234' } })
    expect([weak.statusCode, problem(weak).errors?.[0]?.message]).toEqual([422, 'too_common'])
    const same = await env.req('POST', '/auth/password', { session: a, body: { currentPassword: ADMIN.password, newPassword: ADMIN.password } })
    expect(same.statusCode).toBe(422)
    expect((await env.req('POST', '/auth/password', { body: { currentPassword: ADMIN.password, newPassword: 'yepyeni-parola-55-incir' } })).statusCode).toBe(401) // oturumsuz
    const ok = await env.req('POST', '/auth/password', { session: a, body: { currentPassword: ADMIN.password, newPassword: 'yepyeni-parola-55-incir' } })
    expect(ok.statusCode, ok.body).toBe(204)
    expect((await env.req('GET', '/me', { session: a })).statusCode).toBe(200)
    expect((await env.req('GET', '/me', { session: other })).statusCode).toBe(401)
    expect((await env.passwordLogin()).res.statusCode).toBe(401) // eski parola
    expect((await env.passwordLogin({ password: 'yepyeni-parola-55-incir' })).res.statusCode).toBe(200)
    const au = env.auditRows("action='changePassword'")
    expect(au).toHaveLength(1)
    expect(JSON.stringify(env.auditRows())).not.toContain('yepyeni-parola')
  })

  it('reset-password kodu: 10 dk, tek kullanım; yanlış kod 401; başarıda tüm oturumlar düşer, kilit açılır; yeni parola geçer', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const s = (await env.passwordLogin()).session!
    const { code } = await asSystem(() => env.services.password.issueResetCode())
    const wrong = await env.req('POST', '/auth/password/reset', { body: { code: 'balden-kimor-zenal-hasur-pelar-dikon-fumer-gasis', newPassword: 'yepyeni-parola-55-incir' } })
    expect(wrong.statusCode).toBe(401)
    const weak = await env.req('POST', '/auth/password/reset', { body: { code, newPassword: 'kisa' } })
    expect(weak.statusCode).toBe(422)
    const ok = await env.req('POST', '/auth/password/reset', { body: { code, newPassword: 'yepyeni-parola-55-incir' } })
    expect(ok.statusCode, ok.body).toBe(200)
    expect((await env.req('GET', '/me', { session: s })).statusCode).toBe(401)
    expect((await env.req('POST', '/auth/password/reset', { body: { code, newPassword: 'bir-baska-parola-66-nar' } })).statusCode).toBe(401) // tek kullanım
    expect((await env.passwordLogin({ password: 'yepyeni-parola-55-incir' })).res.statusCode).toBe(200)
    expect(env.auditRows("action='passwordReset'")).toHaveLength(1)
    expect(JSON.stringify(env.auditRows())).not.toContain(code)
    // süre
    const late = await asSystem(() => env.services.password.issueResetCode())
    env.clock.set(new Date(env.clock.now().getTime() + RESET_TTL_MS + 1000).toISOString())
    expect((await env.req('POST', '/auth/password/reset', { body: { code: late.code, newPassword: 'bir-baska-parola-66-nar' } })).statusCode).toBe(401)
  })

  it('REQ-13: kod üretildiği an eski parola ve açık oturumlar kapanır; süresi dolan kod reddedilir, yeniden üretilen çalışır', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const s = (await env.passwordLogin()).session!
    const first = await asSystem(() => env.services.password.issueResetCode())
    expect((await env.req('GET', '/me', { session: s })).statusCode).toBe(401)
    expect((await env.passwordLogin()).res.statusCode).toBe(401) // eski parola
    env.clock.set(new Date(env.clock.now().getTime() + RESET_TTL_MS + 1000).toISOString())
    expect((await env.req('POST', '/auth/password/reset', { body: { code: first.code, newPassword: 'yepyeni-parola-55-incir' } })).statusCode).toBe(401)
    expect((await env.passwordLogin()).res.statusCode).toBe(401) // süre dolsa da açılmaz
    const again = await asSystem(() => env.services.password.issueResetCode())
    expect((await env.req('POST', '/auth/password/reset', { body: { code: again.code, newPassword: 'yepyeni-parola-55-incir' } })).statusCode).toBe(200)
    expect((await env.passwordLogin({ password: 'yepyeni-parola-55-incir' })).res.statusCode).toBe(200)
  })

  it('REQ-13: kod üretilirken süren giriş ve parola değiştirme 401 alır, oturum ya da parola yazılmaz', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const ctx = { ip: '127.0.0.1', userAgent: 'x', requestId: 'r' }
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const login = asSystem(() => env.services.password.login(ADMIN, null, ctx)) // scrypt sürüyor
    await asSystem(() => env.services.password.issueResetCode())
    await expect(login).rejects.toMatchObject({ status: 401 })
    expect(env.db.prepare('SELECT COUNT(*) c FROM session WHERE revoked_at IS NULL').get()).toEqual({ c: 0 })
    await env.seedAdmin()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const change = asSystem(() => env.services.password.changePassword({ currentPassword: ADMIN.password, newPassword: 'yepyeni-parola-55-incir' }, { kind: 'ceo', sessionId: 'x' }, ctx))
    await asSystem(() => env.services.password.issueResetCode())
    await expect(change).rejects.toMatchObject({ status: 401 })
    expect(env.db.prepare('SELECT password_hash h FROM ceo_user').get()).toEqual({ h: 'scrypt$disabled' })
  })

  it('REQ-13: kod üretilmeden önce başlayıp yarım kalan istek 401 alır ve hiçbir şey yazmaz', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const s = (await env.passwordLogin()).session!
    await env.app.listen({ host: '127.0.0.1', port: 0 })
    const { port } = env.app.server.address() as AddressInfo
    const body = JSON.stringify({ code: 'ZZ', title: 'x', startDate: '2026-01-01', targetDate: '2026-12-31' })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const arrived = once(env.app.server, 'request')
    const parked = request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/api/v1/projects',
      agent: false,
      headers: { cookie: `${env.config.sessionCookie.name}=${s.cookie}`, origin: env.config.origin, 'x-csrf-token': s.csrf, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    })
    const status = new Promise<number | undefined>((ok, fail) => {
      parked.on('response', (res) => ok(res.resume().statusCode))
      parked.on('error', fail)
    })
    parked.write(body.slice(0, 1))
    await arrived
    await new Promise<void>((ok) => setImmediate(ok)) // onRequest (oturum doğrulaması) biter; gövde hâlâ eksik
    await asSystem(() => env.services.password.issueResetCode())
    parked.end(body.slice(1))
    expect(await status).toBe(401)
    expect(env.db.prepare('SELECT COUNT(*) c FROM project').get()).toEqual({ c: 0 })
  })

  it('REQ-13: yönetici yokken kod üretilmez, hiçbir şey yazılmaz', async () => {
    env = identityEnv()
    await expect(asSystem(() => env.services.password.issueResetCode())).rejects.toThrow()
    expect(env.db.prepare('SELECT COUNT(*) c FROM password_reset_code').get()).toEqual({ c: 0 })
    expect(env.db.prepare('SELECT COUNT(*) c FROM ceo_user WHERE password_hash IS NOT NULL').get()).toEqual({ c: 0 })
  })

  it('passkey ek yöntemdir: oturum + parola yeniden doğrulamasıyla kayıt; yanlış parola 401; parola olmadan passkey kaydı yok', async () => {
    env = identityEnv()
    await env.seedAdmin()
    const { session } = await env.passwordLogin()
    const bad = await env.req('POST', '/auth/register/options', { session, body: { password: 'yanlis-parola-77-limon' } })
    expect(bad.statusCode).toBe(401)
    expect((await env.req('POST', '/auth/register/options', { body: { password: ADMIN.password } })).statusCode).toBe(401) // oturumsuz
    const ok = await env.req('POST', '/auth/register/options', { session, body: { password: ADMIN.password } })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ORIGIN).toContain('https://')
  })
})
