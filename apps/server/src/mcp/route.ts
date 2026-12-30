import { BlockList, isIP } from 'node:net'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Principal } from '@tabtab/domain'
import { parseBearer } from '../agents/token.js'
import { hasSessionCookie } from '../auth/session-cookie.js'
import type { Clock } from '../clock.js'
import type { Config } from '../config.js'
import { principalKeyOf } from '../core/idempotency.js'
import { currentSignal, declareAuthority, recheckAuthority, runInContext, type Authority } from '../core/tx.js'
import { AppError, errorHandler, problemBody, sendProblem } from '../http/problem.js'
import { rateLimiters } from '../http/rate-limit.js'
import type { Services } from '../services.js'
import { deskTools } from './desk.js'
import { createMcpServer } from './server.js'
import { TOOLS } from './tools/index.js'

// `/mcp` (spec-0001 §9.1, ADR-0003, T-23): durumsuz Streamable HTTP. Her istekte Bearer yeniden doğrulanır (iptal/süre/duraklatma → 401),
// kaynak adres BEARER_SOURCES ile sınırlıdır, Origin/Host DNS-rebinding için denetlenir. Fastify gövdeyi ayrıştırır, yanıtı SDK taşıması
// `reply.hijack()` + ham akışla yazar. Oturum yok: `Mcp-Session-Id` verilmez, GET/DELETE `405`.
// `/mcp/desk` (spec-0034) aynı eklentidedir: kancalar ve hız sayaçları ortaktır, yalnız araç listesi dardır.

export interface McpDeps {
  config: Config
  clock: Clock
  services: Services
}

declare module 'fastify' {
  interface FastifyRequest {
    /** `/mcp` onRequest kancası doldurur; istek gövdesinden gelmez. */
    mcpPrincipal: Principal | null
    /** Aynı kancada: isteğin yetkisi; `write` bakım okumasını belirler (her araç çağrısı kendi bağlamında devralır). */
    mcpAuthority: ((write: boolean) => Authority) | null
  }
}

/** Kotada her ileti bir istektir; boş ya da SDK'nın reddettiği uzunlukta (100+) gövde 1 sayılır. */
const messageCount = (body: unknown): number => (Array.isArray(body) && body.length >= 1 && body.length <= 100 ? body.length : 1)

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** `Host` başlığından ad (port ve köşeli IPv6 işlenir). */
export function hostName(h: string): string {
  const v6 = /^(\[[^\]]+\])(?::\d+)?$/.exec(h)
  if (v6) return v6[1]!.toLowerCase()
  return h.replace(/:\d+$/, '').toLowerCase()
}

function sourceCheck(list: readonly string[]): (ip: string) => boolean {
  const bl = new BlockList()
  for (const e of list) {
    const [addr, prefix] = e.split('/') as [string, string | undefined]
    const fam = isIP(addr) === 6 ? 'ipv6' : 'ipv4'
    if (prefix === undefined) bl.addAddress(addr, fam)
    else bl.addSubnet(addr, Number(prefix), fam)
  }
  return (ip) => {
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
    const addr = m ? m[1]! : ip
    const fam = isIP(addr)
    return fam !== 0 && bl.check(addr, fam === 6 ? 'ipv6' : 'ipv4')
  }
}

export async function mcpPlugin(app: FastifyInstance, deps: McpDeps): Promise<void> {
  const { config, services } = deps
  const allowedHosts = new Set([hostName(new URL(config.origin).host), ...LOOPBACK_HOSTS])
  const sourceAllowed = sourceCheck(config.bearerSources)
  const limit = rateLimiters(app)
  const tokenLimit = limit.make({ name: 'token', max: 120, windowMs: 60_000 })
  const tokenWriteLimit = limit.make({ name: 'token-write', max: 30, windowMs: 60_000 })
  app.decorateRequest('mcpPrincipal', null)
  app.decorateRequest('mcpAuthority', null)
  app.setErrorHandler(errorHandler)

  app.addHook('onRequest', async (request, reply) => {
    request.mcpPrincipal = null
    request.mcpAuthority = null
    // DNS rebinding: önce Host, sonra Origin (kimlik doğrulamadan önce).
    const host = request.headers.host
    if (typeof host !== 'string' || !allowedHosts.has(hostName(host))) {
      request.log.warn({ host: host ?? null }, 'mcp host rejected')
      throw new AppError(421, 'bad_host', 'Misdirected request', 'The Host header is not allowed.')
    }
    const origin = request.headers.origin
    if (origin !== undefined && origin !== config.origin) {
      request.log.warn({ origin }, 'mcp origin rejected')
      throw new AppError(403, 'origin', 'Origin rejected', 'The Origin header does not match.')
    }

    const bearer = parseBearer(request.headers.authorization)
    if (bearer !== undefined && hasSessionCookie(request.headers, config.sessionCookie.name)) throw new AppError(400, 'ambiguous_auth', 'Ambiguous authentication', 'Send either a session cookie or a Bearer token, not both.')
    // Çerez yok sayılır; Bearer yoksa 401.
    if (bearer === undefined) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.', {}, { 'www-authenticate': 'Bearer' })
    const invalid = (reason?: string): AppError => new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.', reason ? { reason } : {}, { 'www-authenticate': 'Bearer error="invalid_token"' })
    if (bearer === null) throw invalid()
    if (!sourceAllowed(request.ip)) {
      request.log.warn({ ip: request.ip }, 'mcp bearer rejected: source not allowed')
      throw invalid()
    }
    // Her çağrıda yeniden doğrulama (durumsuz): iptal, süre, token/ajan duraklatması.
    const r = await runInContext({ kind: 'system', name: 'auth', caller: request.ip }, () => services.agents.authenticateBearer(bearer, 'mcp'))
    if (!r.ok) {
      request.log.warn({ reason: r.reason }, 'mcp bearer rejected')
      // agency-gate: süresi dolmuş/döndürülmüş token nedenini görür (REQ-10); diğer her red tekdüze.
      throw invalid(r.publicReason)
    }
    request.mcpPrincipal = r.principal
    const p = r.principal
    const charge = p.kind === 'agent' ? () => services.quota.charge(p.agentId) : undefined
    const authority = (write: boolean): Authority =>
      recheckAuthority(
        principalKeyOf(p),
        async () => {
          if (!(await services.agents.authenticateBearer(bearer, 'mcp')).ok) throw invalid()
          if (write) await services.updates.assertWritable()
        },
        charge,
      )
    request.mcpAuthority = authority
    declareAuthority(authority(true))
    reply.header('cache-control', 'no-store')
    if (r.principal.kind === 'agent') await tokenLimit(request, `tok:${r.principal.tokenId}`)
  })

  const notAllowed = async (_request: FastifyRequest, reply: FastifyReply) =>
    sendProblem(reply.header('allow', 'POST'), problemBody(405, 'method_not_allowed', 'Method not allowed', 'This MCP endpoint is stateless; use POST.'))
  for (const [path, tools] of [['/mcp', TOOLS], ['/mcp/desk', deskTools()]] as const) {
    app.get(path, notAllowed)
    app.delete(path, notAllowed)

    app.post(path, async (request, reply) => {
      const principal = request.mcpPrincipal!
      // Yanıt devralınmadan: kota reddi ve okuma hatası olağan problem+json yanıtıdır.
      if (principal.kind === 'agent') await services.quota.count(principal.agentId, messageCount(request.body))
      const writeLimit = async (): Promise<void> => {
        if (principal.kind === 'agent') await tokenWriteLimit(request, `tokw:${principal.tokenId}`)
      }
      const server = createMcpServer({ services, principal, requestId: request.id, checkWriteLimit: writeLimit, log: request.log, authority: request.mcpAuthority!, signal: currentSignal() }, config.version, tools)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      await server.connect(transport)
      // SDK ham akışa yazar: Fastify yanıtı bırakılır, başlıklar elle konur.
      reply.hijack()
      reply.raw.setHeader('x-request-id', request.id)
      reply.raw.setHeader('cache-control', 'no-store')
      reply.raw.on('close', () => {
        transport.close().catch((e: unknown) => request.log.error({ err: e }, 'mcp close failed'))
        server.close().catch((e: unknown) => request.log.error({ err: e }, 'mcp close failed'))
      })
      try {
        await transport.handleRequest(request.raw, reply.raw, request.body)
      } catch (e) {
        request.log.error({ err: e }, 'mcp transport failed')
        if (!reply.raw.headersSent) {
          reply.raw.statusCode = 500
          reply.raw.setHeader('content-type', 'application/problem+json; charset=utf-8')
          reply.raw.end(JSON.stringify(problemBody(500, 'internal_error', 'Internal error', 'Internal error.')))
        } else reply.raw.end()
      }
    })
  }
}
