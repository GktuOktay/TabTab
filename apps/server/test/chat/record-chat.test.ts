import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body } from '../work/env.js'

// Kayıt sohbeti: kayıt başına tek kanal (al-ya-da-oluştur), kapsam/müşteri görünümü, MCP okuma-yazma, Runner gelen kutusu.
let m: McpEnv
afterEach(async () => m?.close())

type Ch = { id: string; kind: string; projectId: string | null; name: string; unread: number; record?: { type: string; id: string; key: string; title: string } | null }
type Ev = { kind: string; itemKind: string; itemKey: string; itemId: string; untrusted: { text: string } }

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

describe('MCP ve Runner', () => {
  it('CEO yazar → ajan read_messages ile okur, post_message ile yanıtlar; list_channels kayıt anahtarını verir', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const issue = await m.issue(sr.id, { title: 'Giriş ekranı', status: 'todo', assignee: 'dev-a' })
    const ch = body<Ch>(await open('issue', issue.id))
    const sent = await m.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'Şu ekranı bir de koyu temada kontrol eder misin?' }, headers: { 'idempotency-key': idem() } })
    expect(sent.statusCode, sent.body).toBe(201)
    const c = await m.client(a.token)
    const listed = await call(c, 'list_channels')
    expect(listed.isError).toBe(false)
    const rec = (listed.s.items as Array<{ id: string; kind: string; record: { type: string; key: string } | null; unread: number }>).find((x) => x.id === ch.id)!
    expect(rec).toMatchObject({ kind: 'record', record: { type: 'issue', key: issue.key }, unread: 1 })
    const read = await call(c, 'read_messages', { channelId: ch.id })
    expect(read.isError, read.text).toBe(false)
    expect((read.s.items as Array<{ author: string; untrusted: { text: string } }>).map((i) => [i.author, i.untrusted.text])).toEqual([['ceo', 'Şu ekranı bir de koyu temada kontrol eder misin?']])
    const posted = await call(c, 'post_message', { channelId: ch.id, text: 'Baktım, koyu temada kontrast yetersizdi; düzelttim.', idempotencyKey: idem() })
    expect(posted.isError, posted.text).toBe(false)
    const ceoView = body<{ items: Array<{ author: string; text: string }> }>(await m.ceo('GET', `/chat/channels/${ch.id}/messages`)).items
    expect(ceoView.map((x) => x.author)).toEqual(['ceo', 'dev-a'])
    expect(body<{ items: Ch[] }>(await m.ceo('GET', '/chat/channels')).items.find((x) => x.id === ch.id)!.unread).toBe(1)
  })

  it('Runner gelen kutusu: CEO mesajı işin sahibi ajana kayıt anahtarıyla eyleme dönüşür; başka ajana düşmez; onay iletisi düşer', async () => {
    m = await mcpEnv()
    m.env.clock.set('2026-11-18T10:00:00.000Z')
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const b = await m.agent('dev-b', ALL_SCOPES)
    await m.ceo('PATCH', '/runner/settings', { body: { enabled: true, projects: [sr.id] } })
    const issue = await m.issue(sr.id, { title: 'Giriş ekranı', status: 'doing', assignee: 'dev-a' })
    const ch = body<Ch>(await open('issue', issue.id))
    m.env.clock.set('2026-11-18T10:30:00.000Z')
    const send = (text: string) => m.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text }, headers: { 'idempotency-key': idem() } })
    expect((await send('Yaptım')).statusCode).toBe(201)
    expect((await send('Lütfen koyu temayı da kontrol et')).statusCode).toBe(201)
    const inbox = async (who: { req: (m: 'GET', p: string) => Promise<{ json: () => unknown }> }): Promise<Ev[]> =>
      ((await who.req('GET', `/agent/inbox?wait=0&cursor=${encodeURIComponent('2026-11-18T09:00:00.000Z')}`)).json() as { events: Ev[] }).events.filter((e) => e.itemKey === issue.key)
    const ev = await inbox(a)
    expect(ev.map((e) => [e.kind, e.itemKind, e.itemId, e.untrusted.text])).toEqual([['comment', 'issue', issue.id, 'Lütfen koyu temayı da kontrol et']])
    expect(await inbox(b)).toEqual([])
  })
})
