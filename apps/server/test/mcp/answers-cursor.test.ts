import { afterEach, describe, expect, it } from 'vitest'
import { etagOf } from '../work/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// KA-13 (cevap imleci, §20.9 C-3): en az bir kez teslim; okuma imleç yazmaz; ack ile ilerler; geri gitmez.
let m: McpEnv
afterEach(async () => m?.close())

async function answered(p: { id: string }, c: Awaited<ReturnType<McpEnv['client']>>, m: McpEnv, title: string, comment: string) {
  const q = await call(c, 'ask_question', { projectId: p.id, title, options: [{ label: 'A' }, { label: 'B' }], idempotencyKey: idem() })
  const detail = await m.ceo('GET', `/questions/${q.s.id}`)
  const opt = (detail.json() as { options: Array<{ id: string }> }).options[0]!
  const ans = await m.ceoMatch('POST', `/questions/${q.s.id}/answer`, etagOf(detail), { optionId: opt.id, comment })
  expect(ans.statusCode, ans.body).toBe(200)
  return { q, optionId: opt.id }
}

describe('KA-13: get_answers_since / ack_answers', () => {
  it('CEO cevabı since:0 ile gelir; aynı since ikinci kez aynı cevabı verir; ack sonrası since verilmeden boş; ikinci cevap yeni seq', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('asker', ALL_SCOPES)
    const c = await m.client(a.token)
    const { q, optionId } = await answered(p, c, m, 'Soru 1', 'tamam, A olsun')

    const first = await call(c, 'get_answers_since', { since: 0 })
    expect(first.s.items).toHaveLength(1)
    expect(first.s.items[0]).toMatchObject({ questionId: q.s.id, key: q.s.key, answer: { optionId }, seq: 1 })
    expect(first.s.items[0].untrusted.comment).toBe('tamam, A olsun')
    expect(JSON.stringify(first.s.items[0].answer)).not.toContain('tamam')
    expect(first.s.cursor).toBe(1)

    // en az bir kez teslim: okuma imleç yazmadı
    const again = await call(c, 'get_answers_since', { since: 0 })
    expect(again.s).toEqual(first.s)
    expect((await call(c, 'get_answers_since', {})).s.items).toHaveLength(1)

    expect((await call(c, 'ack_answers', { upTo: first.s.cursor })).s.cursor).toBe(1)
    const none = await call(c, 'get_answers_since', {})
    expect(none.s).toEqual({ items: [], cursor: 1 })

    await answered(p, c, m, 'Soru 2', 'ikinci')
    const next = await call(c, 'get_answers_since', {})
    expect(next.s.items.map((i: { seq: number }) => i.seq)).toEqual([2])
    // since açıkça verilirse imleçten bağımsız
    expect((await call(c, 'get_answers_since', { since: 0 })).s.items).toHaveLength(2)
  })

  it('ack geri gitmez, var olan en büyük seq\'i aşmaz; iki paralel okuma ve ack imleci geri almaz; imleç ajana özel', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('asker', ALL_SCOPES)
    const b = await m.agent('second', ALL_SCOPES)
    const c = await m.client(a.token)
    await answered(p, c, m, 'S1', 'x')
    await answered(p, c, m, 'S2', 'y')
    expect((await call(c, 'ack_answers', { upTo: 999 })).s.cursor).toBe(2)
    expect((await call(c, 'ack_answers', { upTo: 1 })).s.cursor).toBe(2)
    const [r1, r2, r3] = await Promise.all([call(c, 'get_answers_since', {}), call(c, 'ack_answers', { upTo: 1 }), call(c, 'get_answers_since', {})])
    expect([r1.s.items, r3.s.items]).toEqual([[], []])
    expect(r2.s.cursor).toBe(2)
    // başka ajanın imleci bağımsız
    const other = await call(await m.client(b.token), 'get_answers_since', {})
    expect(other.s.items).toHaveLength(2)
  })

  it('özel cevap (custom) untrusted altında; get_answers_since read kapsamı ister', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('asker', ALL_SCOPES)
    const c = await m.client(a.token)
    const q = await call(c, 'ask_question', { projectId: p.id, title: 'Özel', idempotencyKey: idem() })
    const detail = await m.ceo('GET', `/questions/${q.s.id}`)
    const ans = await m.ceoMatch('POST', `/questions/${q.s.id}/answer`, etagOf(detail), { custom: 'Hiçbiri, şöyle olsun', comment: 'ek' })
    expect(ans.statusCode, ans.body).toBe(200)
    const r = await call(c, 'get_answers_since', { since: 0 })
    expect(r.s.items[0]).toMatchObject({ answer: { optionId: null }, untrusted: { custom: 'Hiçbiri, şöyle olsun', comment: 'ek' } })
    const w = await m.agent('writeonly', ['write:questions'])
    expect((await call(await m.client(w.token), 'get_answers_since', {})).s.code).toBe('scope_missing')
  })
})
