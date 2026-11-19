import { ChannelReadResponse, ChatChannelListX, ChatChannelX, ChatMessagePageX, ChatMessageX, ConvertMessageResponse, FileMeta } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { succeed, type ChatRepo } from './types'

const enc = encodeURIComponent

/** Sohbet uçları (spec-0002 §6 + WP-7). Gönderme Idempotency-Key ile (istemci her yazmada ekler). */
export function makeChat(c: HttpClient): ChatRepo {
  return {
    async channels() {
      const r = await c.request('GET', '/chat/channels', { schema: ChatChannelListX })
      return r.ok ? succeed(r.data) : r
    },
    async messages(channelId, o = {}) {
      const q = [o.before !== undefined ? `before=${o.before}` : '', o.limit !== undefined ? `limit=${o.limit}` : ''].filter(Boolean).join('&')
      const r = await c.request('GET', `/chat/channels/${enc(channelId)}/messages${q ? `?${q}` : ''}`, { schema: ChatMessagePageX })
      return r.ok ? succeed(r.data) : r
    },
    async send(channelId, text, attachmentIds) {
      const r = await c.request('POST', `/chat/channels/${enc(channelId)}/messages`, { body: { text, ...(attachmentIds?.length ? { attachmentIds } : {}) }, schema: ChatMessageX })
      return r.ok ? succeed(r.data) : r
    },
    async convert(messageId, input) {
      const r = await c.request('POST', `/chat/messages/${enc(messageId)}:convert`, { body: input, schema: ConvertMessageResponse })
      return r.ok ? succeed(r.data) : r
    },
    async upload(file, projectId) {
      const form = new FormData()
      if (projectId) form.append('projectId', projectId)
      form.append('kind', 'attachment')
      form.append('file', file, file.name)
      const r = await c.request('POST', '/files', { form, schema: FileMeta })
      return r.ok ? succeed({ id: r.data.id, name: r.data.name, mime: r.data.mime, size: r.data.size, sha256: r.data.sha256, url: r.data.url }) : r
    },
    async markRead(channelId, upTo) {
      const r = await c.request('POST', `/chat/channels/${enc(channelId)}:read`, { body: upTo === undefined ? {} : { upTo }, schema: ChannelReadResponse })
      return r.ok ? succeed(r.data) : r
    },
     async recordChannel(recordType, recordId) {
      const r = await c.request('POST', '/chat/record-channels', { body: { recordType, recordId }, schema: ChatChannelX })
      return r.ok ? succeed(r.data) : r
    },
  }
}
