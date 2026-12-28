import type { FastifyInstance } from 'fastify'
import { CreateCaptureInput, InitProjectInput } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, writeCtx } from '../http/route-util.js'

// Hızlı yakalama ve proje açılışı (WP-10). Yalnız CEO; müşteri görünümünde yazma zaten yasaktır.

export function registerCaptureRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const capture = asAsync(deps.services.capture)

  app.post('/captures', { config: { action: 'createCapture', recordType: 'capture', idem: 'optional', hiddenInCustomerView: true } }, async (request, reply) => {
    const body = audited(reply, await capture.create(writeCtx(request), parse(CreateCaptureInput, request.body)))
    return reply.code(201).send(body)
  })

  // `POST /projects:init` (Fastify'da iki nokta: `::`). İdempotent: ikinci çağrı eksikleri tamamlar ve 200 döner.
  app.post('/projects::init', { config: { action: 'initProject', recordType: 'project', idem: 'optional' } }, async (request, reply) => {
    const w = await capture.init(writeCtx(request), parse(InitProjectInput, request.body))
    if (w.auditId) reply.header('x-audit-id', w.auditId)
    return reply.code(w.value.created ? 201 : 200).send(w.value)
  })
}
