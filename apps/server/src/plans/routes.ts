import type { FastifyInstance } from 'fastify'
import { CreatePlanItemInput, CustomerExportQuery, PlanItemPatch } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, READ, writeCtx } from '../http/route-util.js'
import { EXPORT_CSP, renderCustomerHtml } from './export.js'

// WP-8 plan uçları: iki plan belgesi + müşteri planı kalemleri (yazma yalnız CEO), müşteri özeti ve statik HTML dışa aktarma.
// Özet ve dışa aktarma çağıran kim olursa olsun müşteri kapsamıyla derlenir (iç kayıt sızmaz).

export function registerPlanRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const plans = asAsync(deps.services.plans)

  app.get(`/projects/:id(${KEY})/plans`, { config: READ('plan') }, async (request) => await plans.get(principalOf(request), param(request)))

  app.post(`/projects/:id(${KEY})/plans::ensure`, { config: { action: 'ensurePlans', recordType: 'plan', idem: 'optional' } }, async (request) => await plans.ensure(writeCtx(request), param(request)))

  app.post(`/projects/:id(${KEY})/plans/items`, { config: { action: 'createPlanItem', recordType: 'plan_item', idem: 'optional' } }, async (request, reply) =>
    reply.code(201).send(audited(reply, await plans.createItem(writeCtx(request), param(request), parse(CreatePlanItemInput, request.body)))),
  )

  app.patch(`/plans/items/:id(${KEY})`, { config: { action: 'updatePlanItem', recordType: 'plan_item', idem: 'optional' } }, async (request, reply) =>
    audited(reply, await plans.patchItem(writeCtx(request), param(request), parse(PlanItemPatch, request.body))),
  )

  app.delete(`/plans/items/:id(${KEY})`, { config: { action: 'deletePlanItem', recordType: 'plan_item', idem: 'optional' } }, async (request, reply) => {
    audited(reply, await plans.deleteItem(writeCtx(request), param(request)))
    return reply.code(204).send()
  })

  app.get(`/projects/:id(${KEY})/plans/customer-summary`, { config: READ('plan') }, async (request) => await plans.customerSummary(principalOf(request), param(request)))

  app.get(`/projects/:id(${KEY})/plans/customer-export`, { config: READ('plan') }, async (request, reply) => {
    const q = parse(CustomerExportQuery, request.query)
    const summary = await plans.customerSummary(principalOf(request), param(request))
    reply
      .header('content-type', 'text/html; charset=utf-8')
      .header('content-security-policy', EXPORT_CSP)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
    if (q.download === '1') reply.header('content-disposition', `attachment; filename="musteri-plani-${summary.projectCode.toLowerCase()}.html"`)
    return renderCustomerHtml(summary)
  })
}
