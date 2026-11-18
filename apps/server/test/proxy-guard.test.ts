import { afterEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { assertProxyTrust, evaluateProxyTrust, proxyTrustReadyCheck, ProxyTrustError } from '../src/http/proxy-guard.js'
import { fakeClock, memoryLogger, testConfig } from './helpers.js'

const PRIVATE = { eth0: [{ address: '172.30.0.3', internal: false, family: 'IPv4' }] } as never
const PUBLIC = { eth0: [{ address: '8.8.8.8', internal: false, family: 'IPv4' }] } as never
const prod = (over: Record<string, string> = {}) => loadConfig({ NODE_ENV: 'production', ...over })

describe('evaluateProxyTrust', () => {
  it('Caddy adresi + özel arayüz: ok', () => {
    expect(evaluateProxyTrust(prod(), { interfaces: PRIVATE })).toBe('ok')
    expect(evaluateProxyTrust(prod({ TABTAB_TRUSTED_PROXY: '172.30.0.2' }), { interfaces: PRIVATE })).toBe('ok')
  })
  it.each(['172.30.0.0/24', '172.30.0.2,172.30.0.3', '0.0.0.0', '0.0.0.0/32'])('tek tam IP değil: %s', (v) => {
    // geniş/liste değerleri config'te (0.0.0.0 hariç) geçebilir; denetim ayrıca reddeder
    const cfg = { trustedProxy: v.split(','), host: '0.0.0.0' }
    expect(evaluateProxyTrust(cfg, { interfaces: PRIVATE })).toBe('proxy_not_exact_ip')
  })
  it('true benzeri değer tam IP değil', () => {
    expect(evaluateProxyTrust({ trustedProxy: ['true'], host: '0.0.0.0' }, { interfaces: PRIVATE })).toBe('proxy_not_exact_ip')
  })
  it('Caddy adresiyle eşleşmeyen tek IP', () => {
    expect(evaluateProxyTrust(prod({ TABTAB_TRUSTED_PROXY: '172.30.0.9/32' }), { interfaces: PRIVATE })).toBe('proxy_mismatch')
  })
  it('joker adres + herkese açık arayüz, ya da açık genel adres', () => {
    expect(evaluateProxyTrust(prod(), { interfaces: PUBLIC })).toBe('public_listen')
    expect(evaluateProxyTrust(prod({ HOST: '203.0.113.5' }), { interfaces: PRIVATE })).toBe('public_listen')
    expect(evaluateProxyTrust(prod({ HOST: '127.0.0.1' }), { interfaces: PUBLIC })).toBe('ok')
  })
})

describe('assertProxyTrust', () => {
  it('üretimde hata fırlatır (yalnız kod)', () => {
    const { logger } = memoryLogger()
    expect(() => assertProxyTrust(prod({ TABTAB_TRUSTED_PROXY: '172.30.0.9' }), logger, { interfaces: PRIVATE })).toThrow(ProxyTrustError)
    expect(() => assertProxyTrust(prod(), logger, { interfaces: PUBLIC })).toThrow(/public_listen/)
  })
  it('geliştirmede uyarır, atmaz', () => {
    const { logger, lines } = memoryLogger('warn')
    const cfg = loadConfig({ NODE_ENV: 'development', TABTAB_TRUSTED_PROXY: '172.30.0.9' })
    expect(assertProxyTrust(cfg, logger, { interfaces: PRIVATE })).toBe('proxy_mismatch')
    expect(lines).toHaveLength(1)
  })
  it('ok ise sessiz', () => {
    const { logger, lines } = memoryLogger('warn')
    expect(assertProxyTrust(prod(), logger, { interfaces: PRIVATE })).toBe('ok')
    expect(lines).toHaveLength(0)
  })
})

describe('/readyz proxy_trust', () => {
  let app: FastifyInstance | undefined
  afterEach(async () => {
    await app?.close()
    app = undefined
  })
  it('üretimde uyumsuzluk 503, yalnız kod; yapılandırma değeri sızmaz', async () => {
    const config = prod({ TABTAB_TRUSTED_PROXY: '172.30.0.9/32' })
    app = buildApp({ config, logger: memoryLogger().logger, clock: fakeClock(), readyChecks: [proxyTrustReadyCheck(config, { interfaces: PRIVATE })] })
    const r = await app.inject('/readyz')
    expect(r.statusCode).toBe(503)
    expect(r.body).toContain('proxy_mismatch')
    expect(r.body).not.toContain('172.30.0.9')
  })
  it('ok durumunda 200', async () => {
    const config = prod()
    app = buildApp({ config, logger: memoryLogger().logger, clock: fakeClock(), readyChecks: [proxyTrustReadyCheck(config, { interfaces: PRIVATE })] })
    const r = await app.inject('/readyz')
    expect(r.statusCode).toBe(200)
    expect(r.json().checks.proxy_trust).toEqual({ ok: true })
  })
  it('geliştirmede uyumsuzluk ok kalır, kod görünür', async () => {
    const config = loadConfig({ NODE_ENV: 'development', TABTAB_TRUSTED_PROXY: '172.30.0.9' })
    const r = await proxyTrustReadyCheck(config, { interfaces: PRIVATE }).run()
    expect(r).toEqual({ ok: true, detail: 'proxy_mismatch' })
  })
})

describe('X-Forwarded-For koruması (üretim)', () => {
  let app: FastifyInstance | undefined
  afterEach(async () => {
    await app?.close()
    app = undefined
  })
  it('güvenilmeyen kaynaktan XFF 400, günlük dakikada bir', async () => {
    const mem = memoryLogger('warn')
    const clock = fakeClock()
    app = buildApp({ config: prod(), logger: mem.logger, clock })
    const bad = { url: '/healthz', remoteAddress: '172.30.0.9', headers: { 'x-forwarded-for': '127.0.0.1' } }
    expect((await app.inject(bad)).statusCode).toBe(400)
    expect((await app.inject(bad)).statusCode).toBe(400)
    expect(mem.lines.filter((l) => l.audit === 'forwarded_for_untrusted')).toHaveLength(1)
    clock.set('2026-11-18T10:01:01.000Z')
    expect((await app.inject(bad)).statusCode).toBe(400)
    expect(mem.lines.filter((l) => l.audit === 'forwarded_for_untrusted')).toHaveLength(2)
  })
  it('Caddy adresinden XFF ve başlıksız istek geçer', async () => {
    app = buildApp({ config: prod(), logger: memoryLogger().logger, clock: fakeClock() })
    expect((await app.inject({ url: '/healthz', remoteAddress: '172.30.0.2', headers: { 'x-forwarded-for': '192.168.1.5' } })).statusCode).toBe(200)
    expect((await app.inject({ url: '/healthz', remoteAddress: '127.0.0.1' })).statusCode).toBe(200)
  })
  it('test ortamında etkin değil', async () => {
    app = buildApp({ config: testConfig(), logger: memoryLogger().logger, clock: fakeClock() })
    expect((await app.inject({ url: '/healthz', remoteAddress: '172.30.0.9', headers: { 'x-forwarded-for': '1.2.3.4' } })).statusCode).toBe(200)
  })
})
