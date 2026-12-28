import type { FastifyInstance } from 'fastify'
import { SearchQuery } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { principalOf, READ } from '../http/route-util.js'

// GET /search (spec-0003 S-7): görünürlük ve proje kapsamı serviste, Scope ile.
export function registerSearchRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.get('/search', { config: READ('search') }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const v = parse(SearchQuery, request.query)
    return await asAsync(deps.services.search).search(principalOf(request), { q: v.q, project: v.project, type: v.type, status: v.status, from: v.from, to: v.to, sort: v.sort, limit: v.limit, offset: v.offset })
  })
}
