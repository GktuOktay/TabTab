import type { FastifyInstance } from 'fastify'
import { AgentKitQuery } from '@tabtab/api-contract'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { KEY, param, principalOf } from '../http/route-util.js'
import { zipStore } from './zip.js'

// Ajan kiti (yalnız CEO): `GET /projects/:id/agent-kit` JSON (ETag), `…/agent-kit.zip` aynı dosyalar zip olarak. Token içermez.
const CFG = { action: 'readAgentKit', recordType: 'project' } as const

export function registerAgentKitRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { agentKit } = deps.services

  app.get(`/projects/:id(${KEY})/agent-kit`, { config: CFG }, async (request, reply) => {
    const kit = agentKit.forCeo(principalOf(request), param(request), parse(AgentKitQuery, request.query).scopes)
    reply.header('etag', kit.etag).header('cache-control', 'private, no-cache')
    if (request.headers['if-none-match'] === kit.etag) return reply.code(304).send()
    return kit
  })

  app.get(`/projects/:id(${KEY})/agent-kit.zip`, { config: CFG }, async (request, reply) => {
    const kit = agentKit.forCeo(principalOf(request), param(request), parse(AgentKitQuery, request.query).scopes)
    const zip = zipStore(kit.files.map((f) => ({ path: `tabtab-ajan-kiti/${f.path}`, content: f.content })))
    return reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="tabtab-ajan-kiti-${kit.project.code}.zip"`)
      .header('cache-control', 'no-store')
      .send(zip)
  })
}
