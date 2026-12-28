import type { FastifyInstance } from 'fastify'
import { AddPenpotLinkInput, ListPenpotLinksQuery } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, param, principalOf, READ, writeCtx } from '../http/route-util.js'

// Penpot bağlantıları (WP-9). Belirteç hiçbir uçta dönmez; küçük resim kendi origin'imizden, yalnız png/jpeg/webp ve kısıtlı başlıklarla sunulur.

const ULID = '[0-9A-HJKMNP-TV-Z]{26}'

export function registerPenpotRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const penpot = asAsync(deps.services.penpot)

  app.get('/penpot/config', { config: { action: 'viewSetup', recordType: 'penpot', hiddenInCustomerView: true } }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    return await penpot.config()
  })

  app.get('/penpot/links', { config: READ('penpot_link') }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return { items: await penpot.list(principalOf(request), parse(ListPenpotLinksQuery, request.query)) }
  })

  app.post('/penpot/links', { config: { action: 'addPenpotLink', recordType: 'penpot_link', idem: 'optional' } }, async (request, reply) => {
    const v = audited(reply, await penpot.add(writeCtx(request), parse(AddPenpotLinkInput, request.body)))
    return reply.code(201).send(v)
  })

  app.delete(`/penpot/links/:id(${ULID})`, { config: { action: 'removePenpotLink', recordType: 'penpot_link', idem: 'optional' } }, async (request, reply) => {
    audited(reply, await penpot.remove(writeCtx(request), param(request)))
    return reply.code(204).send()
  })

  app.get(`/penpot/links/:id(${ULID})/thumbnail`, { config: { ...READ('penpot_link'), hiddenInCustomerView: true } }, async (request, reply) => {
    const t = await penpot.thumbnail(principalOf(request), param(request))
    return reply
      .header('content-type', t.type)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, max-age=300')
      .send(t.bytes)
  })
}
