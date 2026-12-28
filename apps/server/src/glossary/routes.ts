import type { FastifyInstance } from 'fastify'
import { CreateGlossaryTermInput, GlossaryTermPatch, ListGlossaryQuery } from '@tabtab/api-contract'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, param, principalOf, READ, writeCtx } from '../http/route-util.js'

// Proje sözlüğü (WP-19). Okuma kapsam süzgeçli (müşteri görünümünde boş); ekleme ajan (write:docs) ve CEO; düzenleme/silme yalnız CEO.

const ULID = '[0-9A-HJKMNP-TV-Z]{26}'

export function registerGlossaryRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { glossary } = deps.services

  app.get('/glossary', { config: READ('glossary_term') }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return { items: await glossary.list(principalOf(request), parse(ListGlossaryQuery, request.query)) }
  })

  app.post('/glossary', { config: { action: 'addGlossaryTerm', recordType: 'glossary_term', idem: 'optional' } }, async (request, reply) => {
    return reply.code(201).send(audited(reply, await glossary.add(writeCtx(request), parse(CreateGlossaryTermInput, request.body))))
  })

  app.patch(`/glossary/:id(${ULID})`, { config: { action: 'updateGlossaryTerm', recordType: 'glossary_term' } }, async (request, reply) => {
    return audited(reply, await glossary.patch(writeCtx(request), param(request), parse(GlossaryTermPatch, request.body)))
  })

  app.delete(`/glossary/:id(${ULID})`, { config: { action: 'removeGlossaryTerm', recordType: 'glossary_term' } }, async (request, reply) => {
    audited(reply, await glossary.remove(writeCtx(request), param(request)))
    return reply.code(204).send()
  })
}
