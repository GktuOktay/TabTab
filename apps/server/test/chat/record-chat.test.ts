import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body } from '../work/env.js'

// Kayıt sohbeti: kayıt başına tek kanal (al-ya-da-oluştur), kapsam/müşteri görünümü, MCP okuma-yazma, sohbet araçlarının MCP yüzeyinde olmaması.
let m: McpEnv
afterEach(async () => m?.close())

type Ch = { id: string; kind: string; projectId: string | null; name: string; unread: number; record?: { type: string; id: string; key: string; title: string } | null }

const open = (recordType: string, recordId: string) => m.ceo('POST', '/chat/record-channels', { body: { recordType, recordId } })

describe('POST /chat/record-channels', () => {
  it('al-ya-da-oluştur: ikinci çağrı aynı kanalı döndürür; anahtar ya da kimlikle; listede kayıt bilgisi', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const issue = await m.issue(sr.id, { title: 'Giriş ekranı' })
    const a = await open('issue', issue.id)
    expect(a.statusCode, a.body).toBe(200)
    const ch = body<Ch>(a)
    expect(ch).toMatchObject({ kind: 'record', projectId: sr.id, unread: 0, record: { type: 'issue', id: issue.id, key: issue.key, title: 'Giriş ekranı' } })
    expect(ch.name).toContain(issue.key)
    expect(body<Ch>(await open('issue', issue.key)).id).toBe(ch.id)
    expect(body<Ch>(await open('issue', issue.id)).id).toBe(ch.id)
    const list = body<{ items: Ch[] }>(await m.ceo('GET', '/chat/channels')).items
    expect(list.filter((c) => c.kind === 'record')).toHaveLength(1)
    expect(list.find((c) => c.id === ch.id)!.record).toMatchObject({ key: issue.key })
    // proje kanalı etkilenmez
    expect(list.filter((c) => c.kind === 'project')).toHaveLength(1)
  })

  it('bilinmeyen kayıt 404, geçersiz tür 422; müşteri görünümü 404', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const issue = await m.issue(sr.id, { title: 'X' })
    expect((await open('issue', 'SR-9999')).statusCode).toBe(404)
    expect((await open('spec', issue.id)).statusCode).toBe(404)
    expect((await open('nope', issue.id)).statusCode).toBe(422)
    expect((await m.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect([403, 404]).toContain((await open('issue', issue.id)).statusCode) // müşteri görünümü yazma yetkisini de kaybeder
  })

  it('kapsamlı ajan başka projenin kaydı için kanal açamaz ve kanalı göremez', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const other = await m.issue(tt.id, { title: 'TT işi' })
    const narrow = await m.agent('narrow', ALL_SCOPES, [sr.id])
    const ch = body<Ch>(await open('issue', other.id))
    const r = await narrow.req('POST', '/chat/record-channels', { body: { recordType: 'issue', recordId: other.id }, headers: { 'idempotency-key': idem() } })
    expect(r.statusCode).toBe(404)
    expect((await narrow.req('GET', `/chat/channels/${ch.id}/messages`)).statusCode).toBe(404)
    expect(body<{ items: Ch[] }>(await narrow.req('GET', '/chat/channels')).items.some((c) => c.id === ch.id)).toBe(false)
  })
})

describe('MCP (sohbet ajan yüzeyinde yok)', () => {
  it('sohbet araçları MCP kaydında yoktur; ajan çağıramaz', async () => {
    m = await mcpEnv()
    const a = await m.agent('dev-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const names = (await c.listTools()).tools.map((t) => t.name)
    for (const n of ['list_channels', 'post_message', 'read_messages', 'ack_messages']) {
      expect(names, n).not.toContain(n)
      expect((await call(c, n, {})).isError, n).toBe(true)
    }
  })

})
