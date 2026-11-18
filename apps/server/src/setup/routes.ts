import type { FastifyInstance, FastifyRequest } from 'fastify'
import { SetupSkipInput, SetupStepData, Ulid, z } from '@tabtab/api-contract'
import { authorize, type Principal } from '@tabtab/domain'
import type { ApiDeps } from '../http/api.js'
import { AppError, denyToError } from '../http/problem.js'
import { ceoOf, parse } from '../http/route-kit.js'

// İlk kurulum sihirbazı uçları. `GET /setup` ve `GET /setup/environment` YALNIZ ilk passkey kaydedilene kadar kimliksiz;
// ilk passkeyden sonra yalnız CEO oturumu (aksi 401). `ortam` adımı da aynı pencerede kimliksiz tamamlanabilir (sistem principal'ı).

const STEP = '[a-z]{3,10}'
const SETUP_SYSTEM: Principal = { kind: 'system', job: 'setup' }
const AgentTestQuery = z.strictObject({ tokenId: Ulid })
const SSE_MAX_MS = 120_000
const SSE_POLL_MS = 1_000

export function registerSetupRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { setup } = deps.services
  const closers = new Set<() => void>()
  app.addHook('onClose', async () => {
    for (const c of [...closers]) c()
  })
  const unauthenticated = (): AppError => new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.')

  /** Kimliksiz pencere: yalnız passkey yokken. Sonrasında CEO oturumu şart (ajan Bearer'ı reddedilir). */
  const gate = (request: FastifyRequest, action: string): Principal => {
    if (setup.preCredential()) return request.principal ?? SETUP_SYSTEM
    const p = request.principal
    if (!p) throw unauthenticated()
    const r = authorize(p, action)
    if (!r.ok) throw denyToError(r)
    return p
  }

  app.get('/setup', { config: { auth: 'public' } }, async (request, reply) => {
    gate(request, 'viewSetup')
    return reply.header('cache-control', 'no-store').send(await setup.status())
  })

  app.get('/setup/environment', { config: { auth: 'public' } }, async (request, reply) => {
    gate(request, 'viewSetup')
    return reply.header('cache-control', 'no-store').send(setup.environment())
  })

  app.get('/setup/backup', { config: { action: 'viewSetup', recordType: 'setup', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    return reply.header('cache-control', 'no-store').send(await setup.backup())
  })

  app.post('/setup/backup::test', { config: { action: 'testBackup', recordType: 'setup', hiddenInCustomerView: true } }, async (request) => setup.testBackup(ceoOf(request), request.id))

  app.post(`/setup/steps/:id(${STEP})::complete`, { config: { auth: 'public' } }, async (request, reply) => {
    const id = (request.params as { id: string }).id
    // Kimliksiz yalnız `ortam`; öteki adımlar oturum ister.
    const pre = setup.preCredential() && id === 'ortam'
    const p = pre ? (request.principal ?? SETUP_SYSTEM) : gate(request, 'completeSetupStep')
    if (!pre && setup.preCredential()) throw unauthenticated()
    return reply.header('cache-control', 'no-store').send(await setup.complete(p, id, request.id))
  })

  app.post(`/setup/steps/:id(${STEP})::skip`, { config: { action: 'skipSetupStep', recordType: 'setup', hiddenInCustomerView: true } }, async (request) => {
    const body = parse(SetupSkipInput, request.body)
    return setup.skip(ceoOf(request), (request.params as { id: string }).id, body.reason, request.id)
  })

  app.put(`/setup/steps/:id(${STEP})/data`, { config: { action: 'saveSetupData', recordType: 'setup', hiddenInCustomerView: true } }, async (request) => {
    ceoOf(request)
    return setup.saveData((request.params as { id: string }).id, parse(SetupStepData, request.body).data)
  })

  // Ajan bağlantı testi (SSE): token ilk kez kullanılınca `connected` olayı. Kullanım zamanı `agent_token.last_used_at`'tir
  // (MCP ve REST ikisi de yazar); yeni token'da boştur. En çok 2 dk bekler, sonra `timeout`.
  app.get('/setup/agent-test', { config: { action: 'viewSetup', recordType: 'setup', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    const q = parse(AgentTestQuery, request.query)
    const first = setup.tokenFirstUse(q.tokenId)
    if (!first.exists) throw new AppError(404, 'not_found', 'Not found', 'The resource does not exist.')
    reply.hijack()
    const raw = reply.raw
    raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no', 'x-request-id': request.id })
    raw.write('retry: 3000\n\n')
    raw.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`)
    const started = Date.now()
    let closed = false
    const timer = setInterval(() => {
      if (closed) return
      const cur = setup.tokenFirstUse(q.tokenId)
      if (cur.lastUsedAt !== null) {
        raw.write(`event: connected\ndata: ${JSON.stringify({ at: cur.lastUsedAt })}\n\n`)
        return finish()
      }
      if (Date.now() - started >= SSE_MAX_MS) {
        raw.write('event: timeout\ndata: {}\n\n')
        return finish()
      }
      raw.write(': hb\n\n')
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
  })
}
