import { afterEach, describe, expect, it } from 'vitest'
import { recEnv, body, etagOf, type RecEnv } from '../records/env.js'

// WP-19: karar zaman çizelgesi (F-74) ve ajan karnesi (F-106).

let w: RecEnv | undefined
afterEach(async () => {
  await w?.close()
  w = undefined
})

describe('karar zaman çizelgesi', () => {
  it('kabul edilen karar neden ve kaynak soruyla listelenir; yerine geçen karar bağlanır; tarih süzgeci çalışır', async () => {
    w = await recEnv()
    const p = await w.project('TL')
    const d = await w.decision(p.id)
    const r = await w.ceo('GET', `/decisions/timeline?project=${p.key}`)
    expect(r.statusCode, r.body).toBe(200)
    const t = body<{ items: Array<Record<string, any>>; total: number }>(r) // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(t.total).toBe(1)
    expect(t.items[0]).toMatchObject({ id: d.id, status: 'accepted', reason: 'tamam', chosenLabel: 'SQLite', supersededBy: null })
    expect(t.items[0]!.question).toMatchObject({ key: expect.any(String) })

    // Yerini alma
    const next = { title: 'Yeni karar', context: 'neden değişti', options: [{ label: 'C', summary: 'üçüncü' }] }
    const cur = await w.ceo('GET', `/decisions/${d.id}`)
    const s = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'supersede', ...next } })
    expect((await w.ceoMatch('POST', `/decisions/${d.id}:supersede`, etagOf(cur), { ...next, ...s })).statusCode).toBe(201)
    const t2 = body<{ items: Array<Record<string, any>> }>(await w.ceo('GET', `/decisions/timeline?project=${p.key}`)) // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(t2.items).toHaveLength(1) // yenisi henüz önerilmiş (proposed): çizelgede yok
    expect(t2.items[0]).toMatchObject({ status: 'superseded', supersededReason: 'neden değişti', supersededBy: { key: expect.any(String) } })

    // Tarih süzgeci: gelecekten sonrası boş; geçmişten itibaren dolu.
    expect(body<{ total: number }>(await w.ceo('GET', `/decisions/timeline?project=${p.key}&from=2999-01-01`)).total).toBe(0)
    expect(body<{ total: number }>(await w.ceo('GET', `/decisions/timeline?project=${p.key}&from=2000-01-01&to=2999-01-01`)).total).toBe(1)
    expect((await w.ceo('GET', '/decisions/timeline?project=YOK')).statusCode).toBe(404)
  })
})

describe('ajan karnesi', () => {
  it('iş alma, Runner ve kapı verisinden türetilir; yalnız CEO okur', async () => {
    w = await recEnv()
    const p = await w.project('AK')
    const issue = await w.issue(p.id)
    const ag = await w.agent('karne-ajan', ['read', 'write:issues'], [p.id])
    const now = w.env.clock.now()
    const iso = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString()
    const db = w.env.db
    db.prepare("INSERT INTO issue_claim (id, issue_id, agent_id, claimed_at, heartbeat_at, expires_at, ttl_seconds, released_at, release_reason) VALUES ('c1', ?, 'karne-ajan', ?, ?, ?, 900, ?, 'released')").run(issue.id, iso(-4), iso(-3), iso(-2), iso(-2))
    db.prepare("INSERT INTO runner_run (id, agent_id, item_kind, item_id, item_key, project_id, model, mode, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, outcome, created_at) VALUES ('r1', 'karne-ajan', 'issue', ?, 'AK-1', ?, 'm', 'fresh', 100, 50, 10, 5, 1000, 'done', ?)").run(issue.id, p.id, iso(-1))
    const r = await w.ceo('GET', '/agents/scorecards?days=7')
    expect(r.statusCode, r.body).toBe(200)
    const c = body<{ items: Array<Record<string, any>> }>(r).items.find((x) => x.agentId === 'karne-ajan')! // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(c.claims).toMatchObject({ total: 1, released: 1 })
    expect(c.avgCycleHours).toBe(2)
    expect(c.tokens).toMatchObject({ runs: 1, inputTokens: 100, outputTokens: 50 })
    expect(c.gates).toMatchObject({ passed: 0, failed: 0, passRate: null })
    expect((await ag.req('GET', '/agents/scorecards')).statusCode).toBe(403)
  })
})
