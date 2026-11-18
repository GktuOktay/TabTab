import type { FastifyInstance } from 'fastify'
import { CreateDiagramMarkInput, CreatePinMessageInput } from '@tabtab/api-contract'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, READ, writeCtx } from '../http/route-util.js'

// WP-6: iğne konuşmaları ve CEO işaretleri. Yetki: mesaj `answerDiagramPin` (CEO ve ajan), işaret `createDiagramMark` (yalnız CEO).
const ULID = '[0-9A-HJKMNP-TV-Z]{26}'

export function registerDiagramExtraRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { diagramExtra: x } = deps.services

  app.get(`/diagrams/:id(${KEY})/pin-threads`, { config: READ('diagram') }, async (request) => x.threads(principalOf(request), param(request)))

  app.post(`/diagrams/:id(${KEY})/pins/:pid(${ULID})/messages`, { config: { action: 'answerDiagramPin', recordType: 'diagram' } }, async (request, reply) => {
    const m = audited(reply, x.addMessage(writeCtx(request), param(request), param(request, 'pid'), parse(CreatePinMessageInput, request.body).text))
    return reply.code(201).send(m)
  })

  app.get(`/diagrams/:id(${KEY})/marks`, { config: READ('diagram') }, async (request) => x.marks(principalOf(request), param(request)))

  app.post(`/diagrams/:id(${KEY})/marks`, { config: { action: 'createDiagramMark', recordType: 'diagram' } }, async (request, reply) => {
    return reply.code(201).send(audited(reply, x.addMark(writeCtx(request), param(request), parse(CreateDiagramMarkInput, request.body))))
  })
}
