import fastifyCookie from '@fastify/cookie'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authorize, classifyDenial, type ErrorCode, type Deny, type Principal } from '@tabtab/domain'
import { parseBearer } from '../agents/token.js'
import { registerAgentRoutes } from '../agents/routes.js'
import { sessionCandidates, tooManySessionValues } from '../auth/session-cookie.js'
import type { SessionInfo } from '../auth/sessions.js'
import { registerAuthRoutes } from '../auth/routes.js'
import { principalKeyOf, registerIdempotency } from '../core/idempotency.js'
import { declareAuthority, deniedInQueue, recheckAuthority, runInContext } from '../core/tx.js'
import { generateContract } from '../mcp/contract.js'
import { registerApprovalRoutes } from '../approvals/routes.js'
import { registerGitRoutes } from '../git/routes.js'
import { registerMiscRoutes } from '../misc/routes.js'
import { registerPlanningRoutes } from '../planning/routes.js'
import { registerDocRoutes } from '../docs/routes.js'
import { registerDiagramExtraRoutes } from '../docs/diagram-extra-routes.js'
import { registerFileRoutes } from '../files/routes.js'
import { registerSearchRoutes } from '../search/routes.js'
import { registerSetupRoutes } from '../setup/routes.js'
import { registerPenpotRoutes } from '../penpot/routes.js'
import { registerInsightRoutes } from '../insight/routes.js'
import { registerDigestRoutes } from '../digest/routes.js'
import { registerGlossaryRoutes } from '../glossary/routes.js'
import { registerQuestionRoutes } from '../questions/routes.js'
import { registerSpecRoutes } from '../specs/routes.js'
import { registerWorkRoutes } from '../work/routes.js'
import { registerChatRoutes } from '../chat/routes.js'
import { registerEventRoutes } from '../events/routes.js'
import { registerScheduleRoutes } from '../schedules/routes.js'
import { registerAgentWorkRoutes } from '../agentwork/routes.js'
import { registerCaptureRoutes } from '../capture/routes.js'
import { registerPlanRoutes } from '../plans/routes.js'
import { registerDashboardRoutes } from '../dashboard/routes.js'
import { registerSummaryRoutes } from '../summary/routes.js'
import { registerTransferRoutes } from '../transfer/routes.js'
import type { Clock } from '../clock.js'
import type { Config } from '../config.js'
import type { Services } from '../services.js'
import { AppError, denyToError, errorHandler } from './problem.js'
import { originAccepted } from './origin.js'
import { rateLimiters } from './rate-limit.js'
import { isUnsafe } from './route-kit.js'
import { bearerSources } from './sources.js'

// `/api/v1` kimlik katmanı (spec-0001 §8.1, §8.3, §11, §20.5-20.6; T-9, T-10). Principal yalnız burada üretilir:
// Bearer (ajan) ya da `__Host-` oturum çerezi (CEO), ikisi birlikte `400 ambiguous_auth`. Sıra: kimlik doğrulama (onRequest) →
// Origin + CSRF → gövde ayrıştırma → hız sınırı + yetki (preHandler). Redler tek yerde denetlenir (error handler).

export type AuthMode = 'public' | 'ceo' | 'any'

declare module 'fastify' {
  interface FastifyRequest {
    /** Yalnız bu katman doldurur; istek gövdesinden gelmez. */
    principal: Principal | null
    session: SessionInfo | null
  }
  interface FastifyContextConfig {
    /** `public`: kimliksiz; `any`: CEO ya da ajan, ek yetki yok; `ceo` (varsayılan): `action` ile `authorize`. */
    auth?: AuthMode
    /** Yetki matrisi eylemi (domain `ACTIONS`) ve denetim adı. */
    action?: string
    recordType?: string
    idParam?: string
    /** `false`: oturum olsa bile CSRF başlığı aranmaz (giriş uçları). */
    csrf?: boolean
    /** Müşteri görünümünde `404` (§20.7). */
    hiddenInCustomerView?: boolean
  }
}

export interface ApiDeps {
  config: Config
  clock: Clock
  services: Services
}

/** Node tekrarlı `Host`'un ilkini bırakıp kalanını atar; ham başlık listesinde birden çok `Host` varsa dizi döner (kabul edilmez, REQ-3). */
function singleHost(rawHeaders: string[], host: string | undefined): string | string[] | undefined {
  let n = 0
  for (let i = 0; i < rawHeaders.length; i += 2) if (rawHeaders[i]!.toLowerCase() === 'host') n++
  return n > 1 ? [host ?? ''] : host
}

const unauthenticated = (detail = 'Authentication required.'): AppError => new AppError(401, 'unauthenticated', 'Unauthenticated', detail)

export async function apiPlugin(app: FastifyInstance, deps: ApiDeps): Promise<void> {
  const { config, services: s } = deps
  await app.register(fastifyCookie)
  app.decorateRequest('principal', null)
  app.decorateRequest('session', null)
  // spec-0041: bekleyen sayaç farkı, `asyncDb.close()`'tan önce koşan bu kancada yazılır.
  app.addHook('onClose', () => s.quota.close())
  const agents = s.agents
  const sessions = s.sessions
  const updates = s.updates
  const audit = s.audit

  const limit = rateLimiters(app)
  const ceoLimit = limit.make({ name: 'ceo', max: config.ceoRatePerMin, windowMs: 60_000 })
  const tokenLimit = limit.make({ name: 'token', max: 120, windowMs: 60_000 })
  const tokenWriteLimit = limit.make({ name: 'token-write', max: 30, windowMs: 60_000 })
  const bearerAllowed = bearerSources(config.bearerSources)

  /* ---------- kimlik doğrulama ---------- */
  // Kimlik belli olmadan ve ret sırasında yapılan yazmalar kendi bağlamında koşar; isteğin yetkisi bundan etkilenmez (spec-0031 R-4).
  const asAuth = <R>(request: FastifyRequest, fn: () => Promise<R>): Promise<R> => runInContext({ kind: 'system', name: 'auth', caller: request.ip }, fn)

  app.addHook('onRequest', async (request, reply) => {
    request.principal = null
    request.session = null
    const route = request.routeOptions.url ?? ''
    const isAuthRoute = route.startsWith('/api/v1/auth/')
    // Bakım yalnız yazan istekte okunur; giriş ve oturum uçları muaftır.
    const readsMaintenance = isUnsafe(request.method) && !isAuthRoute
    const bearer = parseBearer(request.headers.authorization)
    if (tooManySessionValues(request.headers, config.sessionCookie.name)) throw new AppError(400, 'ambiguous_auth', 'Ambiguous authentication', 'Too many session cookies.')
    const sids = sessionCandidates(request.headers, config.sessionCookie.name)
    if (bearer !== undefined && sids.length > 0) throw new AppError(400, 'ambiguous_auth', 'Ambiguous authentication', 'Send either a session cookie or a Bearer token, not both.')

    if (bearer !== undefined) {
      reply.header('www-authenticate', 'Bearer error="invalid_token"')
      // `/auth/*` Bearer kabul etmez (§8.1); kaynak kısıtı B-8: yalnız izinli adresler.
      if (isAuthRoute) throw unauthenticated()
      if (bearer === null) throw unauthenticated()
      if (!bearerAllowed(request.ip)) {
        request.log.warn({ ip: request.ip }, 'bearer rejected: source not allowed')
        throw unauthenticated()
      }
      const r = await asAuth(request, () => agents.authenticateBearer(bearer, 'rest'))
      if (!r.ok) {
        request.log.warn({ reason: r.reason }, 'bearer rejected')
        // agency-gate: süresi dolmuş/döndürülmüş token nedenini görür (REQ-10); diğer her red tekdüze.
        if (r.publicReason) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.', { reason: r.publicReason })
        throw unauthenticated()
      }
      reply.removeHeader('www-authenticate')
      request.principal = r.principal
      const p = r.principal
      declareAuthority(
        recheckAuthority(
          principalKeyOf(p),
          async () => {
            if (!(await agents.authenticateBearer(bearer, 'rest')).ok) throw unauthenticated()
            if (readsMaintenance) await updates.assertWritable()
          },
          p.kind === 'agent' ? () => s.quota.charge(p.agentId) : undefined,
        ),
      )
    } else if (sids.length > 0) {
      // Aynı adı birden çok gönderen istek (gölge çerez, spec 0010 REQ-3a): her değer denenir; tam bir geçerli oturum kazanır.
      const valid: SessionInfo[] = []
      for (const sid of sids) {
        const found = await asAuth(request, () => sessions.authenticate(sid))
        if (found) valid.push(found)
      }
      if (valid.length > 1) throw new AppError(400, 'ambiguous_auth', 'Ambiguous authentication', 'Send a single valid session cookie.')
      const sess = valid[0]
      if (sess) {
        request.session = sess
        request.principal = { kind: 'ceo', sessionId: sess.idHash, customerView: sess.customerView }
        declareAuthority(
          recheckAuthority('ceo', async () => {
            if (!(await s.sessions.streamState(sess.idHash)).valid) throw unauthenticated()
            if (readsMaintenance) await updates.assertWritable()
          }),
        )
      }
    }
    // Kimlik belli olur olmaz bildirilir: aşağıdaki Origin ve CSRF redleri bildirilmemiş bağlamda kalmaz.
    if (!request.principal) declareAuthority({ kind: 'public', caller: request.ip, ...(readsMaintenance ? { run: async () => { await updates.assertWritable() } } : {}) })

    // Origin: yazma isteği oturumla ya da `/auth/*` altındaysa zorunlu ve tam eşit (V4.2.2, `/auth/*/verify` dahil).
    if (isUnsafe(request.method) && (request.session || isAuthRoute)) {
      if (!originAccepted(config, request.headers.origin, singleHost(request.raw.rawHeaders, request.headers.host))) {
        request.log.warn({ origin: request.headers.origin ?? null, route }, 'origin rejected')
        throw new AppError(403, 'origin', 'Origin rejected', 'The Origin header does not match.')
      }
    }
    if (isUnsafe(request.method) && request.session && request.routeOptions.config.csrf !== false) {
      const t = request.headers['x-csrf-token']
      if (!sessions.verifyCsrf(request.session, typeof t === 'string' ? t : undefined)) {
        request.log.warn({ route }, 'csrf rejected')
        throw new AppError(403, 'csrf', 'CSRF rejected', 'The X-CSRF-Token header is missing or invalid.')
      }
    }
  })

  /* ---------- hız sınırı + yetki ---------- */
  app.addHook('preHandler', async (request) => {
    // Gövde, oturum kapatıldıktan (reset-password) sonra da tamamlanabilir: onRequest'teki doğrulama yetmez.
    if (request.session && !(await s.sessions.streamState(request.session.idHash)).valid) throw unauthenticated()
    const cfg = request.routeOptions.config
    // Güncelleme sırasında (bakım kipi) yazma durur; oturum/giriş uçları hariç. Okuma çalışır.
    if (isUnsafe(request.method) && !(request.routeOptions.url ?? '').startsWith('/api/v1/auth/')) await updates.assertWritable()
    const mode: AuthMode = cfg.auth ?? 'ceo'
    if (mode === 'public') return
    const p = request.principal
    if (!p) throw unauthenticated()
    if (p.kind === 'ceo' && p.customerView && cfg.hiddenInCustomerView) throw new AppError(404, 'not_found', 'Not found', 'The resource does not exist.')
    // Sınır yetkiden önce: red seli de sayılır (token başına 120/dk, yazma 30/dk; CEO 600/dk).
    if (p.kind === 'agent') {
      await tokenLimit(request, `tok:${p.tokenId}`)
      if (isUnsafe(request.method)) await tokenWriteLimit(request, `tokw:${p.tokenId}`)
      // spec-0041: günlük kota dakikalık sınırdan sonra, yetki kararından önce (reddedilen yetki de istektir).
      await s.quota.count(p.agentId, 1)
    } else if (p.kind === 'ceo' && p.sessionId) {
      await ceoLimit(request, `sess:${p.sessionId}`)
    }
    if (mode === 'any') return
    if (!cfg.action) throw new Error(`route ${request.routeOptions.url} has auth=ceo but no action`)
    const body = request.body
    const hasAssertion = body !== null && typeof body === 'object' && 'assertion' in body
    const r = authorize(p, cfg.action, { assertion: hasAssertion })
    if (!r.ok) throw denyToError(r)
  })

  /* ---------- red denetimi (§20.5) ---------- */
  app.setErrorHandler(async (err: unknown, request: FastifyRequest, reply: FastifyReply) => {
    await auditDenial(err, request, reply)
    return errorHandler(err, request, reply)
  })

  async function auditDenial(err: unknown, request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const cfg = request.routeOptions?.config
    const p = request.principal
    if (!(err instanceof AppError) || !p || !cfg?.action) return
    const sub = typeof err.extra.subcode === 'string' ? err.extra.subcode : undefined
    // §20.5: `payload_json` yalnız alan yolları ve kodlar (değer yok); AppError `errors[].message` kodu taşır.
    const fields = Array.isArray(err.extra.errors) ? (err.extra.errors as Array<{ path: string; message: string }>).map((f) => ({ path: f.path, code: f.message })) : []
    const d = { ok: false, status: err.status, code: err.code as ErrorCode, reason: err.detail, ...(sub ? { sub } : {}), ...(fields.length ? { fields } : {}) } as Deny
    const write = isUnsafe(request.method)
    if (classifyDenial(d, { authenticated: true, write }) === 'row' || deniedInQueue(err)) {
      try {
        const denied = {
          principal: p,
          action: cfg.action,
          recordType: cfg.recordType ?? 'route',
          recordId: String((request.params as Record<string, string> | undefined)?.[cfg.idParam ?? 'id'] ?? 'n/a'),
          summary: `${cfg.action} reddedildi: ${err.code}`,
          requestId: request.id,
          deny: d,
        }
        const sealed = await asAuth(request, () => audit.appendDeniedAsync(denied))
        if (sealed) reply.header('x-audit-id', sealed.id)
      } catch (e) {
        request.log.error({ err: e }, 'denied audit write failed')
      }
    } else request.log.warn({ code: err.code, action: cfg.action }, 'denial (counter only)')
    // C-22: ajanın CEO-eylem reddi sayılır; 5. red token'ı duraklatır.
    if (p.kind === 'agent' && err.code === 'agent_not_allowed') {
      try {
        await asAuth(request, () => agents.noteCeoActionDenied(p))
      } catch (e) {
        // Asıl ret yanıtı değişmez.
        request.log.error({ err: e }, 'denial counter write failed')
      }
    }
  }

  registerAuthRoutes(app, deps, limit)
  registerAgentRoutes(app, deps)
  // T-15: genel Idempotency matrisi yetki katmanından sonra, çekirdek kaynak uçlarından önce kayıt edilir.
  registerIdempotency(app, s.idem)
  // spec-0041: yazma kotası ön denetimi. Idempotency'den sonra: saklı yanıtın tekrarı dolu kotada da döner.
  app.addHook('preHandler', async (request) => {
    const p = request.principal
    if (p?.kind === 'agent' && isUnsafe(request.method)) await s.quota.assertWriteLeft(p.agentId)
  })
  registerWorkRoutes(app, deps)
  registerQuestionRoutes(app, deps)
  registerSpecRoutes(app, deps)
  registerApprovalRoutes(app, deps)
  registerGitRoutes(app, deps)
  registerMiscRoutes(app, deps)
  registerPlanningRoutes(app, deps)
  // B2 (spec-0002)
  registerChatRoutes(app, deps)
  registerEventRoutes(app, deps)
  registerScheduleRoutes(app, deps)
  registerAgentWorkRoutes(app, deps)
  registerCaptureRoutes(app, deps)
  registerPlanRoutes(app, deps)
  registerDashboardRoutes(app, deps)
  registerSummaryRoutes(app, deps)
  registerDocRoutes(app, deps)
  registerDiagramExtraRoutes(app, deps)
  await registerFileRoutes(app, deps)
  registerSearchRoutes(app, deps)
  registerSetupRoutes(app, deps)
  registerPenpotRoutes(app, deps)
  registerInsightRoutes(app, deps)
  registerDigestRoutes(app, deps)
  registerGlossaryRoutes(app, deps)
  registerTransferRoutes(app, deps)

  // spec-0034 REQ-5: masa sözleşmesi ilk istekte bir kez üretilir (depodaki dosya imajda yok).
  let deskContract: Promise<string> | undefined
  app.get('/desk-contract.json', { config: { auth: 'any', hiddenInCustomerView: true } }, async (_request, reply) =>
    reply.type('application/json; charset=utf-8').send(await (deskContract ??= generateContract())),
  )
}
