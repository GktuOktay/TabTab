import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { b3Env, body, EXE, PNG, type B3Env } from '../b3/env.js'
import { idemKey, type Agent } from '../b3/env.js'

// WP-7 (F-33, F-35, F-36, F-38): genel kanal, mesajdan kayıt üretme, bağlantı önizleme, ek dosya, sayfalama.
let w: B3Env
afterEach(async () => w?.close())

type Channel = { id: string; kind: 'project' | 'dm' | 'general'; projectId: string | null; agentId: string | null; name: string }
type Msg = { id: string; seq: number; text: string; links: Array<{ type: string; key: string }>; previews: Array<{ type: string; key: string; title: string; status: string }>; derived: Array<{ type: string; key: string; title: string }>; attachments: Array<{ id: string; name: string; mime: string; sha256: string; url: string }> }

const channels = async (who: B3Env | Agent): Promise<Channel[]> => {
  const r = 'ceo' in who ? await who.ceo('GET', '/chat/channels') : await who.req('GET', '/chat/channels')
  expect(r.statusCode, r.body).toBe(200)
  return body<{ items: Channel[] }>(r).items
}
const send = async (ch: string, text: string, extra: Record<string, unknown> = {}): Promise<Msg> => {
  const r = await w.ceo('POST', `/chat/channels/${ch}/messages`, { body: { text, ...extra } })
  expect(r.statusCode, r.body).toBe(201)
  return body<Msg>(r)
}
const convert = (a: Agent | null, id: string, input: Record<string, unknown>) =>
  a ? a.req('POST', `/chat/messages/${id}:convert`, { body: input, headers: { 'idempotency-key': idemKey() } }) : w.ceo('POST', `/chat/messages/${id}:convert`, { body: input })

describe('genel kanal (F-33)', () => {
  it('CEO genel kanalı görür, yazar; tüm projeli ajan görür, kapsamlı ajan görmez; müşteri görünümü 404', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const wide = await w.agent('wide', ['read', 'write:comments'], ['*'])
    const narrow = await w.agent('narrow', ['read', 'write:comments'], [p.id])
    const gen = (await channels(w)).filter((c) => c.kind === 'general')
    expect(gen).toHaveLength(1)
    expect(gen[0]!.name).toBe('Genel')
    expect((await channels(wide)).some((c) => c.kind === 'general')).toBe(true)
    expect((await channels(narrow)).some((c) => c.kind === 'general')).toBe(false)
    const id = gen[0]!.id
    await send(id, 'herkese merhaba')
    expect((await wide.req('POST', `/chat/channels/${id}/messages`, { body: { text: 'selam' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(201)
    expect((await narrow.req('GET', `/chat/channels/${id}/messages`)).statusCode).toBe(404)
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await w.ceo('GET', `/chat/channels/${id}/messages`)).statusCode).toBe(404)
    expect((await w.ceo('GET', '/chat/channels')).statusCode).toBe(404)
  })

  it('genel kanalda anahtar bağı her projede çözülür; kapsam dışı ajana önizleme düşmez', async () => {
    w = await b3Env()
    const p1 = await w.project('SR')
    const p2 = await w.project('IA')
    const i2 = await w.issue(p2.id, { title: 'Gizli kalmalı' })
    const wide = await w.agent('wide', ['read', 'write:comments'], ['*'])
    const gen = (await channels(w)).find((c) => c.kind === 'general')!
    const m = await send(gen.id, `bakın ${i2.key} ve ${p1.key}-99`)
    expect(m.links.map((l) => l.key)).toEqual([i2.key])
    expect(m.previews).toEqual([expect.objectContaining({ type: 'issue', key: i2.key, title: 'Gizli kalmalı' })])
    const seen = body<{ items: Msg[] }>(await wide.req('GET', `/chat/channels/${gen.id}/messages`)).items[0]!
    expect(seen.previews).toHaveLength(1)
  })
})

describe('bağlantı önizleme (F-36)', () => {
  it('#KEY, spec ve belge anahtarı iç kayıttan önizlenir; dış adres çekilmez, başka proje çözülmez', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const other = await w.project('IA')
    const issue = await w.issue(p.id, { title: 'Giriş ekranı' })
    const doc = (await w.doc(p.id, { title: 'Mimari özet' })) as { key: string }
    const foreign = await w.issue(other.id, { title: 'Başka proje' })
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    const m = await send(ch.id, `#${issue.key} ve ${doc.key} bak, ${foreign.key} değil. https://example.com/x`)
    expect(m.links.map((l) => l.key).sort()).toEqual([doc.key, issue.key].sort())
    expect(m.previews.find((x) => x.key === issue.key)).toMatchObject({ type: 'issue', title: 'Giriş ekranı' })
    expect(m.previews.find((x) => x.key === doc.key)).toMatchObject({ type: 'document', title: 'Mimari özet', status: 'draft' })
    expect(m.previews.some((x) => x.key === foreign.key)).toBe(false)
  })
})

describe('mesajdan kayıt üretme (F-35)', () => {
  it('CEO mesajdan beklenen, iş, belge ve soru açar; mesaja geri bağlanır, denetim yazılır', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    const m = await send(ch.id, 'Giriş sayfasına parola sıfırlama ekleyin\nDetay: e-posta ile')
    const exp = await convert(null, m.id, { to: 'expectation' })
    expect(exp.statusCode, exp.body).toBe(201)
    expect(body(exp).record).toMatchObject({ type: 'expectation', key: 'SR-B1', title: 'Giriş sayfasına parola sıfırlama ekleyin' })
    const iss = await convert(null, m.id, { to: 'issue', title: 'Parola sıfırlama' })
    expect(body(iss).record).toMatchObject({ type: 'issue', title: 'Parola sıfırlama' })
    const doc = await convert(null, m.id, { to: 'document' })
    expect(body(doc).record).toMatchObject({ type: 'document', status: 'draft' })
    const q = await convert(null, m.id, { to: 'question', title: 'Hangisi?', options: [{ label: 'Evet' }, { label: 'Hayır' }] })
    expect(q.statusCode, q.body).toBe(201)
    const qr = body<{ record: { id: string; key: string } }>(q).record
    const row = w.env.db.prepare('SELECT message_id, source FROM question WHERE id = ?').get(qr.id)
    expect(row).toEqual({ message_id: m.id, source: `chat:${m.id}` })

    const page = body<{ items: Msg[] }>(await w.ceo('GET', `/chat/channels/${ch.id}/messages`))
    expect(page.items[0]!.derived.map((d) => d.type).sort()).toEqual(['document', 'expectation', 'issue', 'question'])
    expect(w.env.auditRows("action='createFromMessage'")).toHaveLength(4)
    expect(w.env.auditRows("action='createQuestion'")).toHaveLength(1)
  })

  it('onay isteği: tür/etki zorunlu; onay CEO kararı bekler (otomatik onaylanmaz)', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    const m = await send(ch.id, 'Prod\'a deploy edelim mi?')
    expect((await convert(null, m.id, { to: 'approval', type: 'deploy' })).statusCode).toBe(422)
    const r = await convert(null, m.id, { to: 'approval', type: 'deploy', impact: 'Canlı sürüm değişir', reversible: true })
    expect(r.statusCode, r.body).toBe(201)
    const rec = body<{ record: { id: string; status: string; type: string } }>(r).record
    expect(rec).toMatchObject({ type: 'approval', status: 'pending' })
  })

  it('DM/genel kanalda projectId zorunlu; proje kanalında başka proje 422', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const o = await w.project('IA')
    await w.agent('alpha', ['read', 'write:comments'])
    const list = await channels(w)
    const dm = await send(list.find((c) => c.kind === 'dm')!.id, 'ajana not')
    expect(problem(await convert(null, dm.id, { to: 'expectation' })).status).toBe(422)
    const ok = await convert(null, dm.id, { to: 'expectation', projectId: p.id })
    expect(ok.statusCode, ok.body).toBe(201)
    const pm = await send(list.find((c) => c.projectId === p.id)!.id, 'proje notu')
    expect((await convert(null, pm.id, { to: 'issue', projectId: o.id })).statusCode).toBe(422)
  })

  it('ajan yalnız kendi yetkisiyle üretir: kapsam yoksa 403, proje kapsam dışıysa 404; müşteri görünümü 404', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const o = await w.project('IA')
    const asker = await w.agent('asker', ['read', 'write:comments', 'write:questions'], [p.id])
    const ch = (await channels(asker)).find((c) => c.projectId === p.id)!
    const m = body<Msg>(await asker.req('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'Hangi renk?' }, headers: { 'idempotency-key': idemKey() } }))
    const q = await convert(asker, m.id, { to: 'question', title: 'Renk' })
    expect(q.statusCode, q.body).toBe(201)
    expect(w.env.auditRows("action='createFromMessage'").at(-1)).toMatchObject({ actor_kind: 'agent', actor_id: 'asker' })
    expect(problem(await convert(asker, m.id, { to: 'issue' })).status).toBe(403) // write:issues yok
    expect((await convert(asker, m.id, { to: 'question', projectId: o.id })).statusCode).toBe(422) // proje kanalı başka proje
    // kapsam dışı kanalın mesajı ajana görünmez
    const otherCh = (await channels(w)).find((c) => c.projectId === o.id)!
    const om = await send(otherCh.id, 'gizli')
    expect((await convert(asker, om.id, { to: 'question' })).statusCode).toBe(404)
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await convert(null, m.id, { to: 'expectation' })).statusCode).toBe(403) // müşteri görünümü salt okunur
  })
})

describe('ek dosya (F-38)', () => {
  it('önce /files ile yüklenir, sonra mesaja eklenir; tür ve boyut dosya deposunda reddedilir; başkasının dosyası eklenemez', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    expect((await w.upload('/files', { name: 'virus.exe', data: EXE }, { projectId: p.id })).statusCode).toBe(422)
    expect((await w.upload('/files', { name: 'dev.png', data: Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]) }, { projectId: p.id })).statusCode).toBeGreaterThanOrEqual(413)
    const up = await w.upload('/files', { name: 'ekran.png', data: PNG }, { projectId: p.id })
    expect(up.statusCode, up.body).toBe(201)
    const file = body<{ id: string; sha256: string }>(up)
    const m = await send(ch.id, 'bakın', { attachmentIds: [file.id] })
    expect(m.attachments).toEqual([expect.objectContaining({ id: file.id, name: 'ekran.png', mime: 'image/png', url: `/api/v1/files/${file.sha256}` })])
    const g = await w.ceo('GET', m.attachments[0]!.url.replace('/api/v1', ''))
    expect(g.statusCode).toBe(200)
    // yalnız ek: metin ek adından kurulur
    const only = await send(ch.id, '', { attachmentIds: [file.id] })
    expect(only.text).toBe('Ek: ekran.png')
    // başka projenin kanalına bu dosya eklenemez; uydurma kimlik 422
    const o = await w.project('IA')
    const och = (await channels(w)).find((c) => c.projectId === o.id)!
    expect((await w.ceo('POST', `/chat/channels/${och.id}/messages`, { body: { text: 'x', attachmentIds: [file.id] } })).statusCode).toBe(422)
    expect((await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'x', attachmentIds: ['01HZZZZZZZZZZZZZZZZZZZZZZZ'] } })).statusCode).toBe(422)
    // metin de ek de yok
    expect((await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: ' ' } })).statusCode).toBe(422)
    // başkasının (ajan) yüklediği dosya CEO mesajına eklenemez
    const ag = await w.agent('up', ['read', 'write:docs', 'write:comments'])
    const af = await w.upload('/files', { name: 'ajan.png', data: PNG }, { projectId: p.id }, ag)
    expect(af.statusCode, af.body).toBe(201)
    const bad = await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'x', attachmentIds: [body<{ id: string }>(af).id] } })
    expect(bad.statusCode).toBe(422)
  })
})

describe('eski mesajları yükleme (imleç sayfalama)', () => {
  it('before imleci ile 120 mesaj üç sayfada gelir, kayıpsız ve çiftsiz', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const ch = (await channels(w)).find((c) => c.projectId === p.id)!
    for (let i = 1; i <= 120; i++) await send(ch.id, `m${i}`)
    const seen: string[] = []
    let before: number | null = null
    for (let pages = 0; pages < 5; pages++) {
      const r = body<{ items: Msg[]; nextBefore: number | null }>(await w.ceo('GET', `/chat/channels/${ch.id}/messages?limit=50${before ? `&before=${before}` : ''}`))
      seen.unshift(...r.items.map((m) => m.text))
      before = r.nextBefore
      if (before === null) break
    }
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => `m${i + 1}`))
  })
})
