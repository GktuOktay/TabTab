import { afterEach, describe, expect, it } from 'vitest'
import { ConfigError, isLoopbackHost, loadConfig } from '../../src/config.js'
import { identityEnv } from './env.js'

// TABTAB_DEV_LOGIN: yalnız development + loopback; üretimde ve testte yol yoktur, loopback dışı adreste süreç başlamaz.

const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  while (closers.length) await closers.pop()!()
})
const env = (over: Record<string, string> = {}) => {
  const e = identityEnv(over)
  closers.push(() => e.app.close())
  return e
}

describe('config: dev-login kilidi', () => {
  it('varsayılan kapalı', () => {
    expect(loadConfig({}).devLogin).toBe(false)
    expect(loadConfig({ NODE_ENV: 'development' }).devLogin).toBe(false)
  })

  it('development + loopback ile açılır', () => {
    expect(loadConfig({ NODE_ENV: 'development', HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1' }).devLogin).toBe(true)
    expect(loadConfig({ NODE_ENV: 'development', HOST: '::1', TABTAB_DEV_LOGIN: '1' }).devLogin).toBe(true)
  })

  it.each(['production', 'test'])('NODE_ENV=%s iken reddedilir', (nodeEnv) => {
    expect(() => loadConfig({ NODE_ENV: nodeEnv, HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1' })).toThrow(ConfigError)
  })

  it('NODE_ENV verilmediğinde (varsayılan production) reddedilir', () => {
    expect(() => loadConfig({ HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1' })).toThrow(/NODE_ENV=development/)
  })

  it.each(['0.0.0.0', '::', '192.168.1.5', '10.0.0.2'])('HOST=%s (loopback değil) reddedilir', (host) => {
    expect(() => loadConfig({ NODE_ENV: 'development', HOST: host, TABTAB_DEV_LOGIN: '1' })).toThrow(/loopback/)
  })

  it('HOST verilmediğinde (0.0.0.0) reddedilir', () => {
    expect(() => loadConfig({ NODE_ENV: 'development', TABTAB_DEV_LOGIN: '1' })).toThrow(/loopback/)
  })

  it('isLoopbackHost', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('localhost')).toBe(true)
    expect(isLoopbackHost('0.0.0.0')).toBe(false)
    expect(isLoopbackHost('128.0.0.1')).toBe(false)
  })
})

describe('/dev/login', () => {
  it('test yapılandırmasında yok (404)', async () => {
    const e = env()
    expect((await e.app.inject({ method: 'POST', url: '/dev/login' })).statusCode).toBe(404)
    expect((await e.app.inject({ method: 'GET', url: '/dev/login' })).statusCode).toBe(404)
  })

  it('bayrak açık değilse development ortamında da yok', async () => {
    const e = env({ NODE_ENV: 'development', HOST: '127.0.0.1' })
    expect((await e.app.inject({ method: 'POST', url: '/dev/login' })).statusCode).toBe(404)
  })

  it('development + loopback: oturum çerezi ve csrf verir; oturumla /me çalışır', async () => {
    const e = env({ NODE_ENV: 'development', HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1', TABTAB_ORIGIN: 'http://localhost:5185' })
    const r = await e.app.inject({ method: 'POST', url: '/dev/login' })
    expect(r.statusCode).toBe(200)
    const cookie = r.cookies.find((c) => c.name === e.config.sessionCookie.name)
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect((r.json() as { csrfToken: string }).csrfToken).toBeTruthy()
    const me = await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: `${e.config.sessionCookie.name}=${cookie!.value}` } })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toMatchObject({ kind: 'ceo' })
  })

  it('loopback olmayan istemci adresinden 404', async () => {
    const e = env({ NODE_ENV: 'development', HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1' })
    const r = await e.app.inject({ method: 'POST', url: '/dev/login', remoteAddress: '203.0.113.9' })
    expect(r.statusCode).toBe(404)
    expect(r.cookies.find((c) => c.name === e.config.sessionCookie.name)).toBeUndefined()
  })

  it('GET çerez verip ana sayfaya yönlendirir', async () => {
    const e = env({ NODE_ENV: 'development', HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1' })
    const r = await e.app.inject({ method: 'GET', url: '/dev/login' })
    expect(r.statusCode).toBe(302)
    expect(r.headers.location).toBe('/')
    expect(r.cookies.find((c) => c.name === e.config.sessionCookie.name)).toBeDefined()
  })

  it('development: giriş çekirdek kurulumu (süper admin) kapatır (sihirbaz yönlendirmez)', async () => {
    const e = env({ NODE_ENV: 'development', HOST: '127.0.0.1', TABTAB_DEV_LOGIN: '1' })
    const before = (await e.app.inject({ method: 'GET', url: '/api/v1/setup' })).json() as { complete: boolean }
    expect(before.complete).toBe(false)
    const login = await e.app.inject({ method: 'POST', url: '/dev/login' })
    expect(login.statusCode).toBe(200)
    const cookie = login.cookies.find((c) => c.name === e.config.sessionCookie.name)!.value
    const after = (await e.app.inject({ method: 'GET', url: '/api/v1/setup', headers: { cookie: `${e.config.sessionCookie.name}=${cookie}` } })).json() as { complete: boolean; steps: Array<{ id: string; status: string }> }
    expect(after.complete).toBe(true)
    expect(after.steps.filter((s) => ['admin', 'ortam', 'yedek', 'proje'].includes(s.id)).map((s) => s.status)).toEqual(['done', 'pending', 'pending', 'pending']) // gerisi isteğe bağlı sihirbazlar
    // yer tutucu admin: parola girişi çalışmaz (özet geçersiz), ama imza geçerlilik kaydı var
    const bad = await e.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: 'https://tabtab.home.arpa' }, payload: { username: 'dev-login', password: 'scrypt$disabled' } })
    expect(bad.statusCode).toBe(401)
  })
})
