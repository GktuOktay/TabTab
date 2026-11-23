import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, idemKey } from '../work/env.js'

// spec-0007 §5: CEO'nun cevabı, soruyu soran konuşmayla AYNI oturumda işlenir (oturum anahtarı = üst iş kaydı / soran çalışma).
let m: McpEnv
afterEach(async () => m?.close())

const T0 = '2026-11-18T10:00:00.000Z'
type Ev = { kind: string; itemKey: string; itemKind: string; itemId: string; subjectKey?: string }
type Inbox = { events: Ev[]; sessions: Array<{ itemKind: string; itemId: string; sessionId: string | null; summary: string | null }> }
type A = Awaited<ReturnType<McpEnv['agent']>>

const inbox = async (a: A, cursor = '2026-11-18T09:00:00.000Z'): Promise<Inbox> => {
  const r = await a.req('GET', `/agent/inbox?wait=0&cursor=${encodeURIComponent(cursor)}`)
  expect(r.statusCode).toBe(200)
  return r.json() as Inbox
}
const ask = async (a: A, projectId: string, title: string, extra: Record<string, unknown> = {}) => {
  const r = await a.req('POST', '/questions', { body: { projectId, title, body: 'x', options: [{ label: 'A', pros: 'a', cons: 'b' }, { label: 'B', pros: 'a', cons: 'b' }], ...extra }, headers: { 'idempotency-key': idemKey() } })
  return { status: r.statusCode, ...body<{ id: string; key: string }>(r) }
}
const answer = async (id: string) => {
  const det = await m.ceo('GET', `/questions/${id}`)
  const opt = body<{ options: Array<{ id: string }> }>(det).options[0]!.id
  const r = await m.ceoMatch('POST', `/questions/${id}/answer`, det.headers.etag as string, { optionId: opt })
  expect(r.statusCode, r.body).toBe(200)
}
const run = (over: Record<string, unknown>) => ({ itemKind: 'issue', itemId: 'x', itemKey: 'SR-1', model: 'sonnet', mode: 'fresh', inputTokens: 1, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, durationMs: 1, outcome: 'done', ...over })

describe('soru -> oturum anahtarı', () => {
  it('relatedTo ile bağlı soru: cevap, üst işin olayıdır (subjectKey = soru); aynı işteki iki cevap aynı anahtar; oturum eşlemesi işin oturumunu getirir', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    await m.ceo('PATCH', '/runner/settings', { body: { enabled: true, projects: [sr.id] } })
    const issue = await m.issue(sr.id, { title: 'Giriş ekranı', status: 'doing', assignee: 'dev-a' })
    // iş için oturum kaydı (runner daha önce bu işi çalıştırdı)
    expect((await a.req('POST', '/agent/runner-runs', { body: run({ itemId: issue.id, itemKey: issue.key, sessionId: 'sess-issue', transcriptTokens: 500 }) })).statusCode).toBe(201)
    const q1 = await ask(a, sr.id, 'Hangi kütüphane?', { relatedTo: issue.key })
    const q2 = await ask(a, sr.id, 'Hangi renk?', { relatedTo: issue.id })
    expect([q1.status, q2.status]).toEqual([201, 201])
    m.env.clock.set('2026-11-18T10:30:00.000Z')
    await answer(q1.id)
    await answer(q2.id)
    const ib = await inbox(a, '2026-11-18T10:10:00.000Z')
    const answered = ib.events.filter((e) => e.kind === 'question_answered')
    expect(answered.map((e) => [e.itemKind, e.itemId, e.itemKey, e.subjectKey]).sort()).toEqual([['issue', issue.id, issue.key, q1.key], ['issue', issue.id, issue.key, q2.key]].sort())
    expect(ib.sessions).toEqual([expect.objectContaining({ itemKind: 'issue', itemId: issue.id, sessionId: 'sess-issue' })])
  })

  it('netleştirme isteği de üst işin konuşmasına düşer', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    await m.ceo('PATCH', '/runner/settings', { body: { enabled: true, projects: [sr.id] } })
    const issue = await m.issue(sr.id, { title: 'İş', status: 'doing', assignee: 'dev-a' })
    const q = await ask(a, sr.id, 'Hangi ortam?', { relatedTo: issue.key })
    m.env.clock.set('2026-11-18T10:10:00.000Z')
    const det = await m.ceo('GET', `/questions/${q.id}`)
    expect((await m.ceoMatch('POST', `/questions/${q.id}:clarify`, det.headers.etag as string, { text: 'Hangi?' })).statusCode).toBe(200)
    const ev = (await inbox(a, '2026-11-18T10:05:00.000Z')).events.filter((e) => e.kind === 'clarification_requested')
    expect(ev.map((e) => [e.itemKind, e.itemKey, e.subjectKey])).toEqual([['issue', issue.key, q.key]])
  })

  it('bağsız soru: soran çalışmanın oturumuna bağlanır; çalışma bitince (recordRun) sonraki bağsız soru kendi anahtarını taşır', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    await m.ceo('PATCH', '/runner/settings', { body: { enabled: true, projects: [sr.id] } })
    const issue = await m.issue(sr.id, { title: 'İş', status: 'doing', assignee: 'dev-a' })
    expect((await a.req('POST', '/agent/runner-runs/start', { body: { itemKind: 'issue', itemId: issue.id } })).statusCode).toBe(204)
    const q1 = await ask(a, sr.id, 'Çalışırken sorulan')
    expect((await a.req('POST', '/agent/runner-runs', { body: run({ itemId: issue.id, itemKey: issue.key, sessionId: 's1' }) })).statusCode).toBe(201)
    const q2 = await ask(a, sr.id, 'Çalışma dışında sorulan')
    m.env.clock.set('2026-11-18T10:30:00.000Z')
    await answer(q1.id)
    await answer(q2.id)
    const ev = (await inbox(a, '2026-11-18T10:10:00.000Z')).events.filter((e) => e.kind === 'question_answered')
    const by = new Map(ev.map((e) => [e.subjectKey ?? e.itemKey, e]))
    expect(by.get(q1.key)).toMatchObject({ itemKind: 'issue', itemId: issue.id })
    expect(by.get(q2.key)).toMatchObject({ itemKind: 'question', itemId: q2.id, itemKey: q2.key })
  })

  it('soru çalışması sırasında açılan bağsız soru, o sorunun anahtarına (zincirleme) bağlanır', async () => {
    m = await mcpEnv()
    m.env.clock.set(T0)
    const sr = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    await m.ceo('PATCH', '/runner/settings', { body: { enabled: true, projects: [sr.id] } })
    const issue = await m.issue(sr.id, { title: 'İş', status: 'doing', assignee: 'dev-a' })
    const q1 = await ask(a, sr.id, 'İlk', { relatedTo: issue.key })
    // runner, q1'in cevabını (anahtar = issue) işlerken çalışma issue anahtarıyla bildirilir; ayrıca question tipiyle bildirilirse de aynı çözülür
    await a.req('POST', '/agent/runner-runs/start', { body: { itemKind: 'question', itemId: q1.id } })
    const q2 = await ask(a, sr.id, 'Cevaptan doğan')
    m.env.clock.set('2026-11-18T10:30:00.000Z')
    await answer(q2.id)
    const ev = (await inbox(a, '2026-11-18T10:10:00.000Z')).events.filter((e) => e.kind === 'question_answered')
    expect(ev.map((e) => [e.itemKind, e.itemId, e.subjectKey])).toEqual([['issue', issue.id, q2.key]])
  })

  it('bilinmeyen relatedTo 422; başka projenin işi bulunamaz', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const other = await m.issue(tt.id, { title: 'Başka', status: 'todo' })
    expect((await ask(a, sr.id, 'x', { relatedTo: 'SR-999' })).status).toBe(422)
    expect((await ask(a, sr.id, 'y', { relatedTo: other.key })).status).toBe(422)
  })
})
