import { afterEach, describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import { parseEtag } from '@tabtab/api-contract'
import { etagOf } from '../work/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'

// CB-4 (spec 0019): tipli soru, CEO'nun kendi metniyle (custom) de cevaplanır; tipli değer satırı yazılmaz.
let m: McpEnv
afterEach(async () => m?.close())

interface Q {
  id: string
  status: string
  options: Array<{ id: string }>
  answer: { value?: unknown; optionId?: string | null; custom?: string; comment?: string } | null
  draft: unknown
}
const detail = async (id: string) => {
  const r = await m.ceo('GET', `/questions/${id}`)
  return { q: r.json() as Q, etag: etagOf(r) }
}

const KINDS: Array<{ kind: string; extra: Record<string, unknown>; draft: Record<string, unknown> }> = [
  { kind: 'multi', extra: { options: [{ label: 'A' }, { label: 'B' }] }, draft: { kind: 'multi', optionIds: [] } },
  { kind: 'yesno', extra: {}, draft: { kind: 'yesno', value: true } },
  { kind: 'ranking', extra: { options: [{ label: 'A' }, { label: 'B' }] }, draft: { kind: 'ranking', optionIds: [] } },
  { kind: 'number', extra: {}, draft: { kind: 'number', value: 3 } },
  { kind: 'date', extra: {}, draft: { kind: 'date', value: '2026-03-04' } },
  { kind: 'text', extra: {}, draft: { kind: 'text', value: 'taslak' } },
]

async function setup() {
  m = await mcpEnv()
  const p = await m.project('SR')
  const a = await m.agent('asker', ALL_SCOPES)
  const c = await m.client(a.token)
  return { p, a, c }
}

describe('CB-4 tipli soruya kendi cevabım', () => {
  for (const k of KINDS) {
    it(`${k.kind}: custom ile 200; taslak silinir, soru kapanır, denetim satırı, ajan çıktısında answer.value yok`, async () => {
      const { p, c } = await setup()
      const r = await call(c, 'ask_question', { projectId: p.id, title: `Soru ${k.kind}`, kind: k.kind, ...k.extra, idempotencyKey: idem() })
      expect(r.isError, r.text).toBe(false)
      const id = r.s.id as string
      const { q, etag } = await detail(id)
      // taslak: seçenekli türlerde gerçek şık kimlikleriyle
      const draftValue = 'optionIds' in k.draft ? { ...k.draft, optionIds: q.options.map((o) => o.id) } : k.draft
      expect((await m.ceo('PUT', `/questions/${id}/draft`, { body: { value: draftValue, comment: 'yarım' } })).statusCode).toBe(200)
      expect((await detail(id)).q.draft).not.toBeNull()

      const before = m.env.auditRows("action='answerQuestion' AND result='ok'").length
      const ok = await m.ceoMatch('POST', `/questions/${id}/answer`, etag, { custom: 'Kendi cevabım: hiçbiri', comment: 'neden' })
      expect(ok.statusCode, ok.body).toBe(200)
      const a = ok.json() as Q
      expect(a.status).toBe('answered')
      expect(a.answer).toMatchObject({ optionId: null, custom: 'Kendi cevabım: hiçbiri', comment: 'neden' })
      expect(a.answer?.value).toBeUndefined()
      const after = await detail(id)
      expect(after.q.draft).toBeNull()
      expect(((await m.ceo('GET', '/questions?f.status=open')).json() as { items: Array<{ id: string }> }).items.map((i) => i.id)).not.toContain(id)
      expect(m.env.auditRows("action='answerQuestion' AND result='ok'")).toHaveLength(before + 1)

      const feed = await call(c, 'get_answers_since', { since: 0 })
      const item = (feed.s.items as Array<{ questionId: string; answer: { value?: unknown; optionId: string | null }; untrusted: Record<string, unknown> }>).find((i) => i.questionId === id)!
      expect(item.answer.value).toBeUndefined()
      expect(item.answer.optionId).toBeNull()
      expect(item.untrusted).toMatchObject({ custom: 'Kendi cevabım: hiçbiri', comment: 'neden' })
      const gq = await call(c, 'get_question', { idOrKey: id })
      expect(gq.s.answer.value).toBeUndefined()
      expect(gq.s.untrusted.answer).toMatchObject({ custom: 'Kendi cevabım: hiçbiri', comment: 'neden' })

      // kapalı soru 409
      expect((await m.ceoMatch('POST', `/questions/${id}/answer`, etagOf(ok), { custom: 'tekrar' })).statusCode).toBe(409)
      // sonuç karara dönüşür, çökmez
      const dec = await m.ceoMatch('POST', `/questions/${id}:to-decision`, etagOf(ok))
      expect(dec.statusCode, dec.body).toBe(201)
    })
  }

  it('optionId ile ya da boş custom ile 422 use_typed_answer; ajan 403', async () => {
    const { p, a, c } = await setup()
    const r = await call(c, 'ask_question', { projectId: p.id, title: 'Kanallar?', kind: 'multi', options: [{ label: 'A' }, { label: 'B' }], idempotencyKey: idem() })
    const { q, etag } = await detail(r.s.id)
    const withOpt = await m.ceoMatch('POST', `/questions/${r.s.id}/answer`, etag, { optionId: q.options[0]!.id })
    expect(withOpt.statusCode).toBe(422)
    expect(withOpt.body).toContain('use_typed_answer')
    const both = await m.ceoMatch('POST', `/questions/${r.s.id}/answer`, etag, { optionId: q.options[0]!.id, custom: 'x' })
    expect(both.statusCode).toBe(422)
    for (const body of [{}, { custom: '   ' }, { comment: 'yalnız yorum' }]) {
      const res = await m.ceoMatch('POST', `/questions/${r.s.id}/answer`, etag, body)
      expect(res.statusCode, JSON.stringify(body)).toBe(422)
    }
    const agent = await fetch(`${m.url.replace('/mcp', '')}/api/v1/questions/${r.s.id}/answer`, { method: 'POST', headers: { authorization: `Bearer ${a.token}`, 'content-type': 'application/json', 'if-match': '*' }, body: JSON.stringify({ custom: 'x' }) })
    expect(agent.status).toBe(403)
    expect((await detail(r.s.id)).q.status).toBe('open')
  })

  for (const k of KINDS) {
    it(`${k.kind}: boş ya da yalnız boşluk custom HTTP'de 422, soru açık kalır`, async () => {
      const { p, c } = await setup()
      const r = await call(c, 'ask_question', { projectId: p.id, title: `Boş ${k.kind}`, kind: k.kind, ...k.extra, idempotencyKey: idem() })
      expect(r.isError, r.text).toBe(false)
      const { etag } = await detail(r.s.id)
      for (const body of [{ custom: '   ' }, { custom: '\n\t ' }, { custom: '' }, { custom: '  ', comment: 'yalnız yorum' }, {}, { comment: 'yalnız yorum' }]) {
        const res = await m.ceoMatch('POST', `/questions/${r.s.id}/answer`, etag, body)
        expect(res.statusCode, `${k.kind} ${JSON.stringify(body)}`).toBe(422)
      }
      expect((await detail(r.s.id)).q.status).toBe('open')
    })
  }

  // HTTP şeması boş/boşluk custom'ı zaten reddeder (validation_failed); servisteki koruma yalnız doğrudan çağrıda görünür ve ayrı kanıtlanır.
  for (const k of KINDS) {
    it(`${k.kind}: servis katmanı boşluk/boş custom'ı use_typed_answer ile reddeder, soru açık kalır`, async () => {
      const { p, c } = await setup()
      const r = await call(c, 'ask_question', { projectId: p.id, title: `Servis ${k.kind}`, kind: k.kind, ...k.extra, idempotencyKey: idem() })
      expect(r.isError, r.text).toBe(false)
      const { etag } = await detail(r.s.id)
      const match = parseEtag(etag)!
      const ctx = { principal: { kind: 'ceo', sessionId: '', customerView: false } as never, requestId: null }
      for (const input of [{ custom: '   ' }, { custom: '\n\t ' }, { custom: '' }, {}, { comment: 'yalnız yorum' }]) {
        let err: unknown = null
        try {
          await asSystem(() => m.env.services.questions.answer(ctx, r.s.id, input, match))
        } catch (e) {
          err = e
        }
        expect(err, `${k.kind} ${JSON.stringify(input)}`).not.toBeNull()
        expect(JSON.stringify(err) + String((err as Error).message), `${k.kind} ${JSON.stringify(input)}`).toContain('use_typed_answer')
      }
      expect((await detail(r.s.id)).q.status).toBe('open')
    })
  }

  it('MCP açıklamaları: ask_question şıkları options içinde ister; get_answers_since kendi metinli cevabı anlatır', async () => {
    const { c } = await setup()
    const tools = (await c.listTools()).tools
    const ask = tools.find((t) => t.name === 'ask_question')!.description!
    const feed = tools.find((t) => t.name === 'get_answers_since')!.description!
    expect(ask).toContain('Always pass the choices in `options`, never only in the body text; the CEO panel offers only `options`.')
    expect(feed).toContain('answer.value')
    expect(feed).toContain('untrusted.custom')
    expect(feed).toMatch(/own text/i)
  })
})
