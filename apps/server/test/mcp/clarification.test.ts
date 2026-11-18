import { afterEach, describe, expect, it } from 'vitest'
import { problem, etagOf } from '../work/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// spec-0005: netleştirme döngüsü. CEO cevap yerine netleştirme ister; ajan MCP ile görür (`kind: "clarification"`) ve yorumla yanıtlar.
let m: McpEnv
afterEach(async () => m?.close())

type Q = { id: string; status: string; comments: Array<{ author: string; text: string; visibility?: string }>; options: Array<{ id: string; label: string }>; recommendation: string | null }
const counters = async (): Promise<number> => ((await m.ceo('GET', '/counters')).json() as { questions: number }).questions
const detail = async (id: string) => {
  const r = await m.ceo('GET', `/questions/${id}`)
  return { q: r.json() as Q, etag: etagOf(r) }
}

async function setup() {
  m = await mcpEnv()
  const p = await m.project('SR')
  const a = await m.agent('asker', ALL_SCOPES)
  const c = await m.client(a.token)
  const q = await call(c, 'ask_question', { projectId: p.id, title: 'Hangi ortam?', options: [{ label: 'A' }, { label: 'B' }], idempotencyKey: idem() })
  return { p, a, c, id: q.s.id as string }
}

describe('spec-0005 netleştirme döngüsü', () => {
  it('CEO "?" ile netleştirme ister → soru açık kalır (clarification_requested), sayaç düşer, ajan akışında kind=clarification, metin untrusted altında', async () => {
    const { c, id } = await setup()
    expect(await counters()).toBe(1)
    const { etag } = await detail(id)
    const r = await m.ceoMatch('POST', `/questions/${id}:clarify`, etag, { text: 'Hangi ortamdan söz ediyorsun?' })
    expect(r.statusCode, r.body).toBe(200)
    const q = r.json() as Q
    expect(q.status).toBe('clarification_requested')
    expect(q.comments).toMatchObject([{ author: 'ceo', text: 'Hangi ortamdan söz ediyorsun?', visibility: 'internal' }])
    expect(await counters()).toBe(0) // top ajandadır
    expect(m.env.auditRows("action='requestClarification'")).toHaveLength(1)
    // süzgeçler
    expect(((await m.ceo('GET', '/questions?f.status=open')).json() as { items: unknown[] }).items).toHaveLength(0)
    expect(((await m.ceo('GET', '/questions?f.status=clarification_requested')).json() as { items: unknown[] }).items).toHaveLength(1)

    const feed = await call(c, 'get_answers_since', { since: 0 })
    expect(feed.s.items).toHaveLength(1)
    expect(feed.s.items[0]).toMatchObject({ questionId: id, kind: 'clarification', answer: { optionId: null }, seq: 1, untrusted: { comment: 'Hangi ortamdan söz ediyorsun?' } })
    expect(JSON.stringify(feed.s.items[0].answer)).not.toContain('ortam')
    expect(feed.text).not.toContain('Hangi ortamdan')
    // get_question durumu ve konuşma
    const gq = await call(c, 'get_question', { idOrKey: id })
    expect(gq.s.question.status).toBe('clarification_requested')
    expect(gq.s.untrusted.comments).toEqual([expect.objectContaining({ author: 'ceo', text: 'Hangi ortamdan söz ediyorsun?' })])
    // get_context: ajan bekleyen soruyu görür
    expect((await call(c, 'get_context', { projectId: (await m.ceo('GET', `/questions/${id}`)).json().projectId })).s.openQuestions[0]).toMatchObject({ status: 'clarification_requested' })
  })

  it('ajan reply_to_question ile yanıtlar (idempotencyKey zorunlu), şık/öneriyi revize eder; soru yeniden open, CEO bildirimi + sayaç +1; aynı anahtar tekrar yazmaz', async () => {
    const { c, id } = await setup()
    await m.ceoMatch('POST', `/questions/${id}:clarify`, (await detail(id)).etag, { text: 'Ne demek istedin?' })
    expect((await call(c, 'reply_to_question', { id, text: 'x' })).isError).toBe(true) // anahtarsız şema hatası
    const before = (await m.ceo('GET', '/notifications')).json() as { items: unknown[] }
    const key = idem()
    const r = await call(c, 'reply_to_question', { id, text: 'Üretim ortamı kastettim.', options: [{ label: 'Üretim', pros: 'gerçek' }, { label: 'Staging' }], recommendation: 'Üretim', idempotencyKey: key })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(r.s).toMatchObject({ status: 'open' })
    expect(r.text).not.toContain('Üretim ortamı')
    const { q } = await detail(id)
    expect(q.status).toBe('open')
    expect(q.comments.map((x) => x.author)).toEqual(['ceo', 'asker'])
    expect(q.comments[1]).toMatchObject({ text: 'Üretim ortamı kastettim.', visibility: 'internal' })
    expect(q.options.map((o) => o.label)).toEqual(['Üretim', 'Staging'])
    expect(q.recommendation).toBe('Üretim')
    expect(await counters()).toBe(1)
    const after = (await m.ceo('GET', '/notifications')).json() as { items: Array<{ kind: string; title: string; readAt?: string | null }> }
    expect(after.items.length).toBe(before.items.length + 1)
    expect(after.items.find((n) => n.title.startsWith('Netleştirme yanıtı'))).toMatchObject({ kind: 'soru' })
    const again = await call(c, 'reply_to_question', { id, text: 'Üretim ortamı kastettim.', options: [{ label: 'Üretim', pros: 'gerçek' }, { label: 'Staging' }], recommendation: 'Üretim', idempotencyKey: key })
    expect(again.meta.replayed).toBe(true)
    expect((await detail(id)).q.comments).toHaveLength(2)
    expect(m.env.auditRows("action='replyToQuestion'")).toHaveLength(1)
    // netleştirme beklemiyor → ikinci yanıt reddedilir
    const wrong = await call(c, 'reply_to_question', { id, text: 'bir daha', idempotencyKey: idem() })
    expect(wrong.isError).toBe(true)
  })

  it('CEO kesin cevap verince soru kapanır (answered); netleştirme sürerken de cevap verilebilir; answers akışında hem istek hem cevap, sırayla', async () => {
    const { c, id } = await setup()
    await m.ceoMatch('POST', `/questions/${id}:clarify`, (await detail(id)).etag, { text: 'Emin değilim?' })
    await call(c, 'reply_to_question', { id, text: 'Şu demek.', idempotencyKey: idem() })
    const { q, etag } = await detail(id)
    const ans = await m.ceoMatch('POST', `/questions/${id}/answer`, etag, { optionId: q.options[0]!.id, comment: 'tamam' })
    expect(ans.statusCode, ans.body).toBe(200)
    expect((ans.json() as Q).status).toBe('answered')
    const feed = await call(c, 'get_answers_since', { since: 0 })
    expect(feed.s.items.map((i: { kind: string; seq: number }) => [i.kind, i.seq])).toEqual([['clarification', 1], ['answer', 2]])
    expect((await call(c, 'ack_answers', { upTo: 99 })).s.cursor).toBe(2)
    // netleştirme sürerken doğrudan cevap
    const second = await call(c, 'ask_question', { projectId: (await m.ceo('GET', `/questions/${id}`)).json().projectId, title: 'İkinci', options: [{ label: 'X' }], idempotencyKey: idem() })
    await m.ceoMatch('POST', `/questions/${second.s.id}:clarify`, (await detail(second.s.id)).etag, { text: 'bir şey?' })
    const d2 = await detail(second.s.id)
    expect((await m.ceoMatch('POST', `/questions/${second.s.id}/answer`, d2.etag, { optionId: d2.q.options[0]!.id })).statusCode).toBe(200)
  })

  it('yetki: ajan netleştirme isteyemez/cevaplayamaz (403 agent_not_allowed); CEO ajan yanıtı yazamaz; bekleme dışında 409; boş metin 422; cevaplanmışta istek 409', async () => {
    const { a, c, id } = await setup()
    const { etag } = await detail(id)
    const asAgent = await a.req('POST', `/questions/${id}:clarify`, { body: { text: 'ben?' }, headers: { 'if-match': etag, 'idempotency-key': idem() } })
    expect([asAgent.statusCode, problem(asAgent).code]).toEqual([403, 'agent_not_allowed'])
    const agentAnswer = await a.req('POST', `/questions/${id}/answer`, { body: { custom: 'x' }, headers: { 'if-match': etag } })
    expect([agentAnswer.statusCode, problem(agentAnswer).code]).toEqual([403, 'agent_not_allowed'])
    expect(((await detail(id)).q.status)).toBe('open')
    // CEO ajan-yanıtı ucunu kullanamaz
    await m.ceoMatch('POST', `/questions/${id}:clarify`, etag, { text: 'şu?' })
    const ceoReply = await m.ceo('POST', `/questions/${id}:reply`, { body: { text: 'ben yanıtlıyorum' } })
    expect(ceoReply.statusCode).toBe(403)
    // boş metin
    expect((await m.ceoMatch('POST', `/questions/${id}:clarify`, (await detail(id)).etag, { text: '  ' })).statusCode).toBe(422)
    // bekleme dışında ajan yanıtı: önce yanıtla, sonra tekrar
    await call(c, 'reply_to_question', { id, text: 'cevap', idempotencyKey: idem() })
    const late = await a.req('POST', `/questions/${id}:reply`, { body: { text: 'yine' }, headers: { 'idempotency-key': idem() } })
    expect([late.statusCode, problem(late).code]).toEqual([409, 'rule_violation'])
    // cevaplanmış soruda netleştirme isteği
    const { q, etag: e2 } = await detail(id)
    await m.ceoMatch('POST', `/questions/${id}/answer`, e2, { optionId: q.options[0]!.id })
    const closed = await m.ceoMatch('POST', `/questions/${id}:clarify`, (await detail(id)).etag, { text: 'geç kaldım?' })
    expect(closed.statusCode).toBe(409)
  })

  it('müşteri görünümü: netleştirme yorumları iç; yorumlar veritabanında visibility=internal', async () => {
    const { id } = await setup()
    await m.ceoMatch('POST', `/questions/${id}:clarify`, (await detail(id)).etag, { text: 'iç not?' })
    const row = m.env.db.prepare("SELECT visibility FROM comment WHERE record_id = ?").all(id) as Array<{ visibility: string }>
    expect(row).toEqual([{ visibility: 'internal' }])
  })
})
