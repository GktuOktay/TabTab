import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ClaudeConnectInput, SetupSkipInput, SetupStepData, Ulid, z } from '@tabtab/api-contract'
import { authorize, type Principal } from '@tabtab/domain'
import type { ApiDeps } from '../http/api.js'
import { AppError, denyToError } from '../http/problem.js'
import { ceoOf, ctxOf, parse } from '../http/route-kit.js'

// İlk kurulum sihirbazı uçları. `GET /setup` ve `GET /setup/environment` YALNIZ süper admin oluşturulana kadar kimliksiz;
// admin oluşunca yalnız CEO oturumu (aksi 401, ADR-0008). Adımları tamamlamak her zaman oturum ister.

const STEP = '[a-z]{3,10}'
const SETUP_SYSTEM: Principal = { kind: 'system', job: 'setup' }
const AgentTestQuery = z.strictObject({ tokenId: Ulid })
const ClaudeInstallQuery = z.strictObject({ code: z.string().min(20).max(80) })
const SSE_MAX_MS = 120_000
const SSE_POLL_MS = 1_000

export function registerSetupRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const setup = deps.services.setup
  const claudeConnect = deps.services.claudeConnect
  const closers = new Set<() => void>()
  // `preClose`: açık akış varken sunucu kapanışı bitmez.
  let closing = false
  app.addHook('preClose', async () => {
    closing = true
    for (const c of [...closers]) c()
  })
  const unauthenticated = (): AppError => new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.')

  /** Kimliksiz pencere: yalnız admin yokken (okuma). Sonrasında CEO oturumu şart (ajan Bearer'ı reddedilir). */
  const gate = async (request: FastifyRequest, action: string): Promise<Principal> => {
    const p = request.principal
    if (!p) {
      if (await setup.preAdmin()) return SETUP_SYSTEM
      throw unauthenticated()
    }
    const r = authorize(p, action)
    if (!r.ok) throw denyToError(r)
    return p
  }

  app.get('/setup', { config: { auth: 'public' } }, async (request, reply) => {
    await gate(request, 'viewSetup')
    return reply.header('cache-control', 'no-store').send(await setup.status())
  })

  app.get('/setup/environment', { config: { auth: 'public' } }, async (request, reply) => {
    await gate(request, 'viewSetup')
    return reply.header('cache-control', 'no-store').send(await setup.environment())
  })

  app.get('/setup/backup', { config: { action: 'viewSetup', recordType: 'setup', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    return reply.header('cache-control', 'no-store').send(await setup.backup())
  })

  app.post('/setup/backup::test', { config: { action: 'testBackup', recordType: 'setup', hiddenInCustomerView: true } }, async (request) => await setup.testBackup(ceoOf(request), request.id))

  app.post(`/setup/steps/:id(${STEP})::complete`, { config: { auth: 'public' } }, async (request, reply) => {
    const id = (request.params as { id: string }).id
    // Adım tamamlama her zaman oturum ister (kimliksiz pencere yalnız okuma).
    if (!request.principal) throw unauthenticated()
    const p = await gate(request, 'completeSetupStep')
    return reply.header('cache-control', 'no-store').send(await setup.complete(p, id, request.id))
  })

  app.post(`/setup/steps/:id(${STEP})::skip`, { config: { action: 'skipSetupStep', recordType: 'setup', hiddenInCustomerView: true } }, async (request) => {
    const body = parse(SetupSkipInput, request.body)
    return await setup.skip(ceoOf(request), (request.params as { id: string }).id, body.reason, request.id)
  })

  app.put(`/setup/steps/:id(${STEP})/data`, { config: { action: 'saveSetupData', recordType: 'setup', hiddenInCustomerView: true } }, async (request) => {
    ceoOf(request)
    return await setup.saveData((request.params as { id: string }).id, parse(SetupStepData, request.body).data)
  })

  // Tek tık Claude bağlantısı: ajan + token üretir; yanıtta düz token yok, yalnız tek kullanımlık kodlu kurulum komutu.
  app.post('/setup/claude-connect', { config: { action: 'createAgentToken', recordType: 'agent', hiddenInCustomerView: true } }, async (request, reply) => {
    const p = ceoOf(request)
    const out = await claudeConnect.issue(parse(ClaudeConnectInput, request.body), p, ctxOf(request))
    return reply.header('cache-control', 'no-store').send(out)
  })

  // Kurulum betiği: kimlik YERİNE tek kullanımlık kod (10 dk). Token yalnız bu yanıtın gövdesindedir; URL'de/log'da değil.
  app.get('/setup/claude-install', { config: { auth: 'public' } }, async (request, reply) => {
    const { code } = parse(ClaudeInstallQuery, request.query)
    const script = await claudeConnect.consume(code, ctxOf(request))
    if (script === null) throw new AppError(404, 'not_found', 'Not found', 'The install code is invalid, used or expired.')
    return reply.header('cache-control', 'no-store').header('content-type', 'text/x-shellscript; charset=utf-8').send(script)
  })

  // agency-gate kurulum onayı (REQ-7): Bearer = yeni token; yalnız son tüketilen kurulum onaylanır, diğer etkin agency-gate token'ları iptal.
  app.post('/setup/agency-gate/confirm', { config: { auth: 'any' } }, async (request, reply) => {
    await claudeConnect.confirm(request.principal!, ctxOf(request))
    return reply.header('cache-control', 'no-store').code(204).send()
  })

  // Ajan bağlantı testi (SSE): token ilk kez kullanılınca `connected` olayı. Kullanım zamanı `agent_token.last_used_at`'tir
  // (MCP ve REST ikisi de yazar); yeni token'da boştur. En çok 2 dk bekler, sonra `timeout`.
  app.get('/setup/agent-test', { config: { action: 'viewSetup', recordType: 'setup', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    const q = parse(AgentTestQuery, request.query)
    const first = await setup.tokenFirstUse(q.tokenId)
    if (!first.exists) throw new AppError(404, 'not_found', 'Not found', 'The resource does not exist.')
    reply.hijack()
    const raw = reply.raw
    raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no', 'x-request-id': request.id })
    raw.write('retry: 3000\n\n')
    raw.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`)
    const started = Date.now()
    let closed = false
    const poll = async (): Promise<void> => {
      const cur = await setup.tokenFirstUse(q.tokenId)
      // Okuma sürerken akış kapanmış olabilir.
      if (closed) return
      if (cur.lastUsedAt !== null) {
        raw.write(`event: connected\ndata: ${JSON.stringify({ at: cur.lastUsedAt })}\n\n`)
        return finish()
      }
      if (Date.now() - started >= SSE_MAX_MS) {
        raw.write('event: timeout\ndata: {}\n\n')
        return finish()
      }
      raw.write(': hb\n\n')
    }
    const timer = setInterval(() => {
      if (closed) return
      poll().catch((err: unknown) => {
        request.log.error({ err }, 'agent test poll failed')
        finish()
      })
    }, SSE_POLL_MS)
    timer.unref()
    const finish = (): void => {
      if (closed) return
      closed = true
      clearInterval(timer)
      if (!raw.writableEnded) raw.end()
    }
    if (first.lastUsedAt !== null) {
      raw.write(`event: connected\ndata: ${JSON.stringify({ at: first.lastUsedAt })}\n\n`)
      finish()
    }
    closers.add(finish)
    raw.on('close', () => {
      finish()
      closers.delete(finish)
    })
    if (closing) finish()
  })
}
