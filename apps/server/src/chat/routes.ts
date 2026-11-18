import type { FastifyInstance } from 'fastify'
import { ChannelReadInput, ListMessagesQuery, SendMessageInput } from '@tabtab/api-contract'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, param, principalOf, query, writeCtx } from '../http/route-util.js'

// Sohbet uçları (spec-0002 §6). Yetki api.ts preHandler'ında (`action`); kanal kapsamı ve müşteri görünümü servis katmanında.
const ID = '[0-9A-HJKMNP-TV-Z]{26}'

export function registerChatRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { chat } = deps.services

  app.get('/chat/channels', { config: { action: 'readRecords', recordType: 'channel' } }, async (request) => chat.listChannels(principalOf(request)))

  app.get('/chat/unread', { config: { action: 'markChannelRead', recordType: 'channel' } }, async (request) => chat.unread(principalOf(request)))

  app.get(`/chat/channels/:id(${ID})/messages`, { config: { action: 'readRecords', recordType: 'channel' } }, async (request) => {
    const q = parse(ListMessagesQuery, query(request))
    const r = chat.listMessages(principalOf(request), param(request), q)
    return { items: r.items, nextBefore: r.nextBefore, lastSeq: r.lastSeq }
  })

  app.post(`/chat/channels/:id(${ID})/messages`, { config: { action: 'sendMessage', recordType: 'channel', idem: 'create' } }, async (request, reply) => {
    const body = parse(SendMessageInput, request.body)
    const m = audited(reply, chat.send(writeCtx(request), { channelId: param(request) }, body.text))
    return reply.code(201).send(m)
  })

  app.post(`/chat/channels/:id(${ID})::read`, { config: { action: 'markChannelRead', recordType: 'channel' } }, async (request) => {
    const body = parse(ChannelReadInput, request.body)
    return chat.advance(principalOf(request), param(request), body.upTo)
  })
}
