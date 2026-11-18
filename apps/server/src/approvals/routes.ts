import type { FastifyInstance } from 'fastify'
import { CreateApprovalInput, DecideApprovalInput, ListApprovalsQuery } from '@tabtab/api-contract'
import { ifMatchOf, setEtag } from '../core/etag.js'
import { assertCursorShape } from '../core/paging.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, query, READ, writeCtx } from '../http/route-util.js'

// Onaylar (spec-0001 §8.2 "Onay, beklenen, bildirim, denetim"; T-20). `imza` türü elle açılamaz (contract enum + domain).

export function registerApprovalRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { approvals } = deps.services

  app.get('/approvals', { config: READ('approval') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListApprovalsQuery, request.query)
    return approvals.list(principalOf(request), { project: v.project, status: v['f.status'], cursor: v.cursor, limit: v.limit })
  })

  app.get(`/approvals/:id(${KEY})`, { config: READ('approval') }, async (request, reply) => {
    const { row, body } = approvals.get(principalOf(request), param(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post('/approvals', { config: { action: 'requestApproval', recordType: 'approval', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, approvals.create(writeCtx(request), parse(CreateApprovalInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.post(`/approvals/:id(${KEY})/decide`, { config: { action: 'decideApproval', recordType: 'approval', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await approvals.decide(writeCtx(request), param(request), parse(DecideApprovalInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })
}
