import type { FastifyInstance } from 'fastify'
import { CreateApprovalInput, DecideApprovalInput, ListApprovalPoliciesQuery, ListApprovalsQuery, SetApprovalPolicyInput } from '@tabtab/api-contract'
import { isPolicyKind } from '@tabtab/domain'
import { notFound } from '../core/errors.js'
import { ifMatchOf, setEtag } from '../core/etag.js'
import { assertCursorShape } from '../core/paging.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, query, READ, writeCtx } from '../http/route-util.js'

// Onaylar (spec-0001 §8.2 "Onay, beklenen, bildirim, denetim"; T-20). `imza` türü elle açılamaz (contract enum + domain).

export function registerApprovalRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const approvals = asAsync(deps.services.approvals)
  const policies = asAsync(deps.services.policies)

  app.get('/approvals', { config: READ('approval') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListApprovalsQuery, request.query)
    return await approvals.list(principalOf(request), { project: v.project, status: v['f.status'], type: v['f.type'], q: v['f.q'], from: v.from, to: v.to, sort: v.sort, cursor: v.cursor, limit: v.limit })
  })

  // WP-14: onay politikaları. Okuma CEO + ajan (salt okunur); değişiklik yalnız CEO + passkey (yetki matrisi `setApprovalPolicy` C+W).
  app.get('/approval-policies', { config: { action: 'readRecords', recordType: 'approval_policy', hiddenInCustomerView: true } }, async (request) => {
    const v = parse(ListApprovalPoliciesQuery, request.query)
    return await policies.list(principalOf(request), v.project)
  })

  app.put('/approval-policies/:kind', { config: { action: 'setApprovalPolicy', recordType: 'approval_policy', idParam: 'kind', hiddenInCustomerView: true } }, async (request, reply) => {
    const kind = param(request, 'kind')
    if (!isPolicyKind(kind)) throw notFound()
    return audited(reply, await policies.set(writeCtx(request), kind, parse(SetApprovalPolicyInput, request.body)))
  })

  app.get(`/approvals/:id(${KEY})`, { config: READ('approval') }, async (request, reply) => {
    const { row, body } = await approvals.get(principalOf(request), param(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post('/approvals', { config: { action: 'requestApproval', recordType: 'approval', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await approvals.createAsync(writeCtx(request), parse(CreateApprovalInput, request.body)))
    await approvals.settleAuto(row.id)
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
