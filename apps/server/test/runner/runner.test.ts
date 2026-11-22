import { afterEach, describe, expect, it } from 'vitest'
import { isAck, parseUsageJson } from '../../src/runner/service.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, idemKey } from '../work/env.js'

// spec-0007 (TabTab Runner): gelen kutusu süzgeci (ajan başına), kill switch, proje listesi, ölçüm yetkisi, özet aracı, metrikler.
let m: McpEnv
afterEach(async () => m?.close())

const T0 = '2026-11-18T10:00:00.000Z'
type Ev = { kind: string; itemKey: string; itemKind: string; untrusted: { text: string; title: string } }
type Inbox = { enabled: boolean; cursor: string; events: Ev[]; sessions: Array<{ itemId: string; summary: string | null; sessionId: string | null }>; usage: { todayTokens: number } }

const enable = (projects: string[], over: Record<string, unknown> = {}) => m.ceo('PATCH', '/runner/settings', { body: { enabled: true, projects, ...over } })
const inbox = async (a: { req: (method: 'GET', path: string) => Promise<{ statusCode: number; json: () => unknown }> }, cursor = '2026-11-18T09:00:00.000Z'): Promise<Inbox> => {
  const r = await a.req('GET', `/agent/inbox?wait=0&cursor=${encodeURIComponent(cursor)}`)
  expect(r.statusCode).toBe(200)
  return r.json() as Inbox
}
const run = (over: Record<string, unknown> = {}) => ({ itemKind: 'issue', itemId: 'x', itemKey: 'SR-1', model: 'sonnet', mode: 'fresh', inputTokens: 100, outputTokens: 50, cacheReadTokens: 800, cacheWriteTokens: 200, durationMs: 1500, outcome: 'done', ...over })

describe('süzgeç yardımcıları', () => {
  it('onay iletileri eyleme dönüşmez', () => {
    for (const t of ['Yaptım', 'yaptım.', 'Tamam!', '@dev-a tamam', 'ok', '👍', 'Teşekkürler', '  ']) expect(isAck(t), t).toBe(true)
    for (const t of ['Yaptım ama testler kırık, bakar mısın?', 'Lütfen X ekle', 'ok ama hangi sürüm?']) expect(isAck(t), t).toBe(false)
  })
  it('usage JSON: tam çıktı, yalnız usage nesnesi ve dizi; geçersiz null', () => {
    const u = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }
    expect(parseUsageJson(JSON.stringify({ result: 'x', usage: u }))).toEqual({ i: 10, o: 5, r: 100, w: 20 })
    expect(parseUsageJson(JSON.stringify(u))).toEqual({ i: 10, o: 5, r: 100, w: 20 })
    expect(parseUsageJson(JSON.stringify([{ usage: u }, { usage: u }]))).toEqual({ i: 20, o: 10, r: 200, w: 40 })
    expect(parseUsageJson('{"foo":1}')).toBeNull()
    expect(parseUsageJson('not json')).toBeNull()
  })
})

describe('GET /agent/inbox', () => {
  it('kill switch varsayılan KAPALI: olay dönmez; açılınca yalnız listedeki projeler', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const a = await m.agent('dev-a', ALL_SCOPES)
    m.env.clock.set('2026-11-18T10:05:00.000Z')
    await m.issue(sr.id, { title: 'SR işi', status: 'todo' })
    await m.issue(tt.id, { title: 'TT işi', status: 'todo' })
    expect(await m.ceo('GET', '/runner/settings').then((r) => body(r))).toMatchObject({ enabled: false, projects: [], debounceMinutes: 10, cacheTtlMinutes: 55, workerModel: 'sonnet', triageModel: 'haiku' })
    const off = await inbox(a)
    expect(off).toMatchObject({ enabled: false, events: [] })
    expect((await enable([sr.id])).statusCode).toBe(200)
    const on = await inbox(a)
    expect(on.events.map((e) => [e.kind, e.itemKey])).toEqual([['issue_available', expect.stringMatching(/^SR-/)]])
    expect(on.events[0]!.untrusted.title).toBe('SR işi')
    // imleç ilerler; aynı imleçle ikinci çağrı boş
    expect((await inbox(a, on.cursor)).events).toEqual([])
    // kapatınca tekrar boş
    await m.ceo('PATCH', '/runner/settings', { body: { enabled: false } })
    expect((await inbox(a)).events).toEqual([])
    expect(m.env.auditRows("action='setRunnerSettings'").length).toBe(2)
  })

  it('ajan başına süzülür: soru cevabı yalnız soran ajana; kilitli iş "available" olmaz; atanan iş "assigned"', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const b = await m.agent('dev-b', ALL_SCOPES)
    await enable([sr.id])
    const q = body<{ id: string }>(await a.req('POST', '/questions', { body: { projectId: sr.id, title: 'Hangi veritabanı?', body: 'x', options: [{ label: 'SQLite', pros: 'a', cons: 'b' }, { label: 'PG', pros: 'a', cons: 'b' }] }, headers: { 'idempotency-key': idemKey() } }))
    const detail = await m.ceo('GET', `/questions/${q.id}`)
    const opts = body<{ options: Array<{ id: string }> }>(detail).options
    m.env.clock.set('2026-11-18T11:00:00.000Z')
    const ans = await m.ceoMatch('POST', `/questions/${q.id}/answer`, detail.headers.etag as string, { optionId: opts[0]!.id, comment: 'SQLite' })
    expect(ans.statusCode, ans.body).toBe(200)
    const assigned = await m.issue(sr.id, { title: 'Atanmış', status: 'todo', assignee: 'dev-a' })
    const claimed = await m.issue(sr.id, { title: 'Kilitli', status: 'todo' })
    const ca = await m.client(a.token)
    expect((await call(ca, 'claim_issue', { issue: claimed.key })).isError).toBe(false)

    const ea = (await inbox(a)).events
    expect(ea.map((e) => `${e.kind}:${e.itemKey}`).sort()).toEqual([`issue_assigned:${assigned.key}`, 'question_answered:' + (await m.ceo('GET', `/questions/${q.id}`).then((r) => body<{ key: string }>(r).key))].sort())
    const eb = (await inbox(b)).events
    // b: soru onun değil; atanmış iş başkasına; kilitli iş yok → yalnız "atanmamış" olanlar (hiçbiri)
    expect(eb.map((e) => e.kind)).toEqual([])
  })

  it('yorumlar: "Tamam" gibi iletiler düşer; eyleme dönüşen CEO yorumu comment olayı olur; sohbet olayı yoktur', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    await enable([sr.id])
    m.env.clock.set('2026-11-18T10:30:00.000Z')
    // yorum: iş ajana atanmış, CEO yorumu; "Tamam" düşer
    const issue = await m.issue(sr.id, { title: 'Yorumlu', status: 'doing', assignee: 'dev-a' })
    for (const text of ['Tamam', 'Şu testi de çalıştır']) m.env.db.prepare("INSERT INTO comment (id, record_type, record_id, author, text, at, visibility) VALUES (?, 'issue', ?, 'ceo', ?, ?, 'internal')").run(`c-${text.length}`, issue.id, text, '2026-11-18T10:40:00.000Z')
    const ev2 = (await inbox(a, '2026-11-18T10:35:00.000Z')).events
    expect(ev2.map((e) => [e.kind, e.untrusted.text])).toEqual([['comment', 'Şu testi de çalıştır']])
  })

  it('soruda CEO netleştirmesi clarification_requested olayıdır (metin = CEO yorumu); ayrıca comment olayı üretmez; yanıtlanınca olay yok', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    await enable([sr.id])
    const q = body<{ id: string; key: string }>(await a.req('POST', '/questions', { body: { projectId: sr.id, title: 'Hangi ortam?', body: 'x', options: [{ label: 'A', pros: 'a', cons: 'b' }, { label: 'B', pros: 'a', cons: 'b' }] }, headers: { 'idempotency-key': idemKey() } }))
    m.env.clock.set('2026-11-18T10:10:00.000Z')
    const det = await m.ceo('GET', `/questions/${q.id}`)
    const r = await m.ceoMatch('POST', `/questions/${q.id}:clarify`, det.headers.etag as string, { text: 'Hangi ortamdan söz ediyorsun?' })
    expect(r.statusCode, r.body).toBe(200)
    const ev = (await inbox(a, '2026-11-18T10:05:00.000Z')).events
    expect(ev.map((e) => [e.kind, e.itemKind, e.itemKey, e.untrusted.text])).toEqual([['clarification_requested', 'question', q.key, 'Hangi ortamdan söz ediyorsun?']])
    // başka ajana düşmez
    const b = await m.agent('dev-b', ALL_SCOPES)
    expect((await inbox(b, '2026-11-18T10:05:00.000Z')).events).toEqual([])
  })

  it('yalnız ajan token\'ı: CEO oturumu 403; token kapsamı proje süzgecini aşamaz', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const narrow = await m.agent('narrow', ALL_SCOPES, ['SR'])
    await enable([sr.id, tt.id])
    m.env.clock.set('2026-11-18T10:05:00.000Z')
    await m.issue(sr.id, { title: 'SR', status: 'todo' })
    await m.issue(tt.id, { title: 'TT', status: 'todo' })
    expect((await m.ceo('GET', '/agent/inbox?wait=0')).statusCode).toBe(403)
    expect((await inbox(narrow)).events.map((e) => e.itemKey.split('-')[0])).toEqual(['SR'])
  })

  it('long-poll: bekleyen çağrı yeni olayla hemen döner; olay yoksa süre dolunca boş', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    await enable([sr.id])
    const pending = a.req('GET', `/agent/inbox?wait=5&cursor=${encodeURIComponent(T0)}`)
    await new Promise((r) => setTimeout(r, 300))
    m.env.clock.set('2026-11-18T10:00:30.000Z')
    await m.issue(sr.id, { title: 'Geç geldi', status: 'todo' })
    const t = Date.now()
    const r = await pending
    expect(Date.now() - t).toBeLessThan(3500)
    expect((r.json() as Inbox).events.map((e) => e.kind)).toEqual(['issue_available'])
    const t2 = Date.now()
    const empty = await a.req('GET', `/agent/inbox?wait=1&cursor=${encodeURIComponent('2026-11-18T10:00:30.000Z')}`)
    expect(Date.now() - t2).toBeGreaterThanOrEqual(900)
    expect((empty.json() as Inbox).events).toEqual([])
  })
})

describe('POST /agent/runner-runs ve metrikler', () => {
  it('yetki: yalnız ajan; CEO ve token\'sız reddedilir; kapsam dışı proje 404; /runner/* ajana 403', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const a = await m.agent('narrow', ['read'], ['SR'])
    const issue = await m.issue(sr.id, { title: 'x', status: 'todo' })
    const other = await m.issue(tt.id, { title: 'y', status: 'todo' })
    expect((await m.ceo('POST', '/agent/runner-runs', { body: run({ itemId: issue.id }) })).statusCode).toBe(403)
    expect((await m.env.req('POST', '/agent/runner-runs', { body: run() })).statusCode).toBe(401)
    expect((await a.req('POST', '/agent/runner-runs', { body: run({ itemId: other.id }) })).statusCode).toBe(404)
    expect((await a.req('POST', '/agent/runner-runs', { body: { ...run({ itemId: issue.id }), inputTokens: -1 } })).statusCode).toBe(422)
    const ok = await a.req('POST', '/agent/runner-runs', { body: run({ itemId: issue.id, itemKey: issue.key, sessionId: 'sess-1', transcriptTokens: 4321 }) })
    expect(ok.statusCode, ok.body).toBe(201)
    expect(body(ok)).toMatchObject({ projectId: sr.id, mode: 'fresh' })
    for (const [method, path] of [['GET', '/runner/settings'], ['PATCH', '/runner/settings'], ['GET', '/runner/metrics'], ['POST', '/runner/baseline']] as const) {
      expect((await a.req(method, path, { body: { enabled: true } })).statusCode, path).toBe(403)
    }
  })

  it('oturum eşlemesi + save_work_summary; özet gelen kutusunda oturumla döner; başkasının işine yazamaz', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const a = await m.agent('dev-a', ALL_SCOPES, ['SR'])
    await enable([sr.id])
    const issue = await m.issue(sr.id, { title: 'x', status: 'todo', assignee: 'dev-a' })
    const foreign = await m.issue(tt.id, { title: 'y', status: 'todo' })
    const ca = await m.client(a.token)
    expect((await call(ca, 'save_work_summary', { item: issue.key, summary: 'Yapıldı: A. Bekleyen: B.' })).isError).toBe(false)
    expect((await call(ca, 'save_work_summary', { item: foreign.key, summary: 'x' })).s.code).toBe('not_found')
    expect((await call(ca, 'save_work_summary', { item: issue.key, summary: 'x'.repeat(3300) })).isError).toBe(true)
    await a.req('POST', '/agent/runner-runs', { body: run({ itemId: issue.id, itemKey: issue.key, sessionId: 'sess-9', transcriptTokens: 1000 }) })
    m.env.clock.set('2026-11-18T10:10:00.000Z')
    await m.issue(sr.id, { title: 'yeni', status: 'todo', assignee: 'dev-a' })
    const row = m.env.db.prepare('UPDATE issue SET updated_at = ? WHERE id = ?').run('2026-11-18T10:11:00.000Z', issue.id)
    expect(row.changes).toBe(1)
    const box = await inbox(a, T0)
    const s = box.sessions.find((x) => x.itemId === issue.id)
    expect(s).toMatchObject({ sessionId: 'sess-9', summary: 'Yapıldı: A. Bekleyen: B.' })
    expect(m.env.auditRows("action='saveWorkSummary' AND result='ok'")).toHaveLength(1)
  })

  it('metrikler: iş başına token, önbellek isabeti, resumed/fresh, günlük, sınır ve bildirim; elle temel ölçüm karşılaştırması', async () => {
    m = await mcpEnv()
    m.env.clock.set('2026-11-18T12:00:00.000Z')
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const i1 = await m.issue(sr.id, { title: 'bir', status: 'todo' })
    const i2 = await m.issue(sr.id, { title: 'iki', status: 'todo' })
    const post = (o: Record<string, unknown>) => a.req('POST', '/agent/runner-runs', { body: run(o) })
    // i1: triage (haiku) + fresh; i2: resumed. Toplamlar: fresh 1150, resumed 575, triage 115
    expect((await post({ itemId: i1.id, itemKey: i1.key, mode: 'triage', model: 'haiku', inputTokens: 100, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 10, outcome: 'done' })).statusCode).toBe(201)
    expect((await post({ itemId: i1.id, itemKey: i1.key, mode: 'fresh', sessionId: 's1' })).statusCode).toBe(201)
    expect((await post({ itemId: i2.id, itemKey: i2.key, mode: 'resumed', inputTokens: 50, outputTokens: 25, cacheReadTokens: 400, cacheWriteTokens: 100, sessionId: 's2' })).statusCode).toBe(201)
    expect((await post({ itemId: i2.id, itemKey: i2.key, mode: 'fresh', outcome: 'error' })).statusCode).toBe(201)

    const base = await m.ceo('POST', '/runner/baseline', { body: { day: '2026-11-17', label: 'Elle oturum', items: 2, inputTokens: 10_000, outputTokens: 2_000, cacheReadTokens: 6_000, cacheWriteTokens: 2_000 } })
    expect(base.statusCode, base.body).toBe(201)
    const imp = await m.ceo('POST', '/runner/baseline', { body: { day: '2026-11-18', label: 'İçe aktarım', items: 2, usageJson: JSON.stringify({ usage: { input_tokens: 100, output_tokens: 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 100 } }) } })
    expect(body(imp)).toMatchObject({ source: 'import', inputTokens: 100, cacheWriteTokens: 100 })
    expect((await m.ceo('POST', '/runner/baseline', { body: { day: '2026-11-18', label: 'x', usageJson: 'nope' } })).statusCode).toBe(422)

    const mt = body<Record<string, any>>(await m.ceo('GET', '/runner/metrics?days=3')) // eslint-disable-line @typescript-eslint/no-explicit-any
    // tüm token: triage 115 + fresh 1150 + resumed 575 + fresh(error) 1150 = 2990
    expect(mt.totals).toMatchObject({ runs: 4, handledItems: 2, tokens: 2990, inputTokens: 350, cacheReadTokens: 2000, cacheWriteTokens: 510 })
    expect(mt.totals.tokensPerItem).toBe(1495)
    expect(mt.totals.cacheHitRatio).toBeCloseTo(2000 / (350 + 2000 + 510), 6)
    expect(mt.byMode.find((x: { mode: string }) => x.mode === 'resumed')).toMatchObject({ runs: 1, tokens: 575, avgTokens: 575 })
    expect(mt.byMode.find((x: { mode: string }) => x.mode === 'fresh')).toMatchObject({ runs: 2, tokens: 2300, avgTokens: 1150 })
    expect(mt.daily).toEqual([{ day: '2026-11-16', tokens: 0, runs: 0 }, { day: '2026-11-17', tokens: 0, runs: 0 }, { day: '2026-11-18', tokens: 2990, runs: 4 }])
    expect(mt.today).toMatchObject({ tokens: 2990, cap: 2_000_000, capReached: false })
    expect(mt.baseline).toMatchObject({ items: 4, tokens: 20_400 })
    expect(mt.comparison.manualTokensPerItem).toBe(5100)
    expect(mt.comparison.savingsRatio).toBeCloseTo(1 - 1495 / 5100, 6)

    // günlük sınır aşılınca CEO bildirimi (bir kez)
    await m.ceo('PATCH', '/runner/settings', { body: { dailyTokenCap: 10_000 } })
    await post({ itemId: i1.id, itemKey: i1.key, mode: 'fresh', inputTokens: 8000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
    await post({ itemId: i1.id, itemKey: i1.key, mode: 'fresh' })
    expect(m.count('notification', "title LIKE 'Runner günlük token sınırına%'")).toBe(1)
    expect(body<Record<string, any>>(await m.ceo('GET', '/runner/metrics')).today.capReached).toBe(true) // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await inbox(a)).usage.todayTokens).toBeGreaterThan(10_000)
  })

  it('ayar doğrulama: sessiz saat çifti, bilinmeyen proje, sınırlar', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    expect((await m.ceo('PATCH', '/runner/settings', { body: { quietStart: '23:00' } })).statusCode).toBe(422)
    expect((await m.ceo('PATCH', '/runner/settings', { body: { quietStart: '23:00', quietEnd: '07:00' } })).statusCode).toBe(200)
    expect((await m.ceo('PATCH', '/runner/settings', { body: { projects: ['01J9Z3K8M6Q4W2T7V5X1B0C8DE'] } })).statusCode).toBe(422)
    expect((await m.ceo('PATCH', '/runner/settings', { body: { projects: [sr.id], maxConcurrent: 9 } })).statusCode).toBe(422)
    expect((await m.ceo('PATCH', '/runner/settings', { body: {} })).statusCode).toBe(422)
    expect(body(await m.ceo('GET', '/runner/settings'))).toMatchObject({ enabled: false, quietStart: '23:00', quietEnd: '07:00', projects: [] })
  })
})

describe('runner.started / runner.finished olayları', () => {
  it('başlangıç ve bitiş kayıt türü+kimliğiyle yayılır; kapsam dışı 404; eşlemesi olmayan çalışma olay üretmez', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const a = await m.agent('narrow', ['read'], ['SR'])
    const issue = await m.issue(sr.id, { title: 'x', status: 'todo' })
    const other = await m.issue(tt.id, { title: 'y', status: 'todo' })
    const got: Array<{ type: string; payload: Record<string, unknown>; visibility: string }> = []
    m.env.services.events.subscribe((e) => got.push(e))
    const runs = () => got.filter((e) => e.type.startsWith('runner.'))

    const start = await a.req('POST', '/agent/runner-runs/start', { body: { itemKind: 'issue', itemId: issue.id } })
    expect(start.statusCode, start.body).toBe(204)
    expect(runs()).toMatchObject([{ type: 'runner.started', payload: { recordType: 'issue', recordId: issue.id }, visibility: 'internal' }])

    expect((await a.req('POST', '/agent/runner-runs', { body: run({ itemId: issue.id, itemKey: issue.key }) })).statusCode).toBe(201)
    expect(runs().at(-1)).toMatchObject({ type: 'runner.finished', payload: { recordType: 'issue', recordId: issue.id }, visibility: 'internal' })

    // kapsam dışı iş: olay yok, 404
    expect((await a.req('POST', '/agent/runner-runs/start', { body: { itemKind: 'issue', itemId: other.id } })).statusCode).toBe(404)
    expect(runs()).toHaveLength(2)

    // sohbet artık bir iş türü değildir
    expect((await a.req('POST', '/agent/runner-runs/start', { body: { itemKind: 'chat', itemId: 'chan-missing' } })).statusCode).toBe(422)
    expect(runs()).toHaveLength(2)

    // CEO bu uçları çağıramaz
    expect((await m.ceo('POST', '/agent/runner-runs/start', { body: { itemKind: 'issue', itemId: issue.id } })).statusCode).toBe(403)
  })
})
