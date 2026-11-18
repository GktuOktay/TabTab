import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf } from '../work/env.js'
import { call, idem, mcpEnv, type McpEnv } from './env.js'

// WP-7: ajan `ask_question` + `channelId` → soru kartı sohbet kanalında; CEO kartı REST ile cevaplar; ajan cevabı okur.
let m: McpEnv
afterEach(async () => m?.close())

type Msg = { id: string; author: string; text: string; derived: Array<{ type: string; id: string; key: string; title: string; status: string }> }

describe('ask_question + channelId', () => {
  it('mesaj + soru kartı oluşur; CEO cevaplayınca kart cevaplanmış görünür, ajan get_answers_since ile okur', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('asker', ['read', 'write:questions', 'write:comments'])
    const c = await m.client(a.token)
    const chs = (await call(c, 'list_channels')).s.items as Array<{ id: string; kind: string; projectId: string | null }>
    const ch = chs.find((x) => x.projectId === p.id)!

    const r = await call(c, 'ask_question', { projectId: p.id, channelId: ch.id, title: 'Hangi veritabanı?', options: [{ label: 'SQLite' }, { label: 'PG' }], idempotencyKey: idem() })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(r.s).toMatchObject({ status: 'open', key: 'SR-S1', channelId: ch.id })
    expect(r.s.messageId).toBeTruthy()

    const list = body<{ items: Msg[] }>(await m.ceo('GET', `/chat/channels/${ch.id}/messages`)).items
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ author: 'asker', text: 'Soru SR-S1: Hangi veritabanı?' })
    expect(list[0]!.derived).toEqual([expect.objectContaining({ type: 'question', id: r.s.id, key: 'SR-S1', status: 'open' })])

    // ajan okurken mesaj metni untrusted altında
    const read = await call(c, 'read_messages', { projectId: p.id, since: 0 })
    expect(read.s.items[0].untrusted.text).toContain('Hangi veritabanı?')
    expect(read.text).not.toContain('Hangi')

    // CEO soruyu cevaplar (kartın kullandığı uç), kart güncel durumu gösterir
    const detail = await m.ceo('GET', `/questions/${r.s.id}`)
    const q = body<{ options: Array<{ id: string }> }>(detail)
    const ans = await m.ceoMatch('POST', `/questions/${r.s.id}/answer`, etagOf(detail), { optionId: q.options[0]!.id, comment: 'SQLite olsun' })
    expect(ans.statusCode, ans.body).toBe(200)
    const after = body<{ items: Msg[] }>(await m.ceo('GET', `/chat/channels/${ch.id}/messages`)).items
    expect(after[0]!.derived[0]!.status).toBe('answered')
    const got = await call(c, 'get_answers_since', { since: 0 })
    expect(got.s.items).toHaveLength(1)
    expect(got.s.items[0].untrusted.comment).toBe('SQLite olsun')
  })

  it('yetkisiz/uyumsuz kanalda soru da açılmaz: write:comments yok, başka proje kanalı, başkasının DM\'i', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const o = await m.project('IA')
    const a = await m.agent('asker', ['read', 'write:questions'], [p.id])
    await m.agent('other', ['read', 'write:comments'])
    const withC = await m.agent('asker2', ['read', 'write:questions', 'write:comments'], [p.id])
    const chAll = body<{ items: Array<{ id: string; kind: string; projectId: string | null; agentId: string | null }> }>(await m.ceo('GET', '/chat/channels')).items
    const mine = chAll.find((x) => x.projectId === p.id)!
    const c1 = await m.client(a.token)
    const r1 = await call(c1, 'ask_question', { projectId: p.id, channelId: mine.id, title: 'x', idempotencyKey: idem() })
    expect(r1.isError).toBe(true) // write:comments yok
    const c2 = await m.client(withC.token)
    const r2 = await call(c2, 'ask_question', { projectId: p.id, channelId: chAll.find((x) => x.projectId === o.id)!.id, title: 'x', idempotencyKey: idem() })
    expect(r2.isError).toBe(true) // kapsam dışı kanal
    const r3 = await call(c2, 'ask_question', { projectId: p.id, channelId: chAll.find((x) => x.agentId === 'other')!.id, title: 'x', idempotencyKey: idem() })
    expect(r3.isError).toBe(true) // başkasının DM'i
    expect((body<{ items: unknown[] }>(await m.ceo('GET', '/questions'))).items).toHaveLength(0)
  })
})
