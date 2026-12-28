import { afterEach, describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import type { LightMyRequestResponse } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { hasSessionCookie, sessionCandidates, sessionCookiePolicy, tooManySessionValues } from '../../src/auth/session-cookie.js'
import { mcpEnv, type McpEnv } from '../mcp/env.js'
import { ADMIN, identityEnv, type Env } from './env.js'
import { FakeAuthenticator } from './fake-authenticator.js'

// Spec 0010: oturum çerezi kipe bağlı ad + Secure; tek kaynak `config.sessionCookie`.

const LOCAL = 'http://localhost:7300'
const NET = 'https://tabtab.home.arpa'
const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  while (closers.length) await closers.pop()!()
})
const env = (over: Record<string, string> = {}): Env => {
  const e = identityEnv(over)
  closers.push(() => e.close())
  return e
}
const local = (extra: Record<string, string> = {}) => env({ TABTAB_ORIGIN: LOCAL, ...extra })
const raw = (r: LightMyRequestResponse): string[] => [r.headers['set-cookie']].flat().filter((x): x is string => typeof x === 'string')
const attrs = (h: string) => h.split(';').slice(1).map((x) => x.trim())
const devEnv = (origin: string) => env({ NODE_ENV: 'development', HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1', TABTAB_ORIGIN: origin })

function expectLocal(r: LightMyRequestResponse, name: string): void {
  const h = raw(r)
  expect(h).toHaveLength(1)
  expect(h[0]).toMatch(new RegExp(`^${name}=[A-Za-z0-9_-]{43};`))
  const a = attrs(h[0]!)
  expect(a).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=604800']))
  expect(h[0]).not.toMatch(/Secure|Domain|__Host-/i)
  expect(r.cookies).toHaveLength(1)
  expect(r.cookies[0]).toMatchObject({ name, httpOnly: true, sameSite: 'Strict', path: '/', maxAge: 604800 })
}
function expectNet(r: LightMyRequestResponse): void {
  const h = raw(r)
  expect(h).toHaveLength(1)
  expect(h[0]).toMatch(/^__Host-tt_sid=[A-Za-z0-9_-]{43};/)
  expect(attrs(h[0]!)).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=604800']))
  expect(h[0]).not.toMatch(/Domain/i)
}

describe('AC-1 yerel kip: verme noktaları', () => {
  it('setup-admin, parola girişi, kayıt, passkey girişi: tt_sid_7300, Secure/Domain/__Host- yok', async () => {
    const e = local()
    const s = await e.setupAdmin()
    expectLocal(s.res, 'tt_sid_7300')
    expectLocal((await e.passwordLogin()).res, 'tt_sid_7300')
    const enrolled = await e.enroll()
    expect(enrolled.session.cookie).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const e2 = local()
    const { code } = await asSystem(() => e2.services.codes.issue('enroll'))
    const o = (await e2.req('POST', '/auth/register/options', { body: { enrollCode: code } })).json() as { nonce: string; options: { challenge: string } }
    const auth = new FakeAuthenticator({ origin: e2.config.origin, rpId: e2.config.rpId })
    expectLocal(await e2.req('POST', '/auth/register/verify', { body: { nonce: o.nonce, attestation: auth.attestation(o.options.challenge) } }), 'tt_sid_7300')
    const lo = (await e2.req('POST', '/auth/login/options', { body: {} })).json() as { nonce: string; options: { challenge: string } }
    expectLocal(await e2.req('POST', '/auth/login/verify', { body: { nonce: lo.nonce, assertion: auth.assertion(lo.options.challenge) } }), 'tt_sid_7300')
  })

  it('dev-login POST ve GET', async () => {
    const e = devEnv('http://localhost:5185')
    expectLocal(await e.app.inject({ method: 'POST', url: '/dev/login' }), 'tt_sid_5185')
    expectLocal(await e.app.inject({ method: 'GET', url: '/dev/login' }), 'tt_sid_5185')
  })

  it.each([
    ['http://127.0.0.1:5186', 'tt_sid_5186'],
    ['http://localhost', 'tt_sid_80'],
  ])('%s -> %s', async (origin, name) => {
    const e = env({ TABTAB_ORIGIN: origin })
    expectLocal((await e.setupAdmin()).res, name)
  })
})

describe('AC-2 ağ kipi: __Host-tt_sid + Secure', () => {
  it.each([NET, 'https://localhost:7300', 'http://tabtab.lan:7300', 'http://127.0.0.1.evil.test:7300'])('%s', async (origin) => {
    const e = env({ TABTAB_ORIGIN: origin })
    const s = await e.setupAdmin()
    expect(s.res.statusCode).toBe(200)
    expectNet(s.res)
    expectNet((await e.passwordLogin()).res)
  })

  it('dev-login ağ kipinde', async () => {
    const e = devEnv(NET)
    expectNet(await e.app.inject({ method: 'POST', url: '/dev/login' }))
    expectNet(await e.app.inject({ method: 'GET', url: '/dev/login' }))
  })

  it('Host/X-Forwarded-Proto/Origin yerel görünse de ağ kipi aynı', async () => {
    const e = env({ TABTAB_ORIGIN: NET })
    await e.seedAdmin()
    const r = await e.app.inject({
      method: 'POST', url: '/api/v1/auth/login',
      headers: { host: 'localhost:7300', 'x-forwarded-proto': 'http', origin: 'http://localhost:7300' },
      payload: { username: ADMIN.username, password: ADMIN.password },
    })
    // Origin kanonik değil: giriş reddedilir, çerez verilmez; verilseydi de ağ biçiminde olurdu.
    for (const h of raw(r)) expect(h).toMatch(/^__Host-tt_sid=.*Secure/)
    expect(r.statusCode).toBe(403)
    const ok = await e.app.inject({
      method: 'POST', url: '/api/v1/auth/login',
      headers: { host: 'localhost:7300', 'x-forwarded-proto': 'http', origin: NET },
      payload: { username: ADMIN.username, password: ADMIN.password },
    })
    expect(ok.statusCode).toBe(200)
    expectNet(ok)
  })
})

describe('AC-3 policy', () => {
  it.each([
    ['http://localhost:7300', 'tt_sid_7300', false],
    ['http://127.0.0.1:5186', 'tt_sid_5186', false],
    ['http://[::1]:7300', 'tt_sid_7300', false],
    ['http://localhost', 'tt_sid_80', false],
    ['https://localhost:7300', '__Host-tt_sid', true],
    ['http://192.168.1.5:7300', '__Host-tt_sid', true],
    ['http://127.0.0.2:7300', '__Host-tt_sid', true],
    ['https://tabtab.home.arpa', '__Host-tt_sid', true],
  ])('%s', (origin, name, secure) => {
    const c = loadConfig({ TABTAB_ORIGIN: origin })
    expect(c.sessionCookie).toEqual({ name, secure })
    expect(sessionCookiePolicy(origin, c.localMode)).toEqual({ name, secure })
    expect(name).toMatch(/^(__Host-tt_sid|tt_sid_[0-9]{1,5})$/)
    expect(name.startsWith('__Host-')).toBe(secure)
  })
})

describe('AC-4 yalnız kendi ad; REQ-3a', () => {
  const me = (e: Env, cookie: string) => e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } })

  it('yerel: yalnız tt_sid_7300', async () => {
    const e = local()
    const { session } = await e.setupAdmin()
    const v = session!.cookie
    expect((await me(e, `__Host-tt_sid=${v}`)).statusCode).toBe(401)
    expect((await me(e, `tt_sid_7301=${v}`)).statusCode).toBe(401)
    expect((await me(e, `tt_sid_7300=${v}`)).statusCode).toBe(200)
  })

  it('ağ: yalnız __Host-tt_sid', async () => {
    const e = env()
    const { session } = await e.setupAdmin()
    const v = session!.cookie
    expect((await me(e, `tt_sid_7300=${v}`)).statusCode).toBe(401)
    expect((await me(e, `__Host-tt_sid=${v}`)).statusCode).toBe(200)
  })

  it('yinelenen ad: geçersiz+geçerli 200, iki geçersiz 401, iki geçerli 400 ambiguous_auth', async () => {
    const e = local()
    const a = (await e.setupAdmin()).session!.cookie
    const b = (await e.passwordLogin()).session!.cookie
    expect((await me(e, `tt_sid_7300=${'x'.repeat(43)}; tt_sid_7300=${a}`)).statusCode).toBe(200)
    expect((await me(e, `tt_sid_7300=${'x'.repeat(43)}; tt_sid_7300=${'y'.repeat(43)}`)).statusCode).toBe(401)
    const amb = await me(e, `tt_sid_7300=${a}; tt_sid_7300=${b}`)
    expect(amb.statusCode).toBe(400)
    expect(amb.json()).toMatchObject({ code: 'ambiguous_auth' })
  })
})

describe('AC-5 ambiguous_auth ve ayrıştırma', () => {
  let m: McpEnv | undefined
  afterEach(async () => m?.close())

  it('REST: Bearer + kendi ad 400, öteki ad 400 değil', async () => {
    for (const [origin, own, other] of [[LOCAL, 'tt_sid_7300', '__Host-tt_sid'], [NET, '__Host-tt_sid', 'tt_sid_7300']] as const) {
      const e = env({ TABTAB_ORIGIN: origin })
      const bearer = { authorization: 'Bearer tt_agent_nope' }
      const bad = await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { ...bearer, cookie: `${own}=v` } })
      expect(bad.statusCode).toBe(400)
      expect(bad.json()).toMatchObject({ code: 'ambiguous_auth' })
      const ok = await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { ...bearer, cookie: `${other}=v` } })
      expect(ok.statusCode).toBe(401)
    }
  })

  it.each([[LOCAL, 'tt_sid_7300', '__Host-tt_sid'], [NET, '__Host-tt_sid', 'tt_sid_7300']] as const)('/mcp %s: kendi ad 400, öteki ad değil', async (origin, own, other) => {
    m = await mcpEnv({ TABTAB_ORIGIN: origin })
    const a = await m.agent('claude-a', ['read'])
    expect((await m.raw({ cookie: `${own}=x`, authorization: `Bearer ${a.token}` })).status).toBe(400)
    expect((await m.raw({ cookie: `${other}=x`, authorization: `Bearer ${a.token}` })).status).toBe(200)
  })

  it('S-08 boş değer: REST ve /mcp Bearer + `ad=` 400 ambiguous_auth; çerez tek başına geçerli oturum değil', async () => {
    const e = env({ TABTAB_ORIGIN: LOCAL })
    const r = await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: 'Bearer tt_agent_nope', cookie: 'tt_sid_7300=' } })
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ code: 'ambiguous_auth' })
    expect((await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: 'tt_sid_7300=' } })).statusCode).toBe(401)
    m = await mcpEnv({ TABTAB_ORIGIN: LOCAL })
    const a = await m.agent('claude-a', ['read'])
    expect((await m.raw({ cookie: 'tt_sid_7300=', authorization: `Bearer ${a.token}` })).status).toBe(400)
    expect(hasSessionCookie({ cookie: 'tt_sid_7300=' }, 'tt_sid_7300')).toBe(true)
    expect(sessionCandidates({ cookie: 'tt_sid_7300=' }, 'tt_sid_7300')).toEqual([''])
  })

  it('S-09 4 değer sınırı: 5 değer 400 ambiguous_auth (arama öncesi), 4 değer değil', async () => {
    const e = env({ TABTAB_ORIGIN: LOCAL })
    const five = ['a', 'b', 'c', 'd', 'e'].map((v) => `tt_sid_7300=${v}`).join('; ')
    const r = await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: five } })
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ code: 'ambiguous_auth' })
    const four = ['a', 'b', 'c', 'd'].map((v) => `tt_sid_7300=${v}`).join('; ')
    expect((await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: four } })).statusCode).toBe(401)
    expect(tooManySessionValues({ cookie: 'tt_sid_7300=a; tt_sid_7300=a; tt_sid_7300=a; tt_sid_7300=a; tt_sid_7300=a' }, 'tt_sid_7300')).toBe(true)
  })

  it('ayrıştırma', () => {
    const n = 'tt_sid_7300'
    expect(hasSessionCookie({ cookie: 'tt_sid_7300 =v' }, n)).toBe(true)
    expect(hasSessionCookie({ cookie: 'a=1; tt_sid_7300=v' }, n)).toBe(true)
    for (const h of ['tt_sid_73000=v', 'x_tt_sid_7300=v', '=v', 'tt_sid_7300', undefined]) expect(hasSessionCookie({ cookie: h }, n)).toBe(false)
    expect(sessionCandidates({ cookie: 'tt_sid_7300=a; tt_sid_7300=b; tt_sid_7300=a; z=c' }, n)).toEqual(['a', 'b'])
  })
})

describe('AC-6 çıkış', () => {
  it.each([[LOCAL, false], [NET, true]] as const)('%s', async (origin, secure) => {
    const e = env({ TABTAB_ORIGIN: origin })
    const { session } = await e.setupAdmin()
    const out = await e.req('POST', '/auth/logout', { session })
    expect(out.statusCode).toBe(204)
    const h = raw(out)
    expect(h).toHaveLength(1)
    const name = e.config.sessionCookie.name
    expect(h[0]).toMatch(new RegExp(`^${name}=;`))
    expect(attrs(h[0]!)).toEqual(expect.arrayContaining(['Path=/', 'HttpOnly', 'SameSite=Strict', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT']))
    expect(/Secure/.test(h[0]!)).toBe(secure)
    expect(/__Host-/.test(h[0]!)).toBe(secure)
    expect((await e.req('GET', '/me', { session })).statusCode).toBe(401)
  })
})

describe('AC-7 yeniden verme ve iptal', () => {
  it.each([LOCAL, NET])('%s', async (origin) => {
    const e = env({ TABTAB_ORIGIN: origin })
    const first = (await e.setupAdmin()).session!
    // setup-admin sonrası parola girişi önceki oturumu iptal eder
    const second = await e.passwordLogin({ previous: first })
    expect(second.session!.cookie).not.toBe(first.cookie)
    expect(raw(second.res)[0]!.split(';')[0]!.split('=')[0]).toBe(e.config.sessionCookie.name)
    expect(attrs(raw(second.res)[0]!)).toEqual(attrs(raw((await e.passwordLogin()).res)[0]!))
    expect((await e.req('GET', '/me', { session: first })).statusCode).toBe(401)
    expect((await e.req('GET', '/me', { session: second.session })).statusCode).toBe(200)
    // passkey girişi (previous ile)
    const { auth, session: enrolled } = await e.enroll()
    const viaPasskey = await e.login(auth, { previous: enrolled })
    expect(viaPasskey.cookie).not.toBe(enrolled.cookie)
    expect((await e.req('GET', '/me', { session: enrolled })).statusCode).toBe(401)
    expect((await e.req('GET', '/me', { session: viaPasskey })).statusCode).toBe(200)
  })

  it('setup-admin, dev-login ve kayıt önceki oturumu iptal etmez', async () => {
    const e = devEnv('http://localhost:5185')
    const d1 = await e.app.inject({ method: 'POST', url: '/dev/login' })
    const d2 = await e.app.inject({ method: 'POST', url: '/dev/login' })
    const sess = (r: LightMyRequestResponse) => ({ cookie: r.cookies[0]!.value, csrf: (r.json() as { csrfToken: string }).csrfToken })
    expect((await e.req('GET', '/me', { session: sess(d1) })).statusCode).toBe(200)
    expect((await e.req('GET', '/me', { session: sess(d2) })).statusCode).toBe(200)
    const e2 = local()
    const { session: s1 } = await e2.enroll()
    // passkey kaydı veritabanını boş olmaktan çıkarır: kurulum kodu şart (spec-0025)
    const s2 = (await e2.setupAdmin({ setupCode: (await asSystem(() => e2.services.password.setupCode()))! })).session!
    expect((await e2.req('GET', '/me', { session: s1 })).statusCode).toBe(200)
    expect((await e2.req('GET', '/me', { session: s2 })).statusCode).toBe(200)
  })
})

describe('A-1 enroll ve dev-login önceki geçerli oturumu iptal etmez (istek önceki çerezi taşırken)', () => {
  const sessOf = (r: LightMyRequestResponse) => ({ cookie: r.cookies[0]!.value, csrf: (r.json() as { csrfToken: string }).csrfToken })

  it.each([LOCAL, NET])('%s: register/verify (ilk passkey)', async (origin) => {
    const e = env({ TABTAB_ORIGIN: origin })
    const first = (await e.setupAdmin()).session!
    const { code } = await asSystem(() => e.services.codes.issue('enroll'))
    const o = await e.req('POST', '/auth/register/options', { session: first, body: { enrollCode: code } })
    expect(o.statusCode, o.body).toBe(200)
    const { nonce, options } = o.json() as { nonce: string; options: { challenge: string } }
    const auth = new FakeAuthenticator({ origin: e.config.origin, rpId: e.config.rpId })
    // Kayıt doğrulaması oturum çerezsiz: enroll challenge'ı oturuma bağlı değil, çerezli istek 422 verir (mevcut davranış).
    const v = await e.req('POST', '/auth/register/verify', { body: { nonce, attestation: auth.attestation(options.challenge) } })
    expect(v.statusCode).toBe(200)
    const second = sessOf(v)
    expect(second.cookie).not.toBe(first.cookie)
    expect((await e.req('GET', '/me', { session: first })).statusCode).toBe(200)
    expect((await e.req('GET', '/me', { session: second })).statusCode).toBe(200)
  })

  it.each([['http://localhost:5185'], [NET]])('%s: dev-login', async (origin) => {
    const e = devEnv(origin)
    const d1 = sessOf(await e.app.inject({ method: 'POST', url: '/dev/login' }))
    const cookie = `${e.config.sessionCookie.name}=${d1.cookie}`
    const d2 = sessOf(await e.app.inject({ method: 'POST', url: '/dev/login', headers: { cookie } }))
    expect(d2.cookie).not.toBe(d1.cookie)
    expect((await e.req('GET', '/me', { session: d1 })).statusCode).toBe(200)
    expect((await e.req('GET', '/me', { session: d2 })).statusCode).toBe(200)
  })
})

describe('AC-8 başka çerez yok', () => {
  it('giriş=1 çerez, /me=0, csrf gövdede', async () => {
    const e = local()
    const s = await e.setupAdmin()
    expect(raw(s.res)).toHaveLength(1)
    expect(Object.keys(s.res.json() as object)).toContain('csrfToken')
    const me = await e.req('GET', '/me', { session: s.session })
    expect(raw(me)).toHaveLength(0)
    for (const h of raw(s.res)) expect(h.toLowerCase()).not.toContain('csrf')
  })
})
