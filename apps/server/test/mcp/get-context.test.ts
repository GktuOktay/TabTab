import { afterEach, describe, expect, it } from 'vitest'
import { CONTEXT_MAX_BYTES, CONTEXT_TRIM_ORDER, truncateContext } from '../../src/mcp/tools/context.js'
import { etagOf } from '../work/env.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// KA-22: get_context (F-84): §9.2 alanları, her liste ≤ 50, toplam > 64 KB ise sondan kısaltma + `truncated`, token projeleriyle sınırlı, serbest metin `untrusted`.
let m: McpEnv
afterEach(async () => m?.close())

describe('KA-22: get_context', () => {
  it('alanlar, untrusted işareti, bana atanmış işler, imza bekleyen spec, yeni cevap, açık beklenen', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dec = await m.decision(p.id)
    const { spec } = await m.spec(p.id, 1)
    const me = await m.agent('ctx-agent', ALL_SCOPES)
    const c = await m.client(me.token)
    const mine = await m.issue(p.id, { title: 'Benim işim', assignee: 'ctx-agent' })
    await m.agent('other-agent', ['read'])
    await m.issue(p.id, { title: 'Başkasının', assignee: 'other-agent' })
    const done = await m.issue(p.id, { title: 'Bitmiş', assignee: 'ctx-agent' })
    expect((await m.ceoMatch('POST', `/issues/${done.id}:move`, `W/"${done.id}:${done.rowVersion}"`, { status: 'done' })).statusCode).toBe(200)
    const q = await m.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Açık soru başlığı' } })
    expect(q.statusCode).toBe(201)
    const ex = await m.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Beklenen başlığı', description: 'x' } })
    expect(ex.statusCode, ex.body).toBe(201)
    // cevap: ajan sorar, CEO cevaplar
    const asked = await call(c, 'ask_question', { projectId: p.id, title: 'Ajan sorusu', options: [{ label: 'A' }], idempotencyKey: 'ctx-question-1' })
    const detail = await m.ceo('GET', `/questions/${asked.s.id}`)
    const opt = (detail.json() as { options: Array<{ id: string }> }).options[0]!
    expect((await m.ceoMatch('POST', `/questions/${asked.s.id}/answer`, etagOf(detail), { optionId: opt.id, comment: 'Cevap yorumu' })).statusCode).toBe(200)

    const r = await call(c, 'get_context', { projectId: 'SR' })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    const s = r.s
    expect(Object.keys(s).sort()).toEqual(['decisions', 'generatedAt', 'myIssues', 'newAnswers', 'openExpectations', 'openQuestions', 'project', 'specs', 'truncated'])
    expect(s.project).toMatchObject({ id: p.id, code: 'SR', untrusted: { title: 'Proje SR' } })
    expect(s.decisions).toHaveLength(2) // m.decision + m.spec'in kararı
    expect(s.decisions.find((d: { key: string }) => d.key === dec.key)).toMatchObject({ key: dec.key, chosenOptionId: expect.any(String), untrusted: { title: expect.any(String) } })
    expect(s.openQuestions.find((x: { untrusted: { title: string } }) => x.untrusted.title === 'Açık soru başlığı')).toBeDefined()
    // imleç hiç ilerlemedi: karar sorularının cevapları da yeni sayılır
    expect(s.newAnswers).toHaveLength(3)
    expect(s.newAnswers.find((a: { key: string }) => a.key === asked.s.key)).toMatchObject({ optionId: opt.id, untrusted: { comment: 'Cevap yorumu' } })
    const sp = s.specs.find((x: { key: string }) => x.key === spec.key)
    expect(sp).toMatchObject({ status: spec.status, versionN: 1, signed: false })
    expect(s.myIssues.map((x: { key: string }) => x.key)).toEqual([mine.key])
    expect(s.myIssues[0]).toMatchObject({ status: mine.status, blockedBy: [], untrusted: { title: 'Benim işim' } })
    expect(s.openExpectations).toHaveLength(1)
    expect(s.truncated).toEqual([])

    // serbest metin yalnız untrusted altında
    const stripped = JSON.stringify(s, (k, v) => (k === 'untrusted' ? undefined : v))
    for (const text of ['Benim işim', 'Açık soru başlığı', 'Cevap yorumu', 'Beklenen başlığı', 'Proje SR']) expect(stripped).not.toContain(text)
    expect(r.text).not.toContain('Benim')

    // include ve since
    const only = await call(c, 'get_context', { projectId: p.id, include: ['issues'] })
    expect(only.s.myIssues).toHaveLength(1)
    expect([only.s.decisions, only.s.openQuestions, only.s.newAnswers, only.s.specs, only.s.openExpectations]).toEqual([[], [], [], [], []])
    const future = await call(c, 'get_context', { projectId: p.id, since: '2099-01-01T00:00:00Z' })
    expect([future.s.decisions, future.s.openQuestions, future.s.newAnswers, future.s.specs, future.s.myIssues, future.s.openExpectations]).toEqual([[], [], [], [], [], []])
    // salt okuma: denetim satırı yok
    const n = m.env.auditRows().length
    await call(c, 'get_context', { projectId: p.id })
    expect(m.env.auditRows()).toHaveLength(n)
  })

  it('imzasız spec\'e bağlı iş blockedBy ile görünür; imza bekleyen spec signed=false', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 1)
    const me = await m.agent('ctx-agent', ALL_SCOPES)
    const i = await m.issue(p.id, { title: 'Spec bağlı', assignee: 'ctx-agent', specRef: spec.id, status: 'todo' })
    expect(i.status).toBe('blocked')
    const r = await call(await m.client(me.token), 'get_context', { projectId: p.id })
    expect(r.s.myIssues[0]).toMatchObject({ key: i.key, status: 'blocked', blockedBy: [spec.key] })
  })

  it('her liste en çok 50; token projeleriyle sınırlı (başka proje not_found)', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    for (let i = 0; i < 55; i++) expect((await m.ceo('POST', '/questions', { body: { projectId: sr.id, title: `Soru ${i}` } })).statusCode).toBe(201)
    const a = await m.agent('narrow', ['read'], ['SR'])
    const c = await m.client(a.token)
    const r = await call(c, 'get_context', { projectId: sr.id })
    expect(r.s.openQuestions).toHaveLength(50)
    expect(r.s.truncated).toEqual([])
    const other = await call(c, 'get_context', { projectId: tt.id })
    expect(other.isError).toBe(true)
    expect(other.s).toMatchObject({ code: 'not_found', status: 404 })
    expect((await call(await m.client((await m.agent('nowrite', ['write:issues'])).token), 'get_context', { projectId: sr.id })).s.code).toBe('scope_missing')
  })
})

describe('KA-22: kesme kuralı (64 KB)', () => {
  const big = (n: number, len: number) => Array.from({ length: n }, (_, i) => ({ key: `K-${i}`, createdAt: 'x', untrusted: { title: 'x'.repeat(len) } }))
  const make = (n = 50, len = 400) => ({
    project: { id: 'p', code: 'SR', status: 'active', untrusted: { title: 't' } },
    decisions: Array.from({ length: n }, (_, i) => ({ key: `D-${i}`, chosenOptionId: null, acceptedAt: 'x', untrusted: { title: 'x'.repeat(len) } })),
    openQuestions: Array.from({ length: n }, (_, i) => ({ key: `Q-${i}`, askedAt: 'x', untrusted: { title: 'x'.repeat(len) } })),
    newAnswers: Array.from({ length: n }, (_, i) => ({ questionId: 'q', key: `Q-${i}`, optionId: null, seq: i + 1, at: 'x', untrusted: { comment: 'x'.repeat(len) } })),
    specs: Array.from({ length: n }, (_, i) => ({ key: `S-${i}`, status: 'draft', versionN: 1, signed: false, untrusted: { title: 'x'.repeat(len) } })),
    myIssues: Array.from({ length: n }, (_, i) => ({ key: `I-${i}`, status: 'todo', blockedBy: [], untrusted: { title: 'x'.repeat(len) } })),
    openExpectations: big(n, len),
    generatedAt: 'x',
    truncated: [] as string[],
  })

  it('sığıyorsa dokunmaz', () => {
    const o = truncateContext(make(5, 10))
    expect(o.truncated).toEqual([])
    expect(o.openExpectations).toHaveLength(5)
  })

  it('aşınca sırayla sondan kısaltır: önce openExpectations, sonra myIssues…; truncated yalnız kısalan listeleri adlandırır; sonuç ≤ 64 KB', () => {
    const o = truncateContext(make(50, 400))
    expect(Buffer.byteLength(JSON.stringify(o))).toBeLessThanOrEqual(CONTEXT_MAX_BYTES)
    // 6 x 50 x ~450 B ≈ 135 KB: ilk listeler boşalır, son sıradakiler tam kalır
    expect(o.truncated.length).toBeGreaterThan(0)
    expect(o.truncated.length).toBeLessThan(CONTEXT_TRIM_ORDER.length)
    expect(o.truncated).toEqual(CONTEXT_TRIM_ORDER.filter((n) => o.truncated.includes(n)))
    expect(o.decisions).toHaveLength(50)
    expect(o.openExpectations).toHaveLength(0)
    expect(o.truncated[0]).toBe('openExpectations')
    // sondan: kısmen kısaltılan liste başını korur
    for (const name of CONTEXT_TRIM_ORDER) (o[name] as Array<{ key: string }>).forEach((x, i) => expect(x.key.endsWith(`-${i}`)).toBe(true))
  })

  it('küçük sınırda tüm listeler boşalır; project ve alan adları kalır', () => {
    const o = truncateContext(make(10, 100), 600)
    expect(o.truncated).toEqual([...CONTEXT_TRIM_ORDER].sort((a, b) => CONTEXT_TRIM_ORDER.indexOf(a) - CONTEXT_TRIM_ORDER.indexOf(b)))
    expect(o.project.code).toBe('SR')
  })
})
