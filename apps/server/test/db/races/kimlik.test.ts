import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashPassword } from '../../../src/auth/password.js'
import { WORKER_AGENT_SCOPES as ALL_SCOPES } from '@tabtab/domain'
import { WebAuthn, type AssertionInput } from '../../../src/auth/webauthn.js'
import { recheckAuthority, runInContext } from '../../../src/core/tx.js'
import { AppError } from '../../../src/http/problem.js'
import { SecretIdempotency } from '../../../src/idempotency.js'
import { ADMIN, identityEnv, type Env, type OptionsBody } from '../../auth/env.js'
import { FakeAuthenticator } from '../../auth/fake-authenticator.js'
import { asSystem } from '../../helpers.js'
import { mcpEnv, type McpEnv } from '../../mcp/env.js'
import { anchorsSpooled, holdLock, queued, until } from '../testdb.js'

// Kimlik yarışları (spec-0031 Ek A: Y7, Y8, Y8b, Y14; Ek B: COMMIT sonrası yetki).

let e: Env

const REVOKE_PASSKEY = "UPDATE webauthn_credential SET revoked_at = '2026-01-01'"
const LOCK = "UPDATE ceo_user SET failed_logins = 5, locked_until = '2027-01-01T00:00:00.000Z' WHERE id = 'ceo'"
const NEW_PASSWORD = 'mavi-kiraz-34-sabah'
const ctx = { requestId: null }

const count = (sql: string) => (e.db.prepare(`SELECT COUNT(*) AS c FROM ${sql}`).get() as { c: number }).c
const sessions = () => count('session WHERE revoked_at IS NULL')
const user = () => e.db.prepare("SELECT password_hash AS hash, failed_logins AS failed, locked_until AS locked, recovery_key_hash AS rk FROM ceo_user WHERE id = 'ceo'").get() as { hash: string; failed: number; locked: string | null; rk: string | null }
const signCount = () => (e.db.prepare('SELECT sign_count AS c FROM webauthn_credential').get() as { c: number }).c
const alarms = () => count("notification WHERE title LIKE 'Passkey sayacı%'")
const newAuth = (counter: 'zero' | 'increment' = 'zero') => new FakeAuthenticator({ origin: e.config.origin, rpId: e.config.rpId, counter })
const outcome = (run: () => Promise<unknown>) => run().then(() => 'ok', (err: unknown) => (err as AppError).code ?? (err as Error).message)

/** `during`, doğrulama ile yazma arasında bir kez koşar. */
function duringVerify(during: () => void): void {
  const real = WebAuthn.prototype.verifyAssertion
  vi.spyOn(WebAuthn.prototype, 'verifyAssertion').mockImplementationOnce(async function (this: WebAuthn, ...args) {
    const r = await real.apply(this, args)
    during()
    return r
  })
}

async function loginBody(auth: FakeAuthenticator): Promise<{ nonce: string; assertion: AssertionInput }> {
  const o = (await e.req('POST', '/auth/login/options', { body: {} })).json() as OptionsBody
  return { nonce: o.nonce, assertion: auth.assertion(o.options.challenge) }
}

/** `send` yazma sırasına girince `sql` başka bağlantıdan COMMIT olur, sonra sıra açılır. */
async function whileQueued<T>(sql: string, send: () => Promise<T>, before: () => void = () => undefined): Promise<T> {
  const lock = holdLock(e.path)
  try {
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = send()
    await until(() => queued(e.adb) === 1, 4_000)
    before()
    expect(lock.sql(sql)).toBeGreaterThan(0)
    lock.release()
    return await p
  } catch (error) {
    try { lock.release() } catch { /* zaten bırakıldı */ }
    throw error
  }
}

beforeEach(() => {
  e = identityEnv()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await e.close()
})

describe('passkey yazma koşulu', () => {
  it('loginVerify: oturum ve giriş kaydı yok', async () => {
    const { auth } = await e.enroll()
    const body = await loginBody(auth)
    const before = sessions()
    duringVerify(() => e.db.exec(REVOKE_PASSKEY))
    const r = await e.req('POST', '/auth/login/verify', { body })
    expect([r.statusCode, (r.json() as { code: string }).code]).toEqual([401, 'unauthenticated'])
    expect(sessions()).toBe(before)
    expect(e.auditRows("action = 'login'")).toHaveLength(0)
    expect(alarms()).toBe(0)
  })

  it('giriş kaydı koşulu yazma işleminde okunur; nonce doğrulamadan önce yanmıştır', async () => {
    const { auth } = await e.enroll()
    const body = await loginBody(auth)
    const before = sessions()
    await anchorsSpooled(e.db)
    let lock: ReturnType<typeof holdLock> | undefined
    let used = 0
    duringVerify(() => {
      used = count('webauthn_challenge WHERE used_at IS NOT NULL AND purpose = \'login\'')
      lock = holdLock(e.path)
    })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = e.req('POST', '/auth/login/verify', { body })
    await until(() => lock !== undefined && queued(e.adb) === 1, 4_000)
    expect(used).toBe(1)
    lock!.sql(REVOKE_PASSKEY)
    lock!.release()
    expect((await p).statusCode).toBe(401)
    expect(sessions()).toBe(before)
  })

  it('verifyBound: token ve passkey kaydı yok', async () => {
    const { auth, session } = await e.enroll()
    expect((await e.req('POST', '/agents', { session, body: { id: 'yaris', displayName: 'yaris' } })).statusCode).toBe(201)
    const grant = { scopes: ['read'], projects: ['*'], ttlDays: 14 }
    const token = await e.signed(session, auth, { subjectType: 'token', subjectId: 'yaris', bind: grant })
    duringVerify(() => e.db.exec(REVOKE_PASSKEY))
    const r = await e.req('POST', '/agents/yaris/tokens', { session, body: { ...grant, ...token } })
    expect([r.statusCode, (r.json() as { code: string }).code]).toEqual([422, 'assertion_invalid'])
    expect(count('agent_token')).toBe(0)

    e.db.exec('UPDATE webauthn_credential SET revoked_at = NULL')
    const add = await e.signed(session, auth, { subjectType: 'credential', subjectId: 'add' })
    duringVerify(() => e.db.exec(REVOKE_PASSKEY))
    const o = await e.req('POST', '/auth/register/options', { session, body: add })
    expect(o.statusCode).toBe(422)
    expect(count("webauthn_challenge WHERE purpose = 'register' AND used_at IS NULL")).toBe(0)
  })

  it('passkey ekleme: onaylayan passkey kayıtta yeniden okunur', async () => {
    const { auth, session } = await e.enroll()
    const add = await e.signed(session, auth, { subjectType: 'credential', subjectId: 'add' })
    const o = (await e.req('POST', '/auth/register/options', { session, body: add })).json() as OptionsBody
    e.db.exec(REVOKE_PASSKEY)
    const r = await e.req('POST', '/auth/register/verify', { session, body: { nonce: o.nonce, attestation: newAuth().attestation(o.options.challenge) } })
    expect(r.statusCode).toBe(422)
    expect(count('webauthn_credential')).toBe(1)
  })
})

describe('passkey silme koşulu', () => {
  it('silme yazılmaz', async () => {
    const { auth, session } = await e.enroll()
    e.db.exec("INSERT INTO webauthn_credential (id, public_key, sign_count, label, created_at) VALUES ('diger', x'00', 0, 'Passkey 2', '2026-01-01')")
    const remove = await e.signed(session, auth, { subjectType: 'credential', subjectId: 'diger' })
    const real = e.services.identity.verifyBound.bind(e.services.identity)
    vi.spyOn(e.services.identity, 'verifyBound').mockImplementationOnce(async (a) => {
      const r = await real(a)
      e.db.exec("UPDATE webauthn_credential SET revoked_at = '2026-01-01' WHERE id <> 'diger'")
      return r
    })
    expect((await e.req('DELETE', '/credentials/diger', { session, body: remove })).statusCode).toBe(422)
    expect(count("webauthn_credential WHERE id = 'diger' AND revoked_at IS NULL")).toBe(1)
  })
})

describe('sign_count yalnız ileri gider', () => {
  const login = async (auth: FakeAuthenticator) => {
    const body = await loginBody(auth)
    duringVerify(() => e.db.exec('UPDATE webauthn_credential SET sign_count = 100'))
    return e.req('POST', '/auth/login/verify', { body })
  }

  it('loginVerify: doğrulama sürerken sayaç ilerlemişse 422, oturum yok, alarm', async () => {
    const { auth } = await e.enroll(newAuth('increment'))
    const before = sessions()
    const r = await login(auth)
    expect([r.statusCode, (r.json() as { code: string }).code]).toEqual([422, 'assertion_invalid'])
    expect([sessions(), signCount(), alarms()]).toEqual([before, 100, 1])
  })

  it('verifyBound: doğrulama sürerken sayaç ilerlemişse 422 ve sayaç geri gitmez', async () => {
    const { auth, session } = await e.enroll(newAuth('increment'))
    const add = await e.signed(session, auth, { subjectType: 'credential', subjectId: 'add' })
    duringVerify(() => e.db.exec('UPDATE webauthn_credential SET sign_count = 100'))
    expect((await e.req('POST', '/auth/register/options', { session, body: add })).statusCode).toBe(422)
    expect([signCount(), alarms()]).toEqual([100, 1])
  })

  it('alarm yazılamazsa yanıt aynı kalır', async () => {
    const { auth } = await e.enroll(newAuth('increment'))
    vi.spyOn(e.notifications, 'notifyAsync').mockRejectedValueOnce(new Error('yazılamadı'))
    expect((await login(auth)).statusCode).toBe(422)
    expect(JSON.stringify(e.logs.lines)).toContain('clone alarm write failed')
  })
})

describe('Y8: hata sayacı ve kilit', () => {
  const wrong = () => asSystem(() => e.services.password.login({ username: ADMIN.username, password: 'yanlis-parola-1234' }, null, ctx))

  it('10 paralel yanlış deneme sayacı 10 artırır', async () => {
    await e.seedAdmin()
    await Promise.all(Array.from({ length: 10 }, () => outcome(wrong)))
    expect(user().failed).toBe(10)
  })

  it('beşinci hatada bildirim yazılamazsa sayaç ve kilit durur', async () => {
    await e.seedAdmin()
    e.db.exec("UPDATE ceo_user SET failed_logins = 4, last_failed_at = '2026-11-18T10:00:00.000Z'")
    vi.spyOn(e.notifications, 'notifyAsync').mockRejectedValueOnce(new Error('yazılamadı'))
    await expect(wrong()).rejects.toThrow('yazılamadı')
    expect(user().failed).toBe(5)
    expect(user().locked).not.toBeNull()
    expect(e.auditRows("action = 'loginLocked'")).toHaveLength(0)
  })

  it('doğru parola sırada beklerken kilit: 429, oturum yok', async () => {
    await e.seedAdmin()
    const r = await whileQueued(LOCK, () => e.passwordLogin())
    expect(r.res.statusCode).toBe(429)
    expect(sessions()).toBe(0)
  })

  it('reauth sırada beklerken kilit: 429', async () => {
    await e.seedAdmin()
    expect(await whileQueued(LOCK, () => outcome(() => asSystem(() => e.services.password.reauth(ADMIN.password, ctx))))).toBe('rate_limited')
  })

  it.each([['changePassword'], ['createRecoveryKey']] as const)('%s: yeniden doğrulamadan sonra kilit: 429 ve hiçbir şey değişmez', async (name) => {
    await e.seedAdmin()
    const { session } = await e.passwordLogin()
    const before = user()
    const real = e.services.password.reauth.bind(e.services.password)
    vi.spyOn(e.services.password, 'reauth').mockImplementationOnce(async (...args) => {
      await real(...args)
      e.db.exec(LOCK)
    })
    const r = name === 'changePassword'
      ? await e.req('POST', '/auth/password', { session, body: { currentPassword: ADMIN.password, newPassword: NEW_PASSWORD } })
      : await e.req('POST', '/auth/recovery-key', { session, body: { password: ADMIN.password } })
    expect(r.statusCode).toBe(429)
    expect([user().hash, user().rk]).toEqual([before.hash, before.rk])
  })
})

describe('Y7: ilk yönetici ve ilk passkey', () => {
  it('10 paralel kurulum: 1 yönetici, 9 ret', async () => {
    const lock = holdLock(e.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const all = Promise.all(Array.from({ length: 10 }, () => outcome(() => asSystem(() => e.services.password.createAdmin({ username: ADMIN.username, password: ADMIN.password }, ctx)))))
    await until(() => queued(e.adb) === 10, 8_000).finally(() => lock.release())
    const rs = await all
    expect(rs.filter((x) => x === 'ok')).toHaveLength(1)
    expect(rs.filter((x) => x === 'admin_exists')).toHaveLength(9)
    expect(count('ceo_user')).toBe(1)
  })

  const firstPasskey = async () => {
    const { code } = await asSystem(() => e.services.codes.issue('enroll'))
    const o = (await e.req('POST', '/auth/register/options', { body: { enrollCode: code } })).json() as OptionsBody
    const attestation = newAuth().attestation(o.options.challenge)
    return () => e.req('POST', '/auth/register/verify', { body: { nonce: o.nonce, attestation } })
  }

  it('10 paralel ilk passkey (tek kod): 1 satır', async () => {
    const { code } = await asSystem(() => e.services.codes.issue('enroll'))
    const sends = []
    for (let i = 0; i < 10; i++) {
      const o = (await e.req('POST', '/auth/register/options', { body: { enrollCode: code }, remoteAddress: `10.0.0.${i + 1}` })).json() as OptionsBody
      sends.push({ nonce: o.nonce, attestation: newAuth().attestation(o.options.challenge) })
    }
    const rs = await Promise.all(sends.map((body, i) => e.req('POST', '/auth/register/verify', { body, remoteAddress: `10.0.0.${i + 1}` })))
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1)
    expect(count('webauthn_credential')).toBe(1)
  })

  it('kayıt sırada beklerken başka passkey eklenirse 409', async () => {
    const send = await firstPasskey()
    await anchorsSpooled(e.db)
    // Nonce tüketimi de sıradan geçer: kilit, attestation doğrulanırken alınır.
    const real = WebAuthn.prototype.verifyRegistration
    let lock: ReturnType<typeof holdLock> | undefined
    vi.spyOn(WebAuthn.prototype, 'verifyRegistration').mockImplementationOnce(async function (this: WebAuthn, ...args) {
      const r = await real.apply(this, args)
      lock = holdLock(e.path)
      return r
    })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = send()
    await until(() => lock !== undefined && queued(e.adb) === 1, 4_000)
    lock!.sql("INSERT INTO webauthn_credential (id, public_key, sign_count, label, created_at) VALUES ('once', x'00', 0, 'Passkey 1', '2026-01-01')")
    lock!.release()
    expect((await p).statusCode).toBe(409)
    expect(count('webauthn_credential')).toBe(1)
  })
})

describe('Y8b: tek kullanımlık değerler', () => {
  const reset = (code: string) => asSystem(() => e.services.password.resetPassword({ code, newPassword: NEW_PASSWORD }, ctx))

  it('aynı sıfırlama koduyla 10 istek: 1 başarı', async () => {
    await e.seedAdmin()
    const { code } = await asSystem(() => e.services.password.issueResetCode())
    const rs = await Promise.all(Array.from({ length: 10 }, () => outcome(() => reset(code))))
    expect(rs.filter((x) => x === 'ok')).toHaveLength(1)
  })

  it('süresi sıra beklerken dolan sıfırlama kodu: ret', async () => {
    await e.seedAdmin()
    const { code } = await asSystem(() => e.services.password.issueResetCode())
    await anchorsSpooled(e.db)
    const before = user().hash
    const r = await whileQueued(LOCK, () => outcome(() => reset(code)), () => e.clock.set('2026-11-18T10:11:00.000Z'))
    expect(r).toBe('unauthenticated')
    expect(user().hash).toBe(before)
  })

  it('aynı kurtarma koduyla iki passkey kaydı: 1 başarı', async () => {
    await e.enroll()
    const { code } = await asSystem(() => e.services.codes.issue('recovery'))
    const sends = []
    for (let i = 0; i < 2; i++) {
      const o = (await e.req('POST', '/auth/register/options', { body: { recoveryCode: code } })).json() as OptionsBody
      sends.push({ nonce: o.nonce, attestation: newAuth().attestation(o.options.challenge) })
    }
    const rs = await Promise.all(sends.map((body) => e.req('POST', '/auth/register/verify', { body })))
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409])
    expect(count('webauthn_credential')).toBe(2)
  })

  it('aynı nonce ile 10 giriş: 1 oturum; reddedilen imza nonce’ı geri vermez', async () => {
    const { auth } = await e.enroll()
    const body = await loginBody(auth)
    const before = sessions()
    const rs = await Promise.all(Array.from({ length: 10 }, () => outcome(() => asSystem(() => e.services.identity.loginVerify(body, null, ctx)))))
    expect(rs.filter((x) => x === 'ok')).toHaveLength(1)
    expect(sessions()).toBe(before + 1)

    const next = await loginBody(auth)
    const bad = { ...next, assertion: { ...next.assertion, response: { ...next.assertion.response, signature: 'AAAA' } } }
    expect((await e.req('POST', '/auth/login/verify', { body: bad })).statusCode).toBe(401)
    expect((await e.req('POST', '/auth/login/verify', { body: next })).statusCode).toBe(401)
  })
})

describe('Y14: daha önce COMMIT olmuş akışta karar yazması yetkiyi yeniden okur', () => {
  /** Akış önce bir COMMIT yapar, sonra yetki düşer; ardından `call`. */
  async function revokedAfterCommit(call: () => Promise<unknown>): Promise<string> {
    let revoked = false
    const authority = recheckAuthority('ceo', () => {
      if (revoked) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'x')
    })
    return runInContext(authority, async () => {
      await e.adb.tx(async () => void (await e.adb.run("UPDATE ceo_user SET display_name = 'CEO'")))
      revoked = true
      return outcome(call)
    })
  }
  const state = () => JSON.stringify([user(), sessions(), count('webauthn_credential WHERE revoked_at IS NULL'), count('audit_event')])

  it.each([['login'], ['changePassword'], ['createRecoveryKey'], ['resetPassword'], ['loginVerify'], ['registerVerify'], ['deleteCredential']] as const)('%s: 401 ve 0 satır', async (name) => {
    const { auth } = await e.enroll()
    await e.seedAdmin()
    const { session } = await e.passwordLogin()
    const idHash = (e.db.prepare('SELECT id_hash AS h FROM session ORDER BY rowid DESC LIMIT 1').get() as { h: string }).h
    const principal = { kind: 'ceo' as const, sessionId: idHash }
    const { code } = await asSystem(() => e.services.password.issueResetCode())
    e.db.prepare("UPDATE ceo_user SET password_hash = ? WHERE id = 'ceo'").run(await hashPassword(ADMIN.password))
    e.db.exec('UPDATE session SET revoked_at = NULL')
    const login = await loginBody(auth)
    const add = await e.signed(session!, auth, { subjectType: 'credential', subjectId: 'add' })
    const o = (await e.req('POST', '/auth/register/options', { session, body: add })).json() as OptionsBody
    const attestation = newAuth().attestation(o.options.challenge)
    const credentialId = auth.assertion('x').id
    const p = e.services.password
    const calls = {
      login: () => p.login(ADMIN, null, ctx),
      changePassword: () => p.changePassword({ currentPassword: ADMIN.password, newPassword: NEW_PASSWORD }, principal, ctx),
      createRecoveryKey: () => p.createRecoveryKey(ADMIN.password, principal, ctx),
      resetPassword: () => p.resetPassword({ code, newPassword: NEW_PASSWORD }, ctx),
      loginVerify: () => e.services.identity.loginVerify(login, null, ctx),
      registerVerify: () => e.services.identity.registerVerify({ nonce: o.nonce, attestation }, principal, ctx),
      deleteCredential: () => e.services.identity.deleteCredential(credentialId, {}, principal, ctx),
    }
    const before = state()
    expect(await revokedAfterCommit(calls[name])).toBe('unauthenticated')
    expect(state()).toBe(before)
  })

  it('createAdmin: 401 ve 0 satır', async () => {
    await e.seedAdmin()
    e.db.exec('DELETE FROM ceo_user')
    e.db.exec("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', '2026-01-01')")
    expect(await revokedAfterCommit(() => e.services.password.createAdmin({ username: ADMIN.username, password: ADMIN.password, setupCode: undefined }, ctx))).toBe('unauthenticated')
    expect(user().hash).toBeNull()
  })
})

describe('scrypt', () => {
  it('açık işlem içinden çağrılamaz', async () => {
    await expect(asSystem(() => e.adb.tx(() => hashPassword('x')))).rejects.toThrow('external call refused')
  })
})

describe('token yazma koşulu', () => {
  it('passkey yazma işleminde yeniden okunur', async () => {
    const { auth, session } = await e.enroll()
    await e.req('POST', '/agents', { session, body: { id: 'yaris', displayName: 'yaris' } })
    const grant = { scopes: ['read'], projects: ['*'], ttlDays: 14 }
    const token = await e.signed(session, auth, { subjectType: 'token', subjectId: 'yaris', bind: grant })
    const real = e.services.identity.verifyBound.bind(e.services.identity)
    vi.spyOn(e.services.identity, 'verifyBound').mockImplementationOnce(async (a) => {
      const r = await real(a)
      e.db.exec(REVOKE_PASSKEY)
      return r
    })
    const r = await e.req('POST', '/agents/yaris/tokens', { session, body: { ...grant, ...token } })
    expect(r.statusCode).toBe(422)
    expect(count('agent_token')).toBe(0)
  })
})

describe('Y18: POST /agents/:id/tokens', () => {
  it.each([['başarılı kapama'], ['kapama hatası']] as const)('%s: yineleme 409 alır, tek token', async (name) => {
    await e.seedAdmin()
    const { session } = await e.passwordLogin()
    await e.req('POST', '/agents', { session, body: { id: 'yaris', displayName: 'yaris' } })
    if (name === 'kapama hatası') vi.spyOn(SecretIdempotency.prototype, 'finishAsync').mockRejectedValueOnce(new Error('yazılamadı'))
    const send = () => e.req('POST', '/agents/yaris/tokens', { session, headers: { 'idempotency-key': 'token-yaris-0001' }, body: { scopes: ['read'], projects: ['*'], ttlDays: 14 } })
    expect((await send()).statusCode).toBe(201)
    expect((await send()).statusCode).toBe(409)
    expect(count('agent_token')).toBe(1)
  })
})

describe('Y3 ve Y17: ajan yazmaları', () => {
  let m: McpEnv
  beforeEach(async () => {
    m = await mcpEnv()
  })
  afterEach(async () => m.close())

  const claim = (agentId: string, issue: string) =>
    outcome(() => asSystem(() => m.env.services.agentWork.claim({ principal: { kind: 'agent', agentId, tokenId: 'tk', scopes: [...ALL_SCOPES], projects: '*', via: 'mcp' }, requestId: null }, issue)))

  it('sınır 3 iken 10 iş isteyen ajan: 3 aktif kayıt', async () => {
    const p = await m.project('SR')
    await m.agent('dev-a', [...ALL_SCOPES])
    expect((await m.ceo('PATCH', '/agent-work/settings', { body: { maxActiveClaims: 3 } })).statusCode).toBe(200)
    const issues: string[] = []
    for (let i = 0; i < 10; i++) issues.push((await m.issue(p.id, { title: `iş ${i}`, status: 'todo' })).id)
    const rs = await Promise.all(issues.map((id) => claim('dev-a', id)))
    expect(rs.filter((x) => x === 'ok')).toHaveLength(3)
    expect(m.count('issue_claim', 'released_at IS NULL')).toBe(3)
  })

  it('aynı işi isteyen 10 ajan: 1 kayıt, 9 ret', async () => {
    const p = await m.project('SR')
    const issue = (await m.issue(p.id, { title: 'tek', status: 'todo' })).id
    const agents = Array.from({ length: 10 }, (_, i) => `dev-${i}`)
    for (const id of agents) await m.agent(id, [...ALL_SCOPES])
    const rs = await Promise.all(agents.map((id) => claim(id, issue)))
    expect(rs.filter((x) => x === 'ok')).toHaveLength(1)
    expect(rs.filter((x) => x === 'rule_violation')).toHaveLength(9)
    expect(m.count('issue_claim', 'released_at IS NULL')).toBe(1)
  })

  it('yazma sırası doluyken 5. red: yanıt aynı 403 kalır, sonraki red yine duraklatır', async () => {
    const { token } = await m.agent('dev-a', [...ALL_SCOPES])
    const forbidden = () => m.env.req('GET', '/agents', { headers: { authorization: `Bearer ${token}` } })
    for (let i = 0; i < 4; i++) expect((await forbidden()).statusCode).toBe(403)
    await anchorsSpooled(m.env.db)
    const paused = () => m.count('agent_token', 'paused_at IS NOT NULL')
    const lock = holdLock(m.env.path)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let done = false
    let status = 0
    try {
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const p = forbidden().then((r) => {
        status = r.statusCode
        done = true
      })
      for (let i = 0; i < 100 && !done; i++) {
        await new Promise((r) => setImmediate(r))
        await vi.advanceTimersByTimeAsync(5_000)
      }
      await p
    } finally {
      vi.useRealTimers()
      lock.release()
    }
    expect(status).toBe(403)
    expect(paused()).toBe(0)
    expect((await forbidden()).statusCode).toBe(403)
    expect(paused()).toBe(1)
  })
})

describe('sıra süresi: gerçek yazmalar', () => {
  it('last_used_at yazılamazsa istek sürer; anahtar açılamazsa 503 ve anahtar satırı yok', async () => {
    await e.seedAdmin()
    const { session } = await e.passwordLogin()
    await e.req('POST', '/agents', { session, body: { id: 'yaris', displayName: 'yaris' } })
    const grant = { scopes: ['read'], projects: ['*'], ttlDays: 14 }
    const { token } = (await e.req('POST', '/agents/yaris/tokens', { session, body: grant })).json() as { token: string }
    await anchorsSpooled(e.db)
    const lock = holdLock(e.path)
    const [me, keyed] = await Promise.all([
      e.req('GET', '/me', { headers: { authorization: `Bearer ${token}` } }),
      e.req('POST', '/agents/yaris/tokens', { session, headers: { 'idempotency-key': 'token-yaris-0002' }, body: grant }),
    ])
    lock.release()
    expect(me.statusCode).toBe(200)
    expect([keyed.statusCode, (keyed.json() as { code: string }).code]).toEqual([503, 'write_busy'])
    expect([count('idempotency_key'), count('agent_token'), count('agent_token WHERE last_used_at IS NOT NULL')]).toEqual([0, 1, 0])
  }, 20_000)
})

describe('iptal yazmaları uzun sırada tamamlanır', () => {
  /** Yazma kilidi 5 sn'lik sınıf süresinden uzun tutulur. */
  async function pastShortWait<T>(send: () => Promise<T>): Promise<T> {
    await anchorsSpooled(e.db)
    // Kurulumdan kalan arka plan yazması sırada sayılmasın.
    await new Promise((r) => setTimeout(r, 50))
    await until(() => queued(e.adb) === 0)
    const lock = holdLock(e.path)
    let held = true
    const release = () => {
      if (held) lock.release()
      held = false
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let done = false
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const p = send().finally(() => { done = true })
      const end = Date.now() + 4_000
      while (queued(e.adb) === 0 && Date.now() < end) await new Promise((r) => setImmediate(r))
      expect(queued(e.adb)).toBe(1)
      await vi.advanceTimersByTimeAsync(6_000)
      release()
      for (let i = 0; i < 1_000 && !done; i++) {
        await new Promise((r) => setImmediate(r))
        await vi.advanceTimersByTimeAsync(50)
      }
      return await p
    } finally {
      vi.useRealTimers()
      release()
    }
  }

  it('çıkış 5 sn\'den uzun sırada da oturumu kapatır', async () => {
    await e.seedAdmin()
    const { session } = await e.passwordLogin()
    const r = await pastShortWait(() => e.req('POST', '/auth/logout', { session, body: {} }))
    expect(r.statusCode, r.body).toBe(204)
    expect(sessions()).toBe(0)
  })

  it('istemci ayrılsa da çıkış tamamlanır', async () => {
    await e.seedAdmin()
    const { session } = await e.passwordLogin()
    await e.app.listen({ port: 0, host: '127.0.0.1' })
    await anchorsSpooled(e.db)
    const lock = holdLock(e.path)
    const gone = new AbortController()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const sent = fetch(`http://127.0.0.1:${(e.app.server.address() as AddressInfo).port}/api/v1/auth/logout`, { method: 'POST', signal: gone.signal, headers: { cookie: `${e.config.sessionCookie.name}=${session.cookie}`, 'x-csrf-token': session.csrf, origin: e.config.origin } }).catch(() => 'ayrıldı')
    await until(() => queued(e.adb) === 1, 4_000).finally(async () => {
      gone.abort()
      await sent
      await new Promise((r) => setTimeout(r, 100))
      lock.release()
    })
    await until(() => sessions() === 0, 4_000)
  })

  it('tüm oturumları kapatma, istek ayrılmış olsa da tamamlanır', async () => {
    await e.seedAdmin()
    await e.passwordLogin()
    const gone = new AbortController()
    gone.abort()
    await runInContext({ kind: 'recheck', caller: 'ceo', run: async () => undefined }, () => e.services.sessions.revokeAll(), { signal: gone.signal })
    expect(sessions()).toBe(0)
  })

  it('assertion\'sız passkey silme 5 sn\'den uzun sırada da tamamlanır', async () => {
    await e.seedAdmin()
    const { session } = await e.enroll()
    const { id } = e.db.prepare('SELECT id FROM webauthn_credential').get() as { id: string }
    const r = await pastShortWait(() => e.req('DELETE', `/credentials/${id}`, { session, body: {} }))
    expect(r.statusCode, r.body).toBe(204)
    expect(count('webauthn_credential WHERE revoked_at IS NULL')).toBe(0)
  })
})
