import { afterEach, describe, expect, it } from 'vitest'
import { body, idemKey, workEnv, type Agent, type WorkEnv } from '../work/env.js'

// KA-36, KA-37 (spec-0002): kanal kapsamı, mesaj gönderme, arındırma, bahis ve bağ çözümü, müşteri görünümü.
let w: WorkEnv
afterEach(async () => w?.close())

type Channel = { id: string; kind: 'project' | 'dm'; projectId: string | null; agentId: string | null; name: string; unread: number; lastSeq: number }
const channels = async (who: Pick<Agent, 'req'> | WorkEnv): Promise<Channel[]> => {
  const r = 'ceo' in who ? await who.ceo('GET', '/chat/channels') : await who.req('GET', '/chat/channels')
  expect(r.statusCode, r.body).toBe(200)
  return body<{ items: Channel[] }>(r).items
}
const post = (a: Agent, channelId: string, text: string, key: string | null = idemKey()) => a.req('POST', `/chat/channels/${channelId}/messages`, { body: { text }, ...(key ? { headers: { 'idempotency-key': key } } : {}) })

describe('KA-36: kanallar ve kapsam', () => {
  it('CEO her proje kanalını ve her ajanın DM kanalını görür; kanallar tembel ve tekil oluşur', async () => {
    w = await workEnv()
    const p1 = await w.project('SR')
    const p2 = await w.project('IA')
    await w.agent('alpha', ['read', 'write:comments'], [p1.id])
    const list = await channels(w)
    expect(list.filter((c) => c.kind === 'project').map((c) => c.projectId).sort()).toEqual([p1.id, p2.id].sort())
    expect(list.filter((c) => c.kind === 'dm').map((c) => c.agentId)).toEqual(['alpha'])
    expect((await channels(w)).map((c) => c.id).sort()).toEqual(list.map((c) => c.id).sort())
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM chat_channel').get()).toEqual({ c: 3 })
  })

  it('CEO yazar; mesajlar seq sırasında, before ile sayfalanır', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    for (let i = 1; i <= 5; i++) {
      const r = await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: `mesaj ${i}` } })
      expect(r.statusCode, r.body).toBe(201)
      expect(body(r)).toMatchObject({ author: 'ceo', seq: expect.any(Number), text: `mesaj ${i}` })
    }
    const page1 = body<{ items: Array<{ seq: number; text: string }>; nextBefore: number | null; lastSeq: number }>(await w.ceo('GET', `/chat/channels/${ch.id}/messages?limit=2`))
    expect(page1.items.map((m) => m.text)).toEqual(['mesaj 4', 'mesaj 5'])
    expect(page1.nextBefore).toBe(page1.items[0]!.seq)
    const page2 = body<{ items: Array<{ text: string }>; nextBefore: number | null }>(await w.ceo('GET', `/chat/channels/${ch.id}/messages?limit=10&before=${page1.nextBefore}`))
    expect(page2.items.map((m) => m.text)).toEqual(['mesaj 1', 'mesaj 2', 'mesaj 3'])
    expect(page2.nextBefore).toBeNull()
    expect(w.env.auditRows("action='sendMessage'")).toHaveLength(5)
  })

  it('ajan yalnız token projelerinin kanalına ve kendi DM\'ine yazar; başkasının DM\'i ve kapsam dışı kanal 404', async () => {
    w = await workEnv()
    const p1 = await w.project('SR')
    const p2 = await w.project('IA')
    const a = await w.agent('alpha', ['read', 'write:comments'], [p1.id])
    await w.agent('beta', ['read', 'write:comments'], ['*'])
    const all = await channels(w)
    const own = await channels(a)
    expect(own.map((c) => c.id).sort()).toEqual([all.find((c) => c.projectId === p1.id)!.id, all.find((c) => c.agentId === 'alpha')!.id].sort())
    expect((await post(a, all.find((c) => c.projectId === p1.id)!.id, 'merhaba')).statusCode).toBe(201)
    expect((await post(a, all.find((c) => c.agentId === 'alpha')!.id, 'dm')).statusCode).toBe(201)
    expect((await post(a, all.find((c) => c.projectId === p2.id)!.id, 'x')).statusCode).toBe(404)
    expect((await post(a, all.find((c) => c.agentId === 'beta')!.id, 'x')).statusCode).toBe(404)
    expect((await a.req('GET', `/chat/channels/${all.find((c) => c.agentId === 'beta')!.id}/messages`)).statusCode).toBe(404)
    // CEO her DM'e yazar ve ajan kendi DM'inde CEO'nun mesajını okur.
    const dm = all.find((c) => c.agentId === 'alpha')!
    expect((await w.ceo('POST', `/chat/channels/${dm.id}/messages`, { body: { text: 'selam alpha' } })).statusCode).toBe(201)
    const read = body<{ items: Array<{ author: string }> }>(await a.req('GET', `/chat/channels/${dm.id}/messages`))
    expect(read.items.map((m) => m.author)).toEqual(['alpha', 'ceo'])
  })

  it('yazma kapsamı yok: read token\'ı 403 scope_missing; Idempotency-Key olmadan ajan yazımı 428; aynı anahtar aynı mesaj', async () => {
    w = await workEnv()
    await w.project('SR')
    const ro = await w.agent('reader', ['read'])
    const wr = await w.agent('writer', ['read', 'write:comments'])
    const dm = (await channels(w)).find((c) => c.agentId === 'writer')!
    const ro1 = (await channels(w)).find((c) => c.agentId === 'reader')!
    expect(body<{ code: string }>(await post(ro, ro1.id, 'x')).code).toBe('scope_missing')
    expect((await post(wr, dm.id, 'x', null)).statusCode).toBe(428)
    const key = idemKey()
    const one = body<{ id: string }>(await post(wr, dm.id, 'bir', key))
    const two = body<{ id: string }>(await post(wr, dm.id, 'bir', key))
    expect(two.id).toBe(one.id)
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM chat_message').get()).toEqual({ c: 1 })
  })

  it('müşteri görünümü: kanal ve mesaj uçları 404, yazma 403 customer_view_readonly; kapatınca geri gelir', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await w.ceo('GET', '/chat/channels')).statusCode).toBe(404)
    expect((await w.ceo('GET', `/chat/channels/${ch.id}/messages`)).statusCode).toBe(404)
    expect((await w.ceo('GET', '/chat/unread')).statusCode).toBe(404)
    expect(body<{ code: string }>(await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'x' } })).code).toBe('customer_view_readonly')
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: false } })).statusCode).toBe(200)
    expect((await w.ceo('GET', '/chat/channels')).statusCode).toBe(200)
  })

  it('sözleşme: strict gövde 422, çok uzun metin 422, boş/gizli-karakter-only metin 422, 4000 sınırı arındırılmış metne uygulanır', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    const send = (b: unknown) => w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: b })
    expect((await send({ text: 'a', extra: 1 })).statusCode).toBe(422)
    expect((await send({ text: '' })).statusCode).toBe(422)
    expect((await send({ text: '\u200B\u202E ' })).statusCode).toBe(422)
    expect((await send({ text: 'x'.repeat(4001) })).statusCode).toBe(422)
    expect((await send({ text: `${'x'.repeat(4000)}\u200B` })).statusCode).toBe(201)
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM chat_message').get()).toEqual({ c: 1 })
  })
})

describe('KA-37: arındırma, bahis, bağ', () => {
  it('HTML etkisiz, gizli karakter çıkar; bahis yalnız kayıtlı ajan; bağ yalnız aynı proje', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const other = await w.project('IA')
    await w.agent('alpha', ['read', 'write:comments'])
    const issue = await w.issue(p.id)
    const otherIssue = await w.issue(other.id)
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    const text = `<script>alert(1)</script> @alpha @ghost bak ${issue.key} ve ${otherIssue.key}, SR-99\u200B`
    const m = body<{ text: string; mentions: string[]; links: Array<{ type: string; id: string; key: string }> }>(await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text } }))
    expect(m.text).toBe(`&lt;script>alert(1)&lt;/script> @alpha @ghost bak ${issue.key} ve ${otherIssue.key}, SR-99`)
    expect(m.mentions).toEqual(['alpha'])
    expect(m.links).toEqual([{ type: 'issue', id: issue.id, key: issue.key }])
    const stored = w.env.db.prepare('SELECT body FROM chat_message').get() as { body: string }
    expect(stored.body).toBe(m.text)
  })

  it('DM\'de bağ çözülmez; soru/karar/beklenen anahtarları çözülür', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await w.agent('alpha', ['read', 'write:comments', 'write:questions'])
    const q = body<{ id: string; key: string }>(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Soru' } }))
    const ex = body<{ id: string; key: string }>(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Beklenen', description: 'd' } }))
    const list = await channels(w)
    const proj = list.find((c) => c.projectId === p.id)!
    const dm = list.find((c) => c.agentId === 'alpha')!
    const inProject = body<{ links: Array<{ type: string }> }>(await w.ceo('POST', `/chat/channels/${proj.id}/messages`, { body: { text: `${q.key} ${ex.key}` } }))
    expect(inProject.links.map((l) => l.type).sort()).toEqual(['expectation', 'question'])
    const inDm = body<{ links: unknown[] }>(await w.ceo('POST', `/chat/channels/${dm.id}/messages`, { body: { text: `${q.key}` } }))
    expect(inDm.links).toEqual([])
  })
})
