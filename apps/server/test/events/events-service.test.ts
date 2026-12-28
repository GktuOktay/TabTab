import { afterEach, describe, expect, it } from 'vitest'
import { visibleToStream, type LiveEvent } from '../../src/events/service.js'
import { asSystem } from '../helpers.js'
import { inTx } from '../audit/helpers.js'
import { body, workEnv, type WorkEnv } from '../work/env.js'

// K-46, KA-39 (servis düzeyi): olaylar işlemle yazılır, COMMIT sonrası dağıtılır, geri alınan işlem olay üretmez.
let w: WorkEnv
afterEach(async () => w?.close())

const collect = (env: WorkEnv): LiveEvent[] => {
  const got: LiveEvent[] = []
  env.env.services.events.subscribe((e) => got.push(e))
  return got
}

describe('olay üretimi ve dağıtımı', () => {
  it('başarılı yazma record.changed + counter üretir; soru ayrıca notification', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const got = collect(w)
    const base = (w.env.db.prepare('SELECT COUNT(*) c FROM event_log').get() as { c: number }).c
    const q = body<{ id: string }>(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Soru' } }))
    const types = got.map((e) => e.type)
    expect(types).toEqual(expect.arrayContaining(['record.changed', 'counter', 'notification']))
    expect(got.find((e) => e.type === 'record.changed')).toMatchObject({ visibility: 'internal', payload: { type: 'question', id: q.id } })
    expect(got.find((e) => e.type === 'counter')).toMatchObject({ visibility: 'customer', payload: {} })
    const n = got.find((e) => e.type === 'notification')!
    expect(n.payload).toMatchObject({ kind: 'soru', urgent: false, projectId: p.id })
    expect(JSON.stringify(got)).not.toContain('Soru') // yük serbest metin taşımaz
    // olay satırları kalıcı
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM event_log').get()).toEqual({ c: base + got.length })
  })

  it('reddedilen/geri alınan işlem olay üretmez; denied denetim olay üretmez', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const got = collect(w)
    const before = w.env.db.prepare('SELECT COUNT(*) c FROM event_log').get()
    expect((await w.ceo('POST', '/questions', { body: { projectId: p.id, title: '   ' } })).statusCode).toBe(422)
    const a = await w.agent('alpha', ['read'])
    got.length = 0
    const mid = w.env.db.prepare('SELECT COUNT(*) c FROM event_log').get()
    expect((await a.req('POST', '/questions', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': 'abcdefgh-1' } })).statusCode).toBe(403)
    expect(got).toEqual([])
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM event_log').get()).toEqual(mid)
    expect(before).toBeDefined()
  })

  it('işlem içinde yazılan olay COMMIT\'ten önce dağıtılmaz; ROLLBACK atar', async () => {
    w = await workEnv()
    const { db, adb, services } = w.env
    const got = collect(w)
    await expect(
      inTx(adb, async () => {
        await services.events.recordAsync({ type: 'counter' })
        expect(got).toHaveLength(0)
        throw new Error('geri al')
      }),
    ).rejects.toThrow('geri al')
    expect(got).toHaveLength(0)
    expect(db.prepare('SELECT COUNT(*) c FROM event_log').get()).toEqual({ c: 0 })
    await inTx(adb, async () => {
      await services.events.recordAsync({ type: 'counter' })
      expect(got).toHaveLength(0)
    })
    expect(got).toHaveLength(1)
  })

  it('since: kayıt sırasıyla oynatır, bilinmeyen id reset, abonelik kapanınca sayaç düşer', async () => {
    w = await workEnv()
    const { services } = w.env
    const a = await asSystem(() => services.events.recordAsync({ type: 'counter' }))
    const b = await asSystem(() => services.events.recordAsync({ type: 'message', payload: { channelId: 'c', projectId: null, seq: 1, author: 'ceo' } }))
    const c = await asSystem(() => services.events.recordAsync({ type: 'counter' }))
    expect((await services.events.since(a.id)).events.map((e) => e.id)).toEqual([b.id, c.id])
    expect(await services.events.since(c.id)).toEqual({ events: [], reset: false })
    expect(await services.events.since('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toEqual({ events: [], reset: true })
    const off = services.events.subscribe(() => undefined)
    expect(services.events.subscriberCount).toBe(1)
    off()
    expect(services.events.subscriberCount).toBe(0)
    expect(await asSystem(() => services.events.purge('2999-01-01T00:00:00.000Z'))).toBe(3)
    expect((await services.events.since(a.id)).reset).toBe(true) // süresi geçmiş
  })

  it('müşteri görünümü yalnız customer olayları görür (K-45)', () => {
    const e = (visibility: 'internal' | 'customer'): LiveEvent => ({ id: 'x', type: 'counter', projectId: null, visibility, payload: {}, createdAt: '' })
    expect(visibleToStream(e('internal'), true)).toBe(false)
    expect(visibleToStream(e('customer'), true)).toBe(true)
    expect(visibleToStream(e('internal'), false)).toBe(true)
  })

  it('sohbet mesajı message olayı üretir (record.changed message değil); okuma imleci kanal olayı', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const ch = body<{ items: Array<{ id: string; projectId: string | null }> }>(await w.ceo('GET', '/chat/channels')).items.find((c) => c.projectId === p.id)!
    const got = collect(w)
    await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'merhaba' } })
    const m = got.find((e) => e.type === 'message')!
    expect(m.payload).toMatchObject({ channelId: ch.id, projectId: p.id, author: 'ceo' })
    expect(m.visibility).toBe('internal')
    expect(got.some((e) => e.type === 'record.changed' && (e.payload as { type: string }).type === 'message')).toBe(false)
    got.length = 0
    await w.ceo('POST', `/chat/channels/${ch.id}:read`, { body: {} })
    expect(got.find((e) => e.type === 'record.changed')!.payload).toEqual({ type: 'channel', id: ch.id })
  })
})
