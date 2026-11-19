import { afterEach, describe, expect, it } from 'vitest'
import { DashboardSummary, DASHBOARD_QUEUE_LIMIT } from '@tabtab/api-contract'
import { body, recEnv, type Json, type RecEnv } from '../records/env.js'

let w: RecEnv
afterEach(async () => w?.close())

describe('GET /dashboard/summary', () => {
  it('sayılar SQL ile, kuyruk eski-önce ve sınırlı; proje istatistikleri; şemaya uyar; daraltma ve müşteri görünümü', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const mk = (projectId: string, title: string) => w.ceo('POST', '/questions', { body: { projectId, title } })
    for (let i = 0; i < 3; i++) expect((await mk(p.id, `S${i}`)).statusCode).toBe(201)
    expect((await mk(q.id, 'IA sorusu')).statusCode).toBe(201)
    const issue = await w.issue(p.id)
    await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Bekle', description: 'd', how: 'h', issueId: issue.id } })
    const db = w.env.db
    db.prepare("UPDATE issue SET due = '2020-01-01' WHERE id = ?").run(issue.id)

    const r = await w.ceo('GET', '/dashboard/summary')
    expect(r.statusCode, r.body).toBe(200)
    const s = body<Json>(r)
    expect(() => DashboardSummary.parse(s)).not.toThrow()
    expect(s.counts).toMatchObject({ openQuestions: 4, pendingApprovals: 0, openExpectations: 1, overdue: 1, blocked: 0 })
    // Kuyruk eski-önce (oluşturma sırası).
    expect((s.questions as Json[]).map((x) => x.title)).toEqual(['S0', 'S1', 'S2', 'IA sorusu'])
    expect(s.expectations).toHaveLength(1)
    const stat = (s.projects as Json[]).find((x) => x.projectId === p.id)!
    expect(stat).toMatchObject({ questions: 3, signatures: 0, approvals: 0, overdue: 1, blocked: 0 })

    // ?project= daraltır.
    const only = body<Json>(await w.ceo('GET', '/dashboard/summary?project=IA'))
    expect(only.counts).toMatchObject({ openQuestions: 1, openExpectations: 0, overdue: 0 })
    expect((only.projects as Json[]).map((x) => x.projectId)).toEqual([q.id])

    // Kuyruk sınırı: sayı gerçek toplam, gövde en çok QUEUE_LIMIT.
    const ins = db.prepare(
      `INSERT INTO question (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, body, asked_by, recommendation, source, message_id)
       SELECT '01H' || printf('%023d', ?), 'SR-S' || (100 + ?), project_id, NULL, 'toplu ' || ?, status, visibility, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z', 1, NULL, created_by, body, asked_by, recommendation, source, message_id FROM question WHERE title = 'S0'`,
    )
    db.transaction(() => {
      for (let i = 0; i < DASHBOARD_QUEUE_LIMIT + 10; i++) ins.run(i, i, i)
    })()
    const big = body<Json>(await w.ceo('GET', '/dashboard/summary'))
    expect(big.counts.openQuestions).toBe(4 + DASHBOARD_QUEUE_LIMIT + 10)
    expect(big.questions).toHaveLength(DASHBOARD_QUEUE_LIMIT)
    expect((big.questions as Json[])[0]!.title).toBe('S0') // en eskiler önde

    // Müşteri görünümünde internal kayıtlar yok.
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const cv = await w.ceo('GET', '/dashboard/summary')
    expect(cv.statusCode).toBe(200)
    expect(body<Json>(cv).counts.openQuestions).toBe(0)
  })
})
