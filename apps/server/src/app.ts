import type { ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { randomUUID } from 'node:crypto'
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import type { Logger } from 'pino'
import { systemClock, type Clock } from './clock.js'
import type { Config } from './config.js'
import { runInContext } from './db/async.js'
import { createLogger } from './logger.js'
import { errorHandler, notFoundBody, problemBody, sendProblem } from './http/problem.js'
import { runReadyChecks, type ReadyCheck } from './http/ready.js'
import { apiPlugin } from './http/api.js'
import { registerForwardedForGuard } from './http/proxy-guard.js'
import { registerRateLimit } from './http/rate-limit.js'
import { devLoginPlugin } from './auth/dev-login.js'
import { mcpPlugin } from './mcp/route.js'
import type { Services } from './services.js'

export interface AppDeps {
  config: Config
  clock?: Clock
  logger?: Logger
  readyChecks?: readonly ReadyCheck[]
  /** Kimlik ve ajan servisleri (T-9, T-10); verilirse `/api/v1` kimlik katmanı ve uçları kurulur. */
  services?: Services
}

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/
const BODY_LIMIT = 1024 * 1024
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
/** Bu önekler SPA geri dönüşüne düşmez; bilinmeyen yol problem+json 404 döner. */
const API_PREFIXES = ['/api/', '/dev/', '/mcp', '/auth/', '/healthz', '/readyz', '/version']

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config } = deps
  const clock = deps.clock ?? systemClock
  const logger = deps.logger ?? createLogger(config.logLevel)

  const app = Fastify({
    loggerInstance: logger as FastifyBaseLogger,
    // Varsayılan istek logları kapalı; tek satırlık yapılandırılmış log aşağıdaki onResponse'ta.
    logController: new LogController({ disableRequestLogging: true, requestIdLogLabel: 'reqId' }),
    // Yalnız Caddy konteyneri güvenilir; ayrıntı config.ts (§8.1, §20).
    trustProxy: config.trustedProxy,
    bodyLimit: BODY_LIMIT,
    requestTimeout: 30_000,
    forceCloseConnections: 'idle',
    requestIdHeader: false,
    genReqId: (req) => {
      const h = req.headers['x-request-id']
      const v = Array.isArray(h) ? h[0] : h
      return v !== undefined && REQUEST_ID_RE.test(v) ? v : randomUUID()
    },
  })

  // V13: yalnız application/json gövde kabul edilir; Fastify'ın varsayılan text/plain ayrıştırıcısı kaldırılır.
  app.removeContentTypeParser('text/plain')
  app.setErrorHandler(errorHandler)

  // Akış bağlamı ilk kancada açılır, yetkisi bildirilmemiştir (spec-0031 R-4). Geri çağrılı biçim şart: async kanca bağlamı
  // sonraki adımlara taşımaz. `signal` yalnız yanıt bitmeden kopan bağlantıda tetiklenir.
  const inFlight = new Set<ServerResponse>()
  app.addHook('onRequest', (_request, reply, done) => {
    const gone = new AbortController()
    inFlight.add(reply.raw)
    reply.raw.once('close', () => {
      inFlight.delete(reply.raw)
      if (!reply.raw.writableFinished) gone.abort()
    })
    runInContext(null, done, { signal: gone.signal })
  })
  // Kapanışta süren istek yanıtlanır, sonra bağlantısı kapanır: boşta kalan keep-alive süreci tutmaz. Gövdesi başlamış yanıtta başlık eklenemez.
  app.addHook('preClose', async () => {
    for (const res of inFlight) {
      if (!res.headersSent) res.setHeader('connection', 'close')
      // Akış uçları başlığı sonradan `keep-alive` yazar; bu yüzden bitişte kapatma her yanıta kaydedilir.
      // `inject` ile gelen istekte yuva sahtedir, `end` taşımaz.
      res.once('finish', () => (res.req.socket as Partial<Socket>).end?.())
    }
  })

  registerForwardedForGuard(app, config, clock, logger)

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id)
  })

  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions?.url ?? '(none)'
    const fields = {
      // Yalnız tür ve kimlik; oturum özeti ya da token değeri log'a girmez.
      principal: request.principal ? { kind: request.principal.kind, id: request.principal.kind === 'agent' ? request.principal.agentId : request.principal.kind === 'system' ? request.principal.job : 'ceo' } : null,
      route,
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime * 10) / 10,
      auditId: reply.getHeader('x-audit-id') ?? null,
    }
    // Docker healthcheck gürültüsü info'ya çıkmaz.
    if (route === '/healthz') request.log.debug(fields, 'request')
    else request.log.info(fields, 'request')
  })

  // --- Sağlık uçları (§13) ---
  app.get('/healthz', async (_req, reply) => {
    return reply.header('cache-control', 'no-store').type('text/plain; charset=utf-8').send('ok')
  })

  app.get('/readyz', async (request, reply) => {
    const report = await runReadyChecks(deps.readyChecks ?? [])
    const local = LOOPBACK.has(request.ip) ? report.local : {}
    if (!report.ok) {
      const failed = Object.entries(report.checks)
        .filter(([, c]) => !c.ok)
        .map(([n]) => n)
      return sendProblem(
        reply,
        problemBody(503, 'not_ready', 'Not ready', `Failed checks: ${failed.join(', ')}.`, { checks: report.checks, ...local }),
      )
    }
    return reply.header('cache-control', 'no-store').send({ status: 'ready', checks: report.checks, ...local })
  })

  app.get('/version', async (_req, reply) => {
    return reply.header('cache-control', 'no-store').send({
      name: 'tabtab',
      version: config.version,
      commit: config.commit,
      node: process.version,
      time: clock.now().toISOString(),
    })
  })

  // --- Kimlik katmanı ve /api/v1 (T-9, T-10) ---
  if (deps.services) {
    registerRateLimit(app, clock)
    void app.register(apiPlugin, { prefix: '/api/v1', config, clock, services: deps.services })
    // Yalnız yerel geliştirme (TABTAB_DEV_LOGIN=1, development + loopback); aksi halde yol hiç kurulmaz.
    if (config.devLogin) void app.register(devLoginPlugin, { config, services: deps.services })
    void app.register(mcpPlugin, { config, clock, services: deps.services })
  }

  // --- Statik ön yüz (§11.4, A-6): imajın içinde, Fastify sunar ---
  const webDir = config.webDir
  if (webDir !== undefined) {
    void app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      index: ['index.html'],
      dotfiles: 'ignore',
      cacheControl: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('/index.html')) res.header('cache-control', 'no-cache')
        else if (filePath.includes('/assets/')) res.header('cache-control', 'public, max-age=31536000, immutable')
        else res.header('cache-control', 'public, max-age=3600')
      },
    })
  }

  app.setNotFoundHandler((request, reply) => {
    const isApi = API_PREFIXES.some((p) => request.url.startsWith(p))
    if (webDir !== undefined && request.method === 'GET' && !isApi && !request.url.split('?')[0]!.includes('.')) {
      return reply.header('cache-control', 'no-cache').sendFile('index.html')
    }
    return sendProblem(reply, notFoundBody())
  })

  return app
}
