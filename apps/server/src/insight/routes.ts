import type { FastifyInstance } from 'fastify'
import { AgentScorecardQuery, DecisionTimelineQuery } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { ceoOf, parse } from '../http/route-kit.js'
import { principalOf, READ } from '../http/route-util.js'

// WP-19: karar zaman çizelgesi (kapsam süzgeçli okuma) ve ajan karnesi (yalnız CEO, müşteri görünümünde 404). Hepsi salt okunur.

export function registerInsightRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const insight = asAsync(deps.services.insight)

  app.get('/decisions/timeline', { config: READ('decision') }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return await insight.timeline(principalOf(request), parse(DecisionTimelineQuery, request.query))
  })

  app.get('/agents/scorecards', { config: { action: 'listAgents', recordType: 'agent', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    reply.header('cache-control', 'no-store')
    return await insight.scorecards(parse(AgentScorecardQuery, request.query).days)
  })
}
