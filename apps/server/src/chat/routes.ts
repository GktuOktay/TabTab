import type { FastifyInstance } from 'fastify'
import { ChannelReadInput, ConvertMessageInput, ListMessagesQuery, RecordChannelInput, SendMessageInputX } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, param, principalOf, query, writeCtx } from '../http/route-util.js'

// Sohbet uçları (spec-0002 §6). Yetki api.ts preHandler'ında (`action`); kanal kapsamı ve müşteri görünümü servis katmanında.
const ID = '[0-9A-HJKMNP-TV-Z]{26}'

export function registerChatRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const chat = asAsync(deps.services.chat)

  app.get('/chat/channels', { config: { action: 'readRecords', recordType: 'channel' } }, async (request) => await chat.listChannels(principalOf(request)))

  // Kayıt sohbeti: al-ya-da-oluştur (idempotent). Yetki `sendMessage`; kayıt kapsamı ve müşteri görünümü serviste (404).
  app.post('/chat/record-channels', { config: { action: 'sendMessage', recordType: 'channel' } }, async (request) => await chat.recordChannel(principalOf(request), parse(RecordChannelInput, request.body)))

  app.get('/chat/unread', { config: { action: 'markChannelRead', recordType: 'channel' } }, async (request) => await chat.unread(principalOf(request)))

  app.get(`/chat/channels/:id(${ID})/messages`, { config: { action: 'readRecords', recordType: 'channel' } }, async (request) => {
    const q = parse(ListMessagesQuery, query(request))
    const r = await chat.listMessages(principalOf(request), param(request), q)
    return { items: r.items, nextBefore: r.nextBefore, lastSeq: r.lastSeq }
  })

  app.post(`/chat/channels/:id(${ID})/messages`, { config: { action: 'sendMessage', recordType: 'channel', idem: 'create' } }, async (request, reply) => {
    const body = parse(SendMessageInputX, request.body)
    const m = audited(reply, await chat.send(writeCtx(request), { channelId: param(request) }, body.text, { attachmentIds: body.attachmentIds }))
    return reply.code(201).send(m)
  })

  // Mesajdan kayıt üretme (WP-7): hedef türün yetkisi serviste ayrıca denetlenir; müşteri görünümü sohbeti göremez (404).
  app.post(`/chat/messages/:id(${ID})::convert`, { config: { action: 'sendMessage', recordType: 'message', idem: 'create' } }, async (request, reply) => {
    const body = parse(ConvertMessageInput, request.body)
    const r = audited(reply, await chat.convert(writeCtx(request), param(request), body))
    return reply.code(201).send(r)
  })

  app.post(`/chat/channels/:id(${ID})::read`, { config: { action: 'markChannelRead', recordType: 'channel' } }, async (request) => {
    const body = parse(ChannelReadInput, request.body)
    return await chat.advance(principalOf(request), param(request), body.upTo)
  })
}
