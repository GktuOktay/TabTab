import { createConnection } from 'node:net'
import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthStatus } from '@tabtab/api-contract'
import { ADMIN, identityEnv, type Env } from './env.js'
import { FakeAuthenticator } from './fake-authenticator.js'

// 0009 AC-1..AC-7, AC-9, AC-10: yerel kipte loopback Origin/Host kabulü (ham Host; vekil başlıkları yok sayılır).
let env: Env
afterEach(async () => env?.close())

const LOCAL = 'http://localhost:7300'
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code
const loginAt = (origin: string | null, host: string | undefined, extra: Record<string, string> = {}, password: string = ADMIN.password) =>
  env.req('POST', '/auth/login', { origin, headers: { ...(host !== undefined ? { host } : {}), ...extra }, body: { username: ADMIN.username, password } })

async function local(over: Record<string, string> = {}): Promise<void> {
  env = identityEnv({ TABTAB_ORIGIN: LOCAL, ...over })
  await env.seedAdmin()
}

describe('AC-1/2 kabul', () => {
  it('127.0.0.1 ve [::1] Origin+Host: doğru parola 200 + çerez, yanlış 401; kanonik aynı', async () => {
    await local()
    for (const [o, h] of [['http://127.0.0.1:7300', '127.0.0.1:7300'], ['http://[::1]:7300', '[::1]:7300'], [LOCAL, 'localhost:7300']] as const) {
      const ok = await loginAt(o, h)
      expect(ok.statusCode, o).toBe(200)
      expect(env.cookieOf(ok)).toBeTruthy()
      const bad = await loginAt(o, h, {}, 'yanlis-parola-xyz-99')
      expect(bad.statusCode, o).toBe(401)
    }
  })
  it('TABTAB_ORIGIN=127.0.0.1: localhost Origin kabul', async () => {
    await local({ TABTAB_ORIGIN: 'http://127.0.0.1:7300' })
    expect((await loginAt('http://localhost:7300', 'localhost:7300')).statusCode).toBe(200)
  })
})

describe('AC-3/4 red', () => {
  it.each(['http://127.0.0.1:7301', 'http://localhost', 'https://localhost:7300', 'http://192.168.1.5:7300', 'http://localhost.evil.test:7300', 'http://127.0.0.1.evil.test:7300', 'http://foo.localhost:7300', 'http://127.0.0.2:7300', 'http://localhost.:7300', 'null'])(
    'Origin %s -> 403 origin',
    async (o) => {
      await local()
      const r = await loginAt(o, '127.0.0.1:7300')
      expect([r.statusCode, code(r)]).toEqual([403, 'origin'])
    },
  )
  it('Origin yok -> 403 origin', async () => {
    await local()
    const r = await loginAt(null, '127.0.0.1:7300')
    expect([r.statusCode, code(r)]).toEqual([403, 'origin'])
  })
  it('port 80: portsuz kabul, :80 yazımı red', async () => {
    await local({ TABTAB_ORIGIN: 'http://localhost' })
    expect((await loginAt('http://127.0.0.1', '127.0.0.1')).statusCode).toBe(200)
    expect(code(await loginAt('http://127.0.0.1:80', '127.0.0.1'))).toBe('origin')
    expect(code(await loginAt('http://127.0.0.1', '127.0.0.1:80'))).toBe('origin')
  })
})

describe('AC-5 Host', () => {
  const O = 'http://127.0.0.1:7300'
  it.each(['evil.test:7300', 'localhost:7301', 'localhost.:7300'])('Host %s -> 403 origin', async (h) => {
    await local()
    expect(code(await loginAt(O, h))).toBe('origin')
  })
  it('X-Forwarded-Host / Forwarded yok sayılır: Host evil.test -> 403', async () => {
    await local()
    const r = await loginAt(O, 'evil.test:7300', { 'x-forwarded-host': 'localhost:7300', forwarded: 'host=localhost:7300' })
    expect([r.statusCode, code(r)]).toEqual([403, 'origin'])
  })
  it('kanonik Origin + herhangi Host değişmez', async () => {
    await local()
    expect((await loginAt(LOCAL, 'evil.test:7300')).statusCode).toBe(200)
  })
  it('ham soket: Host yok / tekrarlı Host / tekrarlı Origin -> kabul yok', async () => {
    await local()
    await env.app.listen({ port: 0, host: '127.0.0.1' })
    const addr = env.app.server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    const body = JSON.stringify({ username: ADMIN.username, password: ADMIN.password })
    const raw = (lines: string[]): Promise<number> =>
      new Promise((resolve, reject) => {
        const s = createConnection({ port, host: '127.0.0.1' }, () => {
          s.write([`POST /api/v1/auth/login HTTP/1.1`, ...lines, 'content-type: application/json', `content-length: ${Buffer.byteLength(body)}`, 'connection: close', '', body].join('\r\n'))
        })
        let out = ''
        s.on('data', (d) => (out += d.toString()))
        s.on('error', reject)
        s.on('close', () => resolve(Number(/^HTTP\/1\.1 (\d{3})/.exec(out)?.[1] ?? 0)))
      })
    const O2 = 'origin: http://127.0.0.1:7300'
    expect(await raw([O2])).not.toBe(200) // Host yok (HTTP/1.1: 400)
    expect(await raw([O2, 'host: 127.0.0.1:7300', 'host: 127.0.0.1:7300'])).toBe(403)
    expect(await raw([O2, 'host: 127.0.0.1:7300', 'host: evil.test:7300'])).toBe(403) // Node ikincisini atar; ham başlık sayısı denetlenir
    expect(await raw([O2, O2, 'host: 127.0.0.1:7300'])).toBe(403)
    expect(await raw([O2, 'host: 127.0.0.1:7300'])).toBe(200) // denetim: biçim geçerliyken kabul
  })
})

describe('AC-7 CSRF atlanmaz', () => {
  it('kabul edilen loopback Origin + oturum: belirteç yok 403 csrf; doğru belirteç geçer', async () => {
    await local()
    const ok = await loginAt('http://127.0.0.1:7300', '127.0.0.1:7300')
    const session = { cookie: env.cookieOf(ok), csrf: (ok.json() as { csrfToken: string }).csrfToken }
    const headers = { host: '127.0.0.1:7300' }
    const no = await env.req('PUT', '/me/customer-view', { session, csrf: false, origin: 'http://127.0.0.1:7300', headers, body: { on: true } })
    expect([no.statusCode, code(no)]).toEqual([403, 'csrf'])
    const yes = await env.req('PUT', '/me/customer-view', { session, origin: 'http://127.0.0.1:7300', headers, body: { on: true } })
    expect(yes.statusCode).toBe(200)
  })
})

describe('AC-9 WebAuthn değişmez', () => {
  it('clientData.origin loopback varyantı: Origin denetimi geçer, WebAuthn reddi 401', async () => {
    await local()
    const auth = new FakeAuthenticator({ origin: LOCAL, rpId: 'localhost' })
    const { code: enrollCode } = await asSystem(() => env.services.codes.issue('enroll'))
    const o = await env.req('POST', '/auth/register/options', { origin: LOCAL, headers: { host: 'localhost:7300' }, body: { enrollCode } })
    const reg = o.json() as { nonce: string; options: { challenge: string } }
    const v = await env.req('POST', '/auth/register/verify', { origin: LOCAL, headers: { host: 'localhost:7300' }, body: { nonce: reg.nonce, attestation: auth.attestation(reg.options.challenge) } })
    expect(v.statusCode).toBe(200)
    const lo = await env.req('POST', '/auth/login/options', { origin: 'http://127.0.0.1:7300', headers: { host: '127.0.0.1:7300' }, body: {} })
    const l = lo.json() as { nonce: string; options: { challenge: string } }
    const r = await env.req('POST', '/auth/login/verify', {
      origin: 'http://127.0.0.1:7300',
      headers: { host: '127.0.0.1:7300' },
      body: { nonce: l.nonce, assertion: auth.assertion(l.options.challenge, { origin: 'http://127.0.0.1:7300' }) },
    })
    expect(code(r)).not.toBe('origin')
    expect([r.statusCode, code(r)]).toEqual([401, 'unauthenticated']) // spec AC-9 (düzeltildi, CEO onayı 2026-12-05): beklenen 401 unauthenticated; gerçek WebAuthn reddi (identity.test.ts:236 ile aynı)
  })
})

describe('AC-10 /auth/status', () => {
  it('yerel kip: canonicalOrigin = yapılandırma, no-store, şema geçer', async () => {
    await local()
    const r = await env.req('GET', '/auth/status', { headers: { host: '127.0.0.1:7300' } })
    expect(r.statusCode).toBe(200)
    expect(r.headers['cache-control']).toBe('no-store')
    expect(AuthStatus.parse(r.json()).canonicalOrigin).toBe(LOCAL)
  })
  it('ağ kipi: anahtar yok', async () => {
    env = identityEnv()
    const r = await env.req('GET', '/auth/status')
    expect(Object.keys(r.json() as object)).not.toContain('canonicalOrigin')
    expect(AuthStatus.parse(r.json())).toBeTruthy()
  })
})
