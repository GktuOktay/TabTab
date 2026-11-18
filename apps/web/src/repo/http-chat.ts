import { ChatChannelList, ChatMessage, ChatMessagePage, ChannelReadResponse } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { succeed, type ChatRepo } from './types'

const enc = encodeURIComponent

/** Sohbet uçları (spec-0002 §6). Gönderme Idempotency-Key ile (istemci her yazmada ekler). */
export function makeChat(c: HttpClient): ChatRepo {
  return {
    async channels() {
      const r = await c.request('GET', '/chat/channels', { schema: ChatChannelList })
      return r.ok ? succeed(r.data) : r
    },
    async messages(channelId, o = {}) {
      const q = [o.before !== undefined ? `before=${o.before}` : '', o.limit !== undefined ? `limit=${o.limit}` : ''].filter(Boolean).join('&')
      const r = await c.request('GET', `/chat/channels/${enc(channelId)}/messages${q ? `?${q}` : ''}`, { schema: ChatMessagePage })
      return r.ok ? succeed(r.data) : r
    },
    async send(channelId, text) {
      const r = await c.request('POST', `/chat/channels/${enc(channelId)}/messages`, { body: { text }, schema: ChatMessage })
      return r.ok ? succeed(r.data) : r
    },
    async markRead(channelId, upTo) {
      const r = await c.request('POST', `/chat/channels/${enc(channelId)}:read`, { body: upTo === undefined ? {} : { upTo }, schema: ChannelReadResponse })
      return r.ok ? succeed(r.data) : r
    },
  }
}
