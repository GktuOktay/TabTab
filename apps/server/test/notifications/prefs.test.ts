import { afterEach, describe, expect, it } from 'vitest'
import { NOTIFY_CHANNELS as CONTRACT_CHANNELS } from '@tabtab/api-contract'
import { DEFAULT_NOTIFY_PREFS, NOTIFY_CHANNELS, decideDelivery, inQuietHours, normalizePrefs } from '@tabtab/domain'
import type { NotifyPrefsValue } from '@tabtab/domain'
import { body, idemKey, recEnv, type Json, type RecEnv } from '../records/env.js'

// WP-13 (F-119, F-120, F-87): sunucu tarafı bildirim tercihleri, sessiz saat, proje susturma, bahsedilme, ajan raporu, eylem ipuçları.
let w: RecEnv
afterEach(async () => w?.close())

const idem = () => ({ 'idempotency-key': idemKey() })
const prefs = (over: Partial<NotifyPrefsValue> = {}): NotifyPrefsValue => ({ ...DEFAULT_NOTIFY_PREFS, ...over })
const put = (p: NotifyPrefsValue) => w.ceo('PUT', '/notification-prefs', { body: p })
const rows = (where = '1=1') => w.env.db.prepare(`SELECT kind, channel, urgent, badge, push, browser, record_type FROM notification WHERE ${where} ORDER BY created_at, id`).all() as Json[]
const ask = (a: { req: RecEnv['agent'] extends (...x: never[]) => Promise<infer T> ? T['req'] : never }, projectId: string) =>
  a.req('POST', '/questions', { body: { projectId, title: 'Hangisi?', options: [{ label: 'A', pros: 'a', cons: 'b' }, { label: 'B', pros: 'c', cons: 'd' }] }, headers: idem() })
// Tüm günü kapsayan sessiz saat: test saatinden bağımsız.
const ALL_DAY = { enabled: true, start: '00:00', end: '23:59', timezone: 'UTC' }

describe('decideDelivery (saf kural)', () => {
  it('kanal listesi sözleşme ve domain\'de aynı; bozuk kayıt varsayılanla tamamlanır', () => {
    expect([...CONTRACT_CHANNELS]).toEqual([...NOTIFY_CHANNELS])
    expect(NOTIFY_CHANNELS).not.toContain('sohbet') // sohbet ürün dışı
    expect(normalizePrefs({ channels: { sohbet: { badge: false } } }).channels).not.toHaveProperty('sohbet')
    expect(normalizePrefs(null)).toEqual(DEFAULT_NOTIFY_PREFS)
    expect(normalizePrefs({ quiet: { enabled: true, start: 'x', timezone: 'Mars/Olympus' }, urgentBypass: 'evet' })).toMatchObject({ quiet: { enabled: true, start: '22:00', timezone: 'Europe/Istanbul' }, urgentBypass: true })
  })
  const at = new Date('2026-11-18T22:30:00Z') // Europe/Istanbul 01:30
  it('sessiz saat gece yarısını aşar, saat dilimine göre hesaplanır; devre dışı ya da eşit saat hiç sessiz değildir', () => {
    const q = { enabled: true, start: '22:00', end: '08:00', timezone: 'Europe/Istanbul' }
    expect(inQuietHours(q, at)).toBe(true)
    expect(inQuietHours({ ...q, timezone: 'UTC' }, at)).toBe(true) // 22:30 UTC de aralıkta
    expect(inQuietHours({ ...q, timezone: 'America/New_York' }, at)).toBe(false) // 17:30
    expect(inQuietHours({ ...q, enabled: false }, at)).toBe(false)
    expect(inQuietHours({ ...q, end: '22:00' }, at)).toBe(false)
  })
  it('sessiz saat yalnız tarayıcıyı kapatır; susturma üçünü; acil onay ikisini de aşar (istisna kapalıysa aşmaz)', () => {
    const p = prefs({ quiet: { enabled: true, start: '22:00', end: '08:00', timezone: 'UTC' }, mutedProjects: ['01HZZZZZZZZZZZZZZZZZZZZZZ1'] })
    const ctx = { channel: 'soru', projectId: null, urgentApproval: false, at } as const
    expect(decideDelivery(p, ctx)).toMatchObject({ badge: true, push: true, browser: false, quiet: true })
    expect(decideDelivery(p, { ...ctx, projectId: '01HZZZZZZZZZZZZZZZZZZZZZZ1' })).toMatchObject({ badge: false, push: false, browser: false, muted: true })
    expect(decideDelivery(p, { ...ctx, channel: 'onay', projectId: '01HZZZZZZZZZZZZZZZZZZZZZZ1', urgentApproval: true })).toMatchObject({ badge: true, push: true, browser: true })
    expect(decideDelivery({ ...p, urgentBypass: false }, { ...ctx, channel: 'onay', urgentApproval: true })).toMatchObject({ browser: false })
  })
})

describe('WP-13 tercih ucu', () => {
  it('varsayılan Europe/Istanbul; CEO kaydeder (denetlenir); geçersiz saat dilimi/saat/proje 4xx; ajan 403', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('analyst', ['read', 'write:questions'])
    const g = await w.ceo('GET', '/notification-prefs')
    expect(g.statusCode, g.body).toBe(200)
    expect(body(g)).toMatchObject({ quiet: { enabled: false, timezone: 'Europe/Istanbul' }, urgentBypass: true, mutedProjects: [] })
    const next = prefs({ quiet: { enabled: true, start: '23:00', end: '07:30', timezone: 'Europe/Istanbul' }, mutedProjects: [p.id] })
    const r = await put(next)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.headers['x-audit-id']).toBeTruthy()
    expect(body(await w.ceo('GET', '/notification-prefs'))).toMatchObject({ quiet: { start: '23:00', end: '07:30' }, mutedProjects: [p.id] })
    expect((await put(prefs({ quiet: { ...ALL_DAY, timezone: 'Mars/Olympus' } }))).statusCode).toBe(422)
    expect((await put(prefs({ quiet: { ...ALL_DAY, start: '25:00' } }))).statusCode).toBe(422)
    expect((await put(prefs({ mutedProjects: ['01HZZZZZZZZZZZZZZZZZZZZZZ2'] }))).statusCode).toBeGreaterThanOrEqual(400)
    expect((await a.req('GET', '/notification-prefs')).statusCode).toBe(403)
    expect((await a.req('PUT', '/notification-prefs', { body: next, headers: idem() })).statusCode).toBe(403)
  })
})

describe('WP-13 teslim', () => {
  it('sessiz saat tarayıcı bildirimini bastırır, rozet kalır; SSE olayı browser=false taşır', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('analyst', ['read', 'write:questions'])
    expect((await ask(a, p.id)).statusCode).toBe(201)
    expect(rows("kind='soru'")).toEqual([expect.objectContaining({ badge: 1, push: 1, browser: 1 })])
    await put(prefs({ quiet: ALL_DAY }))
    expect((await ask(a, p.id)).statusCode).toBe(201)
    expect(rows("kind='soru'")[1]).toMatchObject({ badge: 1, push: 1, browser: 0 })
    expect(body(await w.ceo('GET', '/counters')).notifications).toBe(2)
    const ev = w.env.db.prepare("SELECT payload_json AS payload FROM event_log WHERE type='notification' ORDER BY rowid DESC LIMIT 1").get() as { payload: string } | undefined
    if (ev) expect(JSON.parse(ev.payload)).toMatchObject({ channel: 'soru', browser: false })
  })

  it('kanal anahtarları: rozet kapalıysa sayaca girmez (listede kalır); push kapalıysa SSE olayı yok', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('analyst', ['read', 'write:questions'])
    await put(prefs({ channels: { ...DEFAULT_NOTIFY_PREFS.channels, soru: { badge: false, push: false, browser: false } } }))
    expect((await ask(a, p.id)).statusCode).toBe(201)
    expect(rows("kind='soru'")).toEqual([expect.objectContaining({ badge: 0, push: 0, browser: 0 })])
    expect(body(await w.ceo('GET', '/counters')).notifications).toBe(0)
    expect(body(await w.ceo('GET', '/notifications')).total).toBe(1)
  })

  it('susturulan proje: bildirim kaydı kalır ama rozet/SSE/tarayıcı kapalı; diğer proje etkilenmez; acil onay istisnası', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const a = await w.agent('analyst', ['read', 'write:questions', 'write:issues', 'write:approvals'])
    await put(prefs({ mutedProjects: [p.id] }))
    await ask(a, p.id)
    await ask(a, q.id)
    expect(rows("kind='soru'")).toEqual([expect.objectContaining({ badge: 0, push: 0, browser: 0 }), expect.objectContaining({ badge: 1, push: 1, browser: 1 })])
    expect(body(await w.ceo('GET', '/counters')).notifications).toBe(1)
    const appr = { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: false, evidence: [] }
    expect((await a.req('POST', '/approvals', { body: appr, headers: idem() })).statusCode).toBe(201)
    expect(rows("kind='onay'")).toEqual([expect.objectContaining({ urgent: 1, badge: 1, browser: 1 })]) // geri alınamaz acil onay susturmayı aşar
    await put(prefs({ mutedProjects: [p.id], urgentBypass: false }))
    expect((await a.req('POST', '/approvals', { body: appr, headers: idem() })).statusCode).toBe(201)
    expect(rows("kind='onay'")[1]).toMatchObject({ badge: 0, browser: 0 })
  })

  it('acil onay sessiz saatte de tarayıcıya gider (istisna açıkken)', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('analyst', ['read', 'write:issues', 'write:approvals'])
    await put(prefs({ quiet: ALL_DAY }))
    expect((await a.req('POST', '/approvals', { body: { projectId: p.id, type: 'deploy', action: 'x', impact: 'y', reversible: false, evidence: [] }, headers: idem() })).statusCode).toBe(201)
    expect(rows("kind='onay'")).toEqual([expect.objectContaining({ browser: 1 })])
  })
})

describe('WP-13 bahsedilme ve rapor', () => {
  it('ajan metnindeki @ceo bahsedilme bildirimi üretir (gövde sızmaz); bahis yoksa proje kanalında bildirim yok; DM sohbet bildirimi', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('analyst', ['read', 'write:comments'])
    const chs = body<{ items: Array<{ id: string; kind: string }> }>(await a.req('GET', '/chat/channels')).items
    const proj = chs.find((c) => c.kind === 'project')!
    const send = (text: string, id = proj.id) => a.req('POST', `/chat/channels/${id}/messages`, { body: { text }, headers: idem() })
    expect((await send('günaydın, durum iyi')).statusCode).toBe(201)
    expect(rows("channel = 'bahsedilme'")).toEqual([])
    expect((await send('Karar için @ceo bakar mısın? gizli-ayrıntı')).statusCode).toBe(201)
    const m = rows("channel='bahsedilme'")
    expect(m).toEqual([expect.objectContaining({ kind: 'bildirim', badge: 1, push: 1, browser: 1, record_type: 'message' })])
    const list = body<{ items: Json[] }>(await w.ceo('GET', '/notifications')).items.find((n) => n.channel === 'bahsedilme')!
    expect(list).toMatchObject({ kind: 'bildirim', recordType: 'message', projectId: p.id })
    expect(list.title).toContain('analyst')
    expect(JSON.stringify(list)).not.toContain('gizli-ayrıntı')
    expect((await send('e-posta a@ceo.com ve @ceoX değil')).statusCode).toBe(201)
    expect(rows("channel='bahsedilme'")).toHaveLength(1)
    const dm = chs.find((c) => c.kind === 'dm')
    if (dm) {
      expect((await send('selam', dm.id)).statusCode).toBe(201)
      // Sohbet kanalı ürün dışı: DM bildirimi 'bildirim' kanalına düşer, 'sohbet' değeri yazılmaz.
      expect(rows("channel='sohbet'")).toEqual([])
      expect(rows("channel='bildirim'")).toHaveLength(1)
    }
  })

  it('ajan raporu CEO bildirimi olur (kanal ajan_raporu, /raporlar); CEO kendi raporunda bildirim üretmez', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('writer', ['read', 'write:docs'])
    expect((await a.req('POST', '/reports', { body: { projectId: p.id, title: 'Haftalık', body: 'özet' }, headers: idem() })).statusCode).toBe(201)
    expect(rows("channel='ajan_raporu'")).toEqual([expect.objectContaining({ badge: 1, push: 1, record_type: 'report' })])
    const n = body<{ items: Json[] }>(await w.ceo('GET', '/notifications')).items.find((x) => x.channel === 'ajan_raporu')!
    expect(n).toMatchObject({ to: '/raporlar', recordType: 'report' })
    expect((await w.ceo('POST', '/reports', { body: { projectId: p.id, title: 'Kendi', body: 'x' } })).statusCode).toBe(201)
    expect(rows("channel='ajan_raporu'")).toHaveLength(1)
  })
})

describe('WP-13 bildirimden eylem (F-120)', () => {
  it('soru bildirimi şıkları taşır; panelden cevap mevcut uçla gider; cevaplanınca eylem düşer. Onay yalnız "open". Beklenen "complete"', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const a = await w.agent('analyst', ['read', 'write:questions', 'write:issues', 'write:approvals'])
    const q = body(await ask(a, p.id))
    await a.req('POST', '/approvals', { body: { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [] }, headers: idem() })
    const ex = body(await a.req('POST', '/expectations', { body: { projectId: p.id, title: 'Arşiv', description: 'd' }, headers: idem() }))
    const items = body<{ items: Json[] }>(await w.ceo('GET', '/notifications')).items
    const nq = items.find((n) => n.recordId === q.id)!
    expect(nq.actions).toEqual([expect.objectContaining({ type: 'answer', questionId: q.id, options: [expect.objectContaining({ label: 'A' }), expect.objectContaining({ label: 'B' })] }), { type: 'open', to: '/sorular' }])
    const na = items.find((n) => n.kind === 'onay')!
    expect(na.actions).toEqual([{ type: 'open', to: expect.any(String) }]) // asla otomatik onay eylemi yok
    expect(items.find((n) => n.recordId === ex.id)!.actions[0]).toEqual({ type: 'complete', expectationId: ex.id })

    const detail = await w.ceo('GET', `/questions/${q.id}`)
    const optionId = nq.actions[0].options[1].id
    const ans = await w.ceoMatch('POST', `/questions/${q.id}/answer`, detail.headers.etag as string, { optionId })
    expect(ans.statusCode, ans.body).toBe(200)
    const after = body<{ items: Json[] }>(await w.ceo('GET', '/notifications')).items.find((n) => n.recordId === q.id && n.kind === 'soru')!
    expect(after.actions).toEqual([{ type: 'open', to: '/sorular' }])
    expect(after.read).toBe(true)
  })
})
