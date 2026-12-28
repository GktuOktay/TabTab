import type { FastifyInstance } from 'fastify'
import { DashboardSummaryQuery } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { principalOf } from '../http/route-util.js'

// Pano özeti: tek istek (sayaçlar + eski-önce kuyruk + proje satırları + son teslimler). Okuma; yazma yok.
export function registerDashboardRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const dashboard = asAsync(deps.services.dashboard)
  app.get('/dashboard/summary', { config: { action: 'readCounters', recordType: 'counter' } }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const v = parse(DashboardSummaryQuery, request.query)
    return await dashboard.summary(principalOf(request), v.project)
  })
}
