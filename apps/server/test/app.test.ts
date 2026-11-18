import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { AppError } from '../src/http/problem.js'
import { fakeClock, memoryLogger, testConfig } from './helpers.js'

let app: FastifyInstance | undefined
afterEach(async () => {
  await app?.close()
  app = undefined
})

function make(over: Record<string, string> = {}, extra: Partial<Parameters<typeof buildApp>[0]> = {}) {
  const mem = memoryLogger()
  app = buildApp({ config: testConfig(over), logger: mem.logger, clock: fakeClock(), ...extra })
  return { app, ...mem }
}

describe('sağlık uçları', () => {
  it('/healthz 200 ok, DB yok', async () => {
    const { app } = make()
    const r = await app.inject('/healthz')
    expect(r.statusCode).toBe(200)
    expect(r.body).toBe('ok')
    expect(r.headers['cache-control']).toBe('no-store')
  })

  it('/version sürüm, commit ve sahte saat', async () => {
    const { app } = make()
    const r = await app.inject('/version')
    expect(r.json()).toMatchObject({ name: 'tabtab', version: '1.2.3', commit: 'abc1234', time: '2026-11-18T10:00:00.000Z' })
  })

  it('/readyz kontrol yokken ready', async () => {
    const { app } = make()
    const r = await app.inject('/readyz')
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ status: 'ready' })
  })

  it('/readyz başarısız kontrol 503 problem+json ve gerekçe', async () => {
    const { app } = make({}, { readyChecks: [{ name: 'db', run: async () => ({ ok: false, detail: 'locked' }) }] })
    const r = await app.inject('/readyz')
    expect(r.statusCode).toBe(503)
    expect(r.headers['content-type']).toContain('application/problem+json')
    expect(r.json()).toMatchObject({ status: 503, code: 'not_ready', checks: { db: { ok: false, detail: 'locked' } } })
  })

  it('/readyz kontrol patlarsa 503, istisna sızmaz', async () => {
    const { app } = make({}, { readyChecks: [{ name: 'x', run: async () => { throw new Error('secret path /data/x') } }] })
    const r = await app.inject('/readyz')
    expect(r.statusCode).toBe(503)
    expect(r.body).not.toContain('secret path')
  })

  it('/readyz zaman aşımı bütçesi: takılan kontrol 503', async () => {
    const { app } = make({}, { readyChecks: [{ name: 'slow', run: () => new Promise(() => undefined) }] })
    const t0 = Date.now()
    const r = await app.inject('/readyz')
    expect(r.statusCode).toBe(503)
    expect(r.json().checks.slow.detail).toBe('timeout')
    expect(Date.now() - t0).toBeLessThan(1500)
  })

  it('/readyz localData yalnız loopback isteğinde (auditTail)', async () => {
    const checks = [{ name: 'audit', run: async () => ({ ok: true, localData: { auditTail: { seq: 7 } } }) }]
    const { app } = make({}, { readyChecks: checks })
    const local = await app.inject({ url: '/readyz', remoteAddress: '127.0.0.1' })
    expect(local.json().auditTail).toEqual({ seq: 7 })
    const remote = await app.inject({ url: '/readyz', remoteAddress: '192.168.1.20' })
    expect(remote.json().auditTail).toBeUndefined()
  })
})

describe('problem+json', () => {
  it('bilinmeyen yol 404 problem+json', async () => {
    const { app } = make()
    const r = await app.inject('/nope')
    expect(r.statusCode).toBe(404)
    expect(r.headers['content-type']).toContain('application/problem+json')
    expect(r.json()).toMatchObject({ type: 'urn:tabtab:problem:not_found', status: 404, code: 'not_found' })
  })

  it('AppError kodu ve errors[] taşınır', async () => {
    const { app } = make()
    app.get('/_t', async () => {
      throw new AppError(409, 'rule_violation', 'Rule violation', 'gates pending', { errors: [{ path: 'spec', message: 'gates_pending' }] })
    })
    const r = await app.inject('/_t')
    expect(r.statusCode).toBe(409)
    expect(r.json()).toMatchObject({ code: 'rule_violation', detail: 'gates pending', errors: [{ path: 'spec', message: 'gates_pending' }] })
  })

  it('beklenmeyen hata 500, ayrıntı sızmaz, log\'a düşer', async () => {
    const { app, lines } = make()
    app.get('/_boom', async () => {
      throw new Error('SELECT * FROM secret_table')
    })
    const r = await app.inject('/_boom')
    expect(r.statusCode).toBe(500)
    expect(r.json()).toMatchObject({ code: 'internal_error' })
    expect(r.body).not.toContain('secret_table')
    expect(lines.some((l) => l.level === 'error')).toBe(true)
  })

  it('bozuk JSON 400 bad_request', async () => {
    const { app } = make()
    app.post('/_j', async () => ({ ok: true }))
    const r = await app.inject({ method: 'POST', url: '/_j', headers: { 'content-type': 'application/json' }, payload: '{bad' })
    expect(r.statusCode).toBe(400)
    expect(r.json().code).toBe('bad_request')
    expect(r.body).not.toContain('JSON')
  })

  it('yanlış Content-Type 415', async () => {
    const { app } = make()
    app.post('/_j', async () => ({ ok: true }))
    const r = await app.inject({ method: 'POST', url: '/_j', headers: { 'content-type': 'text/plain' }, payload: 'x' })
    expect(r.statusCode).toBe(415)
    expect(r.json().code).toBe('unsupported_media_type')
  })

  it('şema doğrulaması 422 validation_failed', async () => {
    const { app } = make()
    app.post('/_v', { schema: { body: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } } } }, async () => ({}))
    const r = await app.inject({ method: 'POST', url: '/_v', payload: {} })
    expect(r.statusCode).toBe(422)
    expect(r.json()).toMatchObject({ code: 'validation_failed' })
    expect(r.json().errors.length).toBeGreaterThan(0)
  })

  it('gövde sınırı aşımı 400', async () => {
    const { app } = make()
    app.post('/_j', async () => ({}))
    const big = JSON.stringify({ a: 'x'.repeat(1024 * 1024 + 10) })
    const r = await app.inject({ method: 'POST', url: '/_j', headers: { 'content-type': 'application/json' }, payload: big })
    expect(r.statusCode).toBe(400)
  })
})

describe('request-id', () => {
  it('yoksa üretilir, yanıt başlığında döner', async () => {
    const { app } = make()
    const r = await app.inject('/healthz')
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('geçerli X-Request-Id korunur, hata yanıtında da döner', async () => {
    const { app } = make()
    const r = await app.inject({ url: '/nope', headers: { 'x-request-id': 'client-id_42' } })
    expect(r.headers['x-request-id']).toBe('client-id_42')
  })

  it('geçersiz (log enjeksiyonu) kimlik atılır', async () => {
    const { app } = make()
    const r = await app.inject({ url: '/healthz', headers: { 'x-request-id': 'a b"\n{x}' } })
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('log satırı reqId, route, status, ms alanlarını taşır', async () => {
    const { app, lines } = make()
    await app.inject({ url: '/version', headers: { 'x-request-id': 'rid-1' } })
    const l = lines.find((x) => x.msg === 'request')
    expect(l).toMatchObject({ reqId: 'rid-1', route: '/version', status: 200, principal: null, auditId: null })
    expect(typeof l?.ms).toBe('number')
  })

  it('/healthz info düzeyinde loglanmaz', async () => {
    const { app, lines } = make()
    await app.inject('/healthz')
    expect(lines.filter((x) => x.msg === 'request')).toHaveLength(0)
  })
})

describe('trustProxy (§8.1, §20)', () => {
  function withIpRoute() {
    const m = make()
    m.app.get('/_ip', async (req) => ({ ip: req.ip }))
    return m.app
  }

  it('Caddy adresinden gelen X-Forwarded-For kullanılır', async () => {
    const app = withIpRoute()
    const r = await app.inject({ url: '/_ip', remoteAddress: '172.30.0.2', headers: { 'x-forwarded-for': '192.168.1.50' } })
    expect(r.json().ip).toBe('192.168.1.50')
  })

  it('Caddy dışı kaynaktan gelen X-Forwarded-For yok sayılır', async () => {
    const app = withIpRoute()
    const r = await app.inject({ url: '/_ip', remoteAddress: '172.30.0.9', headers: { 'x-forwarded-for': '127.0.0.1' } })
    expect(r.json().ip).toBe('172.30.0.9')
  })

  it('loopback kaynak güvenilir sayılmaz (sahte XFF ile 127.0.0.1 taklidi olmaz)', async () => {
    const app = withIpRoute()
    const r = await app.inject({ url: '/_ip', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '10.9.9.9' } })
    expect(r.json().ip).toBe('127.0.0.1')
  })
})

describe('statik ön yüz', () => {
  function webRoot() {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-web-'))
    mkdirSync(join(dir, 'assets'))
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>t</title>')
    writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)')
    writeFileSync(join(dir, '.secret'), 'nope')
    return dir
  }

  it('index.html no-cache, varlıklar immutable', async () => {
    const { app } = make({ TABTAB_WEB_DIR: webRoot() })
    const idx = await app.inject('/')
    expect(idx.statusCode).toBe(200)
    expect(idx.headers['cache-control']).toBe('no-cache')
    const js = await app.inject('/assets/app-abc123.js')
    expect(js.statusCode).toBe(200)
    expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable')
  })

  it('SPA geri dönüşü: bilinmeyen istemci rotası index.html', async () => {
    const { app } = make({ TABTAB_WEB_DIR: webRoot() })
    const r = await app.inject('/projects/SR/issues')
    expect(r.statusCode).toBe(200)
    expect(r.body).toContain('<title>t</title>')
    expect(r.headers['cache-control']).toBe('no-cache')
  })

  it('API ve dosya uzantılı bilinmeyen yollar problem+json 404 kalır', async () => {
    const { app } = make({ TABTAB_WEB_DIR: webRoot() })
    for (const u of ['/api/v1/nothing', '/mcp', '/assets/missing.js', '/favicon.ico']) {
      const r = await app.inject(u)
      expect(r.statusCode, u).toBe(404)
      expect(r.headers['content-type'], u).toContain('application/problem+json')
    }
  })

  it('nokta dosyaları sunulmaz', async () => {
    const { app } = make({ TABTAB_WEB_DIR: webRoot() })
    expect((await app.inject('/.secret')).statusCode).toBe(404)
  })

  it('POST ön yüz rotasına düşmez', async () => {
    const { app } = make({ TABTAB_WEB_DIR: webRoot() })
    const r = await app.inject({ method: 'POST', url: '/projects' })
    expect(r.statusCode).toBe(404)
  })

  it('webDir yoksa statik kapalı', async () => {
    const { app } = make()
    expect((await app.inject('/')).statusCode).toBe(404)
  })
})
