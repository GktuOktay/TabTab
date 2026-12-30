import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, type Json } from '../records/env.js'
import { call, idem, mcpEnv, type McpEnv } from './env.js'

// spec-0042 AC-3..AC-8: soru kuralları her ajan yolunda; kip yalnız CEO'nundur.
let m: McpEnv
afterEach(async () => m?.close())

const CODES = ['recommendation_missing', 'source_missing', 'rollback_missing', 'options_missing', 'question_multiple', 'question_too_long']
const GOOD = { title: 'Örnek soru?', recommendation: 'Birinci', source: 'örnek kaynak', rollbackCost: 'düşük' }
const MARK = 'ISARET7F3'
const LONG = Array.from({ length: 9 }, (_, i) => `satır ${i}`).join('\n')
/** Altı kuralın hepsine uymayan istek. */
const ALL_BAD = { title: `${MARK}? ${MARK}?`, body: `${MARK}\n${LONG}`, kind: 'single' as const }

const setup = async () => {
  m = await mcpEnv()
  const p = await m.project('SR')
  const a = await m.agent('asker', ['read', 'write:issues', 'write:questions', 'write:comments'])
  const c = await m.client(a.token)
  const ask = (over: Record<string, unknown> = {}) => call(c, 'ask_question', { projectId: p.id, idempotencyKey: idem(), ...over })
  return { p, a, c, ask }
}
const mode = async (questionRules: 'warn' | 'reject'): Promise<void> => {
  const r = await m.ceo('PATCH', '/agents/asker', { body: { questionRules } })
  expect(r.statusCode, r.body).toBe(200)
}
const effects = () => ({
  questions: m.count('question'),
  notifications: m.count('notification'),
  created: m.env.auditRows("action='createQuestion' AND result='ok'").length,
})
const denied = () => m.env.auditRows("action='createQuestion' AND result='denied'")
const keyed = () => ({ headers: { 'idempotency-key': idem() } })

describe('spec-0042: warn kipi', () => {
  it('eksik soru açılır, uyarılar sırayla döner; uyan istekte warnings anahtarı yoktur', async () => {
    const { ask } = await setup()
    const bad = await ask(ALL_BAD)
    expect(bad.isError, JSON.stringify(bad.s)).toBe(false)
    expect(bad.s).toMatchObject({ status: 'open', key: 'SR-S1', warnings: CODES })
    const good = await ask(GOOD)
    expect(good.s).toMatchObject({ status: 'open', key: 'SR-S2' })
    expect(Object.keys(good.s).sort()).toEqual(['id', 'key', 'status', 'version'])
    expect(m.count('question')).toBe(2)
  })

  it('tekrar anahtarı ilk yanıtı döndürür: kip reject olsa da yeniden hesaplanmaz', async () => {
    const { p, c } = await setup()
    const input = { projectId: p.id, title: 'Örnek soru?', idempotencyKey: idem() }
    const one = await call(c, 'ask_question', input)
    expect(one.s).toMatchObject({ key: 'SR-S1', status: 'open', version: 1, warnings: ['recommendation_missing', 'source_missing', 'rollback_missing'] })
    expect((await call(c, 'ask_question', input)).s).toEqual(one.s)
    await mode('reject')
    const again = await call(c, 'ask_question', input)
    expect(again.isError).toBe(false)
    expect(again.meta.replayed).toBe(true)
    expect(again.s).toEqual(one.s)
    expect(m.count('question')).toBe(1)
  })

  it('yükseltmeden önce saklanmış (warnings içermeyen) yanıtın tekrarı warnings içermez', async () => {
    const { p, c } = await setup()
    const input = { projectId: p.id, title: 'Örnek soru?', idempotencyKey: idem() }
    await call(c, 'ask_question', input)
    const row = m.env.db.prepare('SELECT response_json AS j FROM idempotency_key WHERE key = ?').get(input.idempotencyKey) as { j: string }
    expect(row.j).toContain('warnings')
    const old = row.j.replace(/,(\\?)"warnings\\?":\[[^\]]*\]/, '')
    expect(old).not.toContain('warnings')
    m.env.db.prepare('UPDATE idempotency_key SET response_json = ? WHERE key = ?').run(old, input.idempotencyKey)
    const again = await call(c, 'ask_question', input)
    expect(again.meta.replayed).toBe(true)
    expect(Object.keys(again.s).sort()).toEqual(['id', 'key', 'status', 'version'])
  })
})

describe('spec-0042: reject kipi', () => {
  it.each([
    ['recommendation_missing', { recommendation: ' ' }],
    ['source_missing', { source: ' ' }],
    ['rollback_missing', { rollbackCost: ' ' }],
    ['options_missing', { kind: 'single' }],
    ['question_multiple', { title: 'ISARET7F3? Diğeri?' }],
    ['question_too_long', { body: 'ISARET7F3\n2\n3\n4\n5\n6\n7\n8\n9' }],
  ])('%s: 422; soru, bildirim, sayaç ve başarılı olay yok; tek denied satırı', async (code, over) => {
    const { p, c, ask } = await setup()
    await mode('reject')
    const before = effects()
    const marked = { title: `${MARK}?`, body: MARK, recommendation: MARK, source: MARK, rollbackCost: MARK, ...over }
    const key = idem()
    const r = await call(c, 'ask_question', { projectId: p.id, idempotencyKey: key, ...marked })
    expect(r.isError).toBe(true)
    expect(r.s).toMatchObject({ status: 422, code: 'validation_failed', title: `Question rules not met: ${code}` })
    expect(JSON.stringify([r.s, r.text])).not.toContain(MARK)
    expect(effects()).toEqual(before)
    const rows = denied()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.reason).toBe('Question rules not met.')
    expect(JSON.parse(rows[0]!.payload_json)).toEqual({ code })
    expect(JSON.stringify(rows)).not.toContain(MARK)
    // Aynı anahtarla düzeltilmiş istek başarılı olur ve ilk numarayı alır.
    const fixed = await ask({ ...GOOD, idempotencyKey: key })
    expect(fixed.isError, JSON.stringify(fixed.s)).toBe(false)
    expect(fixed.s).toMatchObject({ key: 'SR-S1' })
    expect(Object.keys(fixed.s)).not.toContain('warnings')
  })

  it('birden çok ihlal: title tüm kodları sırayla sayar, alt kod ilkidir', async () => {
    const { ask } = await setup()
    await mode('reject')
    const r = await ask(ALL_BAD)
    expect(r.s.title).toBe(`Question rules not met: ${CODES.join(', ')}`)
    expect(JSON.parse(denied()[0]!.payload_json)).toEqual({ code: 'recommendation_missing' })
  })

  it('REST ve sohbetten dönüştürme de 422 alır; CEO sorusu 201; REST başarı yanıtında warnings yok', async () => {
    const { p, a } = await setup()
    const chans = body<{ items: Array<{ id: string; projectId: string | null; kind: string }> }>(await a.req('GET', '/chat/channels')).items
    const ch = chans.find((x) => x.projectId === p.id)!
    const msg = body<Json>(await a.req('POST', `/chat/channels/${ch.id}/messages`, { body: { text: MARK }, ...keyed() }))
    const warn = await a.req('POST', '/questions', { body: { projectId: p.id, title: 'Örnek soru?' }, ...keyed() })
    expect(warn.statusCode, warn.body).toBe(201)
    expect(Object.keys(body<Json>(warn)).sort()).toEqual(['id', 'key'])
    await mode('reject')
    const before = effects()

    const rest = await a.req('POST', '/questions', { body: { projectId: p.id, title: `${MARK}?` }, ...keyed() })
    expect(rest.statusCode, rest.body).toBe(422)
    expect(body<Json>(rest)).toMatchObject({ code: 'validation_failed', subcode: 'recommendation_missing', detail: 'Question rules not met.', title: 'Question rules not met: recommendation_missing, source_missing, rollback_missing' })
    expect(rest.body).not.toContain(MARK)

    const chat = await a.req('POST', `/chat/messages/${String(msg.id)}:convert`, { body: { to: 'question', title: 'Örnek soru?' }, ...keyed() })
    expect(chat.statusCode, chat.body).toBe(422)
    expect(body<Json>(chat).subcode).toBe('recommendation_missing')
    expect(effects()).toEqual(before)
    expect(m.env.auditRows("action='createFromMessage' AND result='ok'")).toEqual([])
    const rows = m.env.auditRows("result='denied'")
    expect(rows).toHaveLength(2)
    expect(JSON.stringify(rows)).not.toContain(MARK)

    const ceo = await m.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Bir? İki?' } })
    expect(ceo.statusCode, ceo.body).toBe(201)
  })

  it('REST: kural reddinden sonra aynı anahtarla düzeltilmiş istek açılır ve tek soru oluşur', async () => {
    const { p, a } = await setup()
    await mode('reject')
    const key = keyed()
    const send = (over: Record<string, unknown>) => a.req('POST', '/questions', { body: { projectId: p.id, ...over }, ...key })
    for (const r of [await send({ title: 'Örnek soru?' }), await send({ title: 'Örnek soru?' })]) {
      expect(r.statusCode, r.body).toBe(422)
      expect(body<Json>(r).subcode).toBe('recommendation_missing')
      expect(r.headers['idempotency-replayed']).toBeUndefined()
    }
    const fixed = await send(GOOD)
    expect(fixed.statusCode, fixed.body).toBe(201)
    const replay = await send(GOOD)
    expect(replay.headers['idempotency-replayed']).toBe('true')
    expect(body<Json>(replay)).toEqual(body<Json>(fixed))
    expect(m.count('question')).toBe(1)
  })

  it('REST: girdi doğrulaması 422 yanıtı anahtarda saklı kalır', async () => {
    const { p, a } = await setup()
    const key = keyed()
    const send = (over: Record<string, unknown>) => a.req('POST', '/questions', { body: { projectId: p.id, ...over }, ...key })
    expect((await send({ ...GOOD, title: '' })).statusCode).toBe(422)
    expect((await send({ ...GOOD, title: '' })).headers['idempotency-replayed']).toBe('true')
    expect(body<Json>(await send(GOOD)).code).toBe('idempotency_mismatch')
  })

  it('sohbetten dönüştürme: kural reddi anahtarda saklanmaz; aynı istek yeniden değerlendirilir ve tek soru açar', async () => {
    const { p, a } = await setup()
    const chans = body<{ items: Array<{ id: string; projectId: string | null }> }>(await a.req('GET', '/chat/channels')).items
    const ch = chans.find((x) => x.projectId === p.id)!
    const msg = body<Json>(await a.req('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'örnek' }, ...keyed() }))
    await mode('reject')
    const key = keyed()
    const send = () => a.req('POST', `/chat/messages/${String(msg.id)}:convert`, { body: { to: 'question', title: 'Örnek soru?' }, ...key })
    expect((await send()).statusCode).toBe(422)
    expect((await send()).headers['idempotency-replayed']).toBeUndefined()
    await mode('warn')
    const ok = await send()
    expect(ok.statusCode, ok.body).toBe(201)
    expect((await send()).headers['idempotency-replayed']).toBe('true')
    expect(m.count('question')).toBe(1)
  })

  it('yalnız recommended gönderilmesi öneri sayılır; yes false de öneridir', async () => {
    const { ask } = await setup()
    await mode('reject')
    const only = { title: 'Örnek soru?', source: 'örnek kaynak', rollbackCost: 'düşük' }
    const pick = await ask({ ...only, options: [{ label: 'A' }, { label: 'B' }], recommended: { options: [0] } })
    expect(pick.isError, JSON.stringify(pick.s)).toBe(false)
    expect(pick.s.warnings).toBeUndefined()
    const no = await ask({ ...only, kind: 'yesno', recommended: { yes: false } })
    expect(no.isError, JSON.stringify(no.s)).toBe(false)
  })

  it('hiç şık seçmeyen recommended öneri sayılmaz', async () => {
    const { ask } = await setup()
    const empty = { title: 'Örnek soru?', source: 'örnek kaynak', rollbackCost: 'düşük', kind: 'multi', spec: { min: 0 }, options: [{ label: 'A' }, { label: 'B' }], recommended: { options: [] } }
    expect((await ask(empty)).s).toMatchObject({ warnings: ['recommendation_missing'] })
    await mode('reject')
    expect((await ask(empty)).isError).toBe(true)
    expect(m.count('question')).toBe(1)
  })

  it('reply_to_question davranışı değişmez: öneriyi boşaltan yanıt kabul edilir', async () => {
    const { c, ask } = await setup()
    await mode('reject')
    const q = await ask(GOOD)
    const got = await m.ceo('GET', `/questions/${String(q.s.id)}`)
    const clar = await m.ceoMatch('POST', `/questions/${String(q.s.id)}:clarify`, etagOf(got), { text: 'açıkla' })
    expect(clar.statusCode, clar.body).toBe(200)
    const reply = await call(c, 'reply_to_question', { id: q.s.id, text: 'tamam', recommendation: ' ', idempotencyKey: idem() })
    expect(reply.isError, JSON.stringify(reply.s)).toBe(false)
  })
})

describe('spec-0042: kip ayarı (yalnız CEO)', () => {
  const changes = () => m.env.auditRows("action='agentQuestionRulesChanged'")
  const agentView = async () => body<Json>(await m.ceo('GET', '/agents/asker'))

  it('CEO değiştirir; eski ve yeni değer denetlenir; yalnız ad göndermek kipi değiştirmez', async () => {
    await setup()
    expect((await agentView()).questionRules).toBe('warn')
    expect(body<Json[]>(await m.ceo('GET', '/agents'))[0]).toMatchObject({ questionRules: 'warn' })
    await mode('reject')
    expect((await agentView()).questionRules).toBe('reject')
    await mode('reject')
    expect(changes()).toHaveLength(1)
    expect(changes()[0]).toMatchObject({ actor_kind: 'ceo', record_type: 'agent', record_id: 'asker', result: 'ok' })
    expect(JSON.parse(changes()[0]!.before as string)).toEqual({ questionRules: 'warn' })
    expect(JSON.parse(changes()[0]!.after as string)).toEqual({ questionRules: 'reject' })
    expect(m.env.auditRows("action='agentRenamed'")).toEqual([])

    expect((await m.ceo('PATCH', '/agents/asker', { body: { displayName: 'Yeni ad' } })).statusCode).toBe(200)
    expect((await agentView()).questionRules).toBe('reject')
    expect(m.env.auditRows("action='agentRenamed'")).toHaveLength(1)
    expect(changes()).toHaveLength(1)
  })

  it('ajan token\'ı 403; geçersiz değer ve boş gövde 422; bilinmeyen ajan 404; MCP aracında kip yok', async () => {
    const { a, c } = await setup()
    for (const r of [await a.req('PATCH', '/agents/asker', { body: { questionRules: 'warn' }, ...keyed() }), await a.req('GET', '/agents/asker')]) {
      expect(r.statusCode, r.body).toBe(403)
      expect(body<Json>(r).code).toBe('agent_not_allowed')
    }
    for (const bad of [{ questionRules: 'off' }, { questionRules: null }, {}]) expect((await m.ceo('PATCH', '/agents/asker', { body: bad })).statusCode).toBe(422)
    expect((await m.ceo('PATCH', '/agents/yok-ajan', { body: { questionRules: 'reject' } })).statusCode).toBe(404)
    expect(JSON.stringify((await c.listTools()).tools)).not.toMatch(/questionRules|question_rules/)
    expect(changes()).toEqual([])
  })
})

describe('spec-0042: rollbackCost', () => {
  it('MCP ve REST: 500 kabul, 501 red; yalnız boşluk null; görünümde döner', async () => {
    const { p, ask } = await setup()
    const view = async (id: unknown) => body<Json>(await m.ceo('GET', `/questions/${String(id)}`))
    const ok = await ask({ ...GOOD, rollbackCost: 'x'.repeat(500) })
    expect((await view(ok.s.id)).rollbackCost).toBe('x'.repeat(500))
    expect((await ask({ ...GOOD, rollbackCost: 'x'.repeat(501) })).isError).toBe(true)
    expect((await view((await ask({ ...GOOD, rollbackCost: '   ' })).s.id)).rollbackCost).toBeNull()
    const rest = (rollbackCost?: string) => m.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Örnek soru?', ...(rollbackCost === undefined ? {} : { rollbackCost }) } })
    expect((await view(body<Json>(await rest('y'.repeat(500))).id)).rollbackCost).toBe('y'.repeat(500))
    expect((await rest('y'.repeat(501))).statusCode).toBe(422)
    expect((await view(body<Json>(await rest()).id)).rollbackCost).toBeNull()
  })

  it('CEO müşteri görünümü: liste ve tekil yanıt rollbackCost taşımaz', async () => {
    const { ask } = await setup()
    const q = await ask({ ...GOOD, rollbackCost: MARK })
    const got = await m.ceo('GET', `/questions/${String(q.s.id)}`)
    expect(got.body).toContain(MARK)
    expect((await m.ceoMatch('PATCH', `/questions/${String(q.s.id)}/visibility`, etagOf(got), { visibility: 'customer' })).statusCode).toBe(200)
    m.env.db.prepare("UPDATE project SET visibility = 'customer'").run()
    expect((await m.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBeLessThan(300)
    const list = body<{ items: Json[] }>(await m.ceo('GET', '/questions'))
    const one = body<Json>(await m.ceo('GET', `/questions/${String(q.s.id)}`))
    expect(list.items.map((x) => x.id)).toEqual([q.s.id])
    for (const view of [list.items[0]!, one]) expect(Object.keys(view)).not.toContain('rollbackCost')
    expect(JSON.stringify([list, one])).not.toContain(MARK)
  })
})
