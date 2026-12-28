import type { FastifyInstance } from 'fastify'
import { GenerateDigestInput } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { ceoOf, parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, writeCtx } from '../http/route-util.js'
import { mapReport } from '../planning/service.js'

// Haftalık CEO özeti uçları. Hepsi yalnız CEO (ajan 403, müşteri görünümünde 404); özet dahili rapordur.

export function registerDigestRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const digest = asAsync(deps.services.digest)

  app.post('/digests::generate', { config: { action: 'generateDigest', recordType: 'report', idem: 'optional', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    const w = await digest.generate(writeCtx(request), parse(GenerateDigestInput, request.body ?? {}))
    const r = audited(reply, w)
    return reply.code(r.created ? 201 : 200).send({ created: r.created, refreshed: r.refreshed, report: mapReport(r.row) })
  })

  app.get('/digests/this-week', { config: { action: 'readDigest', recordType: 'report', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    reply.header('cache-control', 'no-store')
    return await digest.thisWeek()
  })

  app.get(`/digests/:id(${KEY})`, { config: { action: 'readDigest', recordType: 'report', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    reply.header('cache-control', 'no-store')
    const { body, data } = await digest.get(principalOf(request), param(request))
    return { report: body, data }
  })
}
