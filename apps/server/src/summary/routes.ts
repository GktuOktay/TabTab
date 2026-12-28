import type { FastifyInstance } from 'fastify'
import { DecisionNeighborsQuery, QuestionNeighborsQuery, RefsQuery, SummaryQuery } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { KEY, param, principalOf } from '../http/route-util.js'

// WP-18 özet uçları (yalnız okuma). Görünürlük/kapsam `Scope` ile sunucuda.
const CFG = { action: 'readCounters', recordType: 'summary' } as const

export function registerSummaryRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const summary = asAsync(deps.services.summary)
  app.get('/projects/summary', { config: CFG }, async (request) => await summary.projects(principalOf(request), parse(SummaryQuery, request.query).project))
  app.get(`/projects/:id(${KEY})/overview`, { config: CFG }, async (request) => await summary.overview(principalOf(request), param(request)))
  app.get('/cycles/summary', { config: CFG }, async (request) => await summary.windows(principalOf(request), 'cycle', parse(SummaryQuery, request.query).project))
  app.get('/modules/summary', { config: CFG }, async (request) => await summary.windows(principalOf(request), 'module', parse(SummaryQuery, request.query).project))
  app.get('/plan/summary', { config: CFG }, async (request) => await summary.plan(principalOf(request), parse(SummaryQuery, request.query).project))
  app.get(`/questions/:id(${KEY})/neighbors`, { config: CFG }, async (request) => await summary.questionNeighbors(principalOf(request), param(request), parse(QuestionNeighborsQuery, request.query)))
  app.get(`/decisions/:id(${KEY})/neighbors`, { config: CFG }, async (request) => await summary.decisionNeighbors(principalOf(request), param(request), parse(DecisionNeighborsQuery, request.query)))
  app.get('/refs', { config: CFG }, async (request) => await summary.refs(principalOf(request), parse(RefsQuery, request.query).ids))
  app.get(`/deliveries/:id(${KEY})/context`, { config: CFG }, async (request) => await summary.deliveryContext(principalOf(request), param(request)))
}
