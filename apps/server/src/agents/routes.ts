import type { FastifyInstance, FastifyRequest } from 'fastify'
import { CreateAgentRequest, CreateTokenRequest, PauseTokenRequest, RevokeTokenRequest } from '@tabtab/api-contract'
import { z } from 'zod'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { AppError } from '../http/problem.js'
import { ceoOf, ctxOf, parse } from '../http/route-kit.js'
import { SecretIdempotency } from '../idempotency.js'
import { ALL_SCOPES } from './service.js'

// Ajan ve token uçları (spec-0001 §8.2, §10.4; T-10). Hepsi CEO-only ve müşteri görünümünde 404 (§20.7).
// Ajan token'ıyla gelen istek yetki matrisinde `403 agent_not_allowed` + denetim `denied` satırı üretir (KA-11).

const RenameAgentRequest = z.strictObject({ displayName: CreateAgentRequest.shape.displayName })
const hidden = { hiddenInCustomerView: true } as const
const AGENT_ID_RE = '^[a-z][a-z0-9-]{1,39}'
const ULID_RE = '^[0-9A-HJKMNP-TV-Z]{26}'

export function registerAgentRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const agents = asAsync(deps.services.agents)
  const { idempotency } = deps.services

  // Anahtar kapanamazsa sonuç değişmez, anahtar `in_flight` kalır (token yanıtı kaybolmaz).
  const finishKey = async (request: FastifyRequest, key: string, status: number): Promise<void> => {
    try {
      await idempotency.finishAsync('ceo', key, status)
    } catch (err) {
      request.log.error({ err }, 'idempotency finish failed')
    }
  }

  app.get('/agents', { config: { action: 'listAgents', recordType: 'agent', ...hidden } }, async (request) => {
    ceoOf(request)
    return await agents.list()
  })

  /** Token formunun seçenekleri (kapsam listesi); proje listesi B1 T-16'da `projects` ile birleşir. */
  app.get('/agents/scopes', { config: { action: 'listAgents', recordType: 'agent', ...hidden } }, async (request) => {
    ceoOf(request)
    return { scopes: ALL_SCOPES, maxTtlDays: 90 }
  })

  app.post('/agents', { config: { action: 'createAgent', recordType: 'agent', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    const body = parse(CreateAgentRequest, request.body)
    return reply.code(201).send(await agents.create(body, p, ctxOf(request)))
  })

  app.get('/agents/:id', { config: { action: 'listAgents', recordType: 'agent', ...hidden } }, async (request) => {
    ceoOf(request)
    return await agents.get((request.params as { id: string }).id)
  })

  app.patch('/agents/:id', { config: { action: 'updateAgent', recordType: 'agent', ...hidden } }, async (request) => {
    const p = ceoOf(request)
    const { displayName } = parse(RenameAgentRequest, request.body)
    return await agents.rename((request.params as { id: string }).id, displayName, p, ctxOf(request))
  })

  app.delete('/agents/:id', { config: { action: 'deleteAgent', recordType: 'agent', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    await agents.remove((request.params as { id: string }).id, p, ctxOf(request))
    return reply.code(204).send()
  })

  // Rota kaçışı (C-44): `/agents/{id}:pause` Fastify'da `/agents/:id(regex)::pause`. Not: spec §8.1'deki yalın
  // `:id::move` yazımı find-my-way'de `id::move` adlı tek parametre olur (sonek eşleşmez); sonek eşleşmesi ve aynı
  // yolda birden çok eylem için parametrenin regex ile sınırlanması gerekir (T-15 rota testine not).
  app.post(`/agents/:id(${AGENT_ID_RE})::pause`, { config: { action: 'toggleAgentPause', recordType: 'agent', ...hidden } }, async (request) => {
    const p = ceoOf(request)
    return await agents.setPaused((request.params as { id: string }).id, true, p, ctxOf(request))
  })

  app.post(`/agents/:id(${AGENT_ID_RE})::resume`, { config: { action: 'toggleAgentPause', recordType: 'agent', ...hidden } }, async (request) => {
    const p = ceoOf(request)
    return await agents.setPaused((request.params as { id: string }).id, false, p, ctxOf(request))
  })

  /**
   * Token oluşturma (C+W). Düz token yalnız bu yanıtta döner. `Idempotency-Key` verilirse yalnız özet + durum saklanır,
   * yanıt gövdesi saklanmaz; tekrar `409 idempotent_replay_secret` (B-4).
   */
  app.post('/agents/:id/tokens', { config: { action: 'createAgentToken', recordType: 'agent', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id } = request.params as { id: string }
    const body = parse(CreateTokenRequest, request.body)
    const key = request.headers['idempotency-key']
    if (key !== undefined && typeof key !== 'string') throw new AppError(400, 'bad_request', 'Bad request', 'Idempotency-Key is malformed.')
    const principalKey = 'ceo'
    if (key !== undefined) await idempotency.beginAsync(principalKey, key, SecretIdempotency.hashRequest('POST', `/agents/${id}/tokens`, body))
    let out
    try {
      out = await agents.createToken(id, body, p, ctxOf(request))
    } catch (e) {
      if (key !== undefined) await finishKey(request, key, e instanceof AppError ? e.status : 500)
      throw e
    }
    if (key !== undefined) await finishKey(request, key, 201)
    // try dışında: yanıt hatası, oluşmuş tokenın anahtarını silmemeli (F-1).
    return reply.code(201).header('cache-control', 'no-store').send(out)
  })

  app.delete('/agents/:id/tokens/:tokenId', { config: { action: 'revokeAgentToken', recordType: 'agent_token', idParam: 'tokenId', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id, tokenId } = request.params as { id: string; tokenId: string }
    const { reason } = parse(RevokeTokenRequest, request.body)
    await agents.revokeToken(id, tokenId, reason, p, ctxOf(request))
    return reply.code(204).send()
  })

  app.post(`/agents/:id/tokens/:tokenId(${ULID_RE})::pause`, { config: { action: 'pauseAgentToken', recordType: 'agent_token', idParam: 'tokenId', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id, tokenId } = request.params as { id: string; tokenId: string }
    const { reason } = parse(PauseTokenRequest, request.body)
    await agents.pauseToken(id, tokenId, reason, p, ctxOf(request))
    return reply.code(204).send()
  })

  app.post(`/agents/:id/tokens/:tokenId(${ULID_RE})::resume`, { config: { action: 'resumeAgentToken', recordType: 'agent_token', idParam: 'tokenId', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id, tokenId } = request.params as { id: string; tokenId: string }
    await agents.resumeToken(id, tokenId, p, ctxOf(request))
    return reply.code(204).send()
  })
}
