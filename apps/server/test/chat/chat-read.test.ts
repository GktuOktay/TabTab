import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import type { Principal } from '@tabtab/domain'
import { body, idemKey, workEnv, type Agent, type WorkEnv } from '../work/env.js'

// KA-38: okunmamış sayısı, CEO imleci (:read), ajan imleci (read ≠ ack), bağımsız okuyucular.
let w: WorkEnv
afterEach(async () => w?.close())

const agentP = (id: string): Principal => ({ kind: 'agent', agentId: id, tokenId: 't', scopes: ['read', 'write:comments'], projects: '*', via: 'rest' })
const unread = async () => body<{ totalUnread: number; channels: Array<{ id: string; unread: number }> }>(await w.ceo('GET', '/chat/unread'))
const agentSend = (a: Agent, id: string, text: string) => a.req('POST', `/chat/channels/${id}/messages`, { body: { text }, headers: { 'idempotency-key': idemKey() } })

describe('KA-38: okuma imleci', () => {
  it('okunmamış yalnız karşı tarafın mesajlarıyla artar; :read sıfırlar; imleç geri gitmez', async () => {
    w = await workEnv()
    await w.project('SR')
    const a = await w.agent('alpha', ['read', 'write:comments'])
    const dm = body<{ items: Array<{ id: string; kind: string }> }>(await a.req('GET', '/chat/channels')).items.find((c) => c.kind === 'dm')!
    expect((await unread()).totalUnread).toBe(0)
    await w.ceo('POST', `/chat/channels/${dm.id}/messages`, { body: { text: 'kendi mesajım' } })
    expect((await unread()).totalUnread).toBe(0) // CEO kendi mesajıyla artmaz
    await agentSend(a, dm.id, 'bir')
    await agentSend(a, dm.id, 'iki')
    const u = await unread()
    expect(u.totalUnread).toBe(2)
    expect(u.channels.find((c) => c.id === dm.id)!.unread).toBe(2)
    const msgs = body<{ items: Array<{ seq: number }> }>(await w.ceo('GET', `/chat/channels/${dm.id}/messages`)).items
    const first = msgs[1]!.seq
    const last = msgs[2]!.seq
    expect(body(await w.ceo('POST', `/chat/channels/${dm.id}:read`, { body: { upTo: first } }))).toEqual({ cursor: first, unread: 1 })
    expect(body(await w.ceo('POST', `/chat/channels/${dm.id}:read`, { body: { upTo: 1 } }))).toEqual({ cursor: first, unread: 1 }) // geri gitmez
    expect(body(await w.ceo('POST', `/chat/channels/${dm.id}:read`, { body: { upTo: 9999 } }))).toEqual({ cursor: last, unread: 0 }) // en büyük seq'i aşmaz
    expect((await unread()).totalUnread).toBe(0)
    expect((await w.ceo('POST', `/chat/channels/${dm.id}:read`, { body: {} })).statusCode).toBe(200)
  })

  it('ajan: okuma imleci ilerletmez, ack ilerletir; CEO ve ajan imleçleri bağımsızdır', async () => {
    w = await workEnv()
    await w.project('SR')
    const a = await w.agent('alpha', ['read', 'write:comments'])
    const chat = w.env.services.chat
    const dm = await asSystem(() => chat.resolveChannel(agentP('alpha'), {}))
    await w.ceo('POST', `/chat/channels/${dm.id}/messages`, { body: { text: 'bir' } })
    await w.ceo('POST', `/chat/channels/${dm.id}/messages`, { body: { text: 'iki' } })
    const r1 = await asSystem(() => chat.readMessages(agentP('alpha'), {}, {}))
    expect(r1.items.map((m) => m.text)).toEqual(['bir', 'iki'])
    expect((await asSystem(() => chat.readMessages(agentP('alpha'), {}, {}))).items).toHaveLength(2) // okuma ilerletmedi
    expect((await asSystem(() => chat.readMessages(agentP('alpha'), {}, { since: r1.items[0]!.seq }))).items.map((m) => m.text)).toEqual(['iki'])
    expect((await asSystem(() => chat.advance(agentP('alpha'), dm.id, r1.cursor))).unread).toBe(0)
    expect((await asSystem(() => chat.readMessages(agentP('alpha'), {}, {}))).items).toEqual([])
    expect((await asSystem(() => chat.readMessages(agentP('alpha'), {}, { since: 0 }))).items).toHaveLength(2)
    // CEO'nun kendi mesajları CEO için okunmamış değil; ajanın ack'i CEO imlecine dokunmaz.
    await agentSend(a, dm.id, 'cevap')
    expect((await unread()).totalUnread).toBe(1)
    expect((await asSystem(() => chat.unread(agentP('alpha')))).totalUnread).toBe(0)
  })

  it('proje kanalında başka ajanın mesajı da okunmamış sayılır; ajan kendi mesajını saymaz', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const a = await w.agent('alpha', ['read', 'write:comments'])
    const b = await w.agent('beta', ['read', 'write:comments'])
    const ch = body<{ items: Array<{ id: string; projectId: string | null }> }>(await a.req('GET', '/chat/channels')).items.find((c) => c.projectId === p.id)!
    await agentSend(a, ch.id, 'alpha yazdı')
    await agentSend(b, ch.id, 'beta yazdı')
    expect((await asSystem(() => w.env.services.chat.unread(agentP('alpha')))).channels.find((c) => c.id === ch.id)!.unread).toBe(1)
    expect((await asSystem(() => w.env.services.chat.unread(agentP('beta')))).channels.find((c) => c.id === ch.id)!.unread).toBe(1)
    expect((await unread()).channels.find((c) => c.id === ch.id)!.unread).toBe(2)
  })

  it('ajan CEO imleç ucunu çağıramaz (403 agent_not_allowed)', async () => {
    w = await workEnv()
    await w.project('SR')
    const a = await w.agent('alpha', ['read', 'write:comments'])
    const dm = await asSystem(() => w.env.services.chat.resolveChannel(agentP('alpha'), {}))
    expect(body<{ code: string }>(await a.req('POST', `/chat/channels/${dm.id}:read`, { body: {} })).code).toBe('agent_not_allowed')
  })
})
