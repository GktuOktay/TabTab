import { afterEach, describe, expect, it } from 'vitest'
import { COOKIE_NAME } from '../../src/auth/sessions.js'
import { problem } from '../work/env.js'
import { body, idemKey, recEnv, type Json, type RecEnv } from '../records/env.js'

// T-22 KA-9 (F-5: oluşturma doğrulaması, tüm create* uçları) ve KA-14 (.strict(), Content-Type, gövde sınırları, K-13).

let w: RecEnv
afterEach(async () => w?.close())

const GHOST = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const counters = () => w.env.db.prepare('SELECT project_id, kind, next FROM project_counter ORDER BY project_id, kind').all()
const rowCount = (t: string) => (w.env.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c

interface Case {
  name: string
  path: string
  table: string
  make: (ctx: { p: Json; other: Json; otherSpec: string }) => Json
  /** Beklenen durum: alan hataları 422; olmayan proje 404. */
  status: 422 | 404
  action: string
}

const D = { startDate: '2026-01-01', targetDate: '2026-12-31' }
const CASES: Case[] = [
  { name: 'iş: boş başlık', path: '/issues', table: 'issue', make: ({ p }) => ({ projectId: p.id, title: '   ' }), status: 422, action: 'createIssue' },
  { name: 'iş: olmayan proje', path: '/issues', table: 'issue', make: () => ({ projectId: GHOST, title: 'x' }), status: 404, action: 'createIssue' },
  { name: 'iş: bilinmeyen durum', path: '/issues', table: 'issue', make: ({ p }) => ({ projectId: p.id, title: 'x', status: 'yok' }), status: 422, action: 'createIssue' },
  { name: 'iş: başka projenin cycle\'ı', path: '/issues', table: 'issue', make: ({ p, other }) => ({ projectId: p.id, title: 'x', cycleId: other.cycleId }), status: 422, action: 'createIssue' },
  { name: 'iş: başka projenin modülü', path: '/issues', table: 'issue', make: ({ p, other }) => ({ projectId: p.id, title: 'x', moduleIds: [other.moduleId] }), status: 422, action: 'createIssue' },
  { name: 'iş: başka projenin spec\'i', path: '/issues', table: 'issue', make: ({ p, otherSpec }) => ({ projectId: p.id, title: 'x', specRef: otherSpec }), status: 422, action: 'createIssue' },
  { name: 'iş: olmayan etiket', path: '/issues', table: 'issue', make: ({ p }) => ({ projectId: p.id, title: 'x', labels: ['yok-etiket'] }), status: 422, action: 'createIssue' },
  { name: 'soru: boş başlık', path: '/questions', table: 'question', make: ({ p }) => ({ projectId: p.id, title: ' ' }), status: 422, action: 'createQuestion' },
  { name: 'soru: olmayan proje', path: '/questions', table: 'question', make: () => ({ projectId: GHOST, title: 'x' }), status: 404, action: 'createQuestion' },
  { name: 'cycle: bitiş < başlangıç', path: '/cycles', table: 'cycle', make: ({ p }) => ({ projectId: p.id, name: 'C', start: '2026-05-02', end: '2026-05-01' }), status: 422, action: 'createCycle' },
  { name: 'cycle: boş ad', path: '/cycles', table: 'cycle', make: ({ p }) => ({ projectId: p.id, name: ' ', start: '2026-05-01', end: '2026-05-02' }), status: 422, action: 'createCycle' },
  { name: 'cycle: olmayan proje', path: '/cycles', table: 'cycle', make: () => ({ projectId: GHOST, name: 'C', start: '2026-05-01', end: '2026-05-02' }), status: 404, action: 'createCycle' },
  { name: 'modül: başka projenin fazı', path: '/modules', table: 'module', make: ({ p, other }) => ({ projectId: p.id, name: 'M', start: '2026-05-01', end: '2026-05-02', phaseId: other.phaseId }), status: 422, action: 'createModule' },
  { name: 'etiket: boş ad', path: '/labels', table: 'label', make: ({ p }) => ({ projectId: p.id, name: ' ', color: '#112233' }), status: 422, action: 'createLabel' },
  { name: 'beklenen: olmayan iş', path: '/expectations', table: 'expectation', make: ({ p }) => ({ projectId: p.id, title: 'x', description: 'y', issueId: GHOST }), status: 422, action: 'createExpectation' },
  { name: 'proje: biçim dışı kod', path: '/projects', table: 'project', make: () => ({ code: 'x', title: 'T', ...D }), status: 422, action: 'createProject' },
  { name: 'proje: tarih aralığı', path: '/projects', table: 'project', make: () => ({ code: 'ZZ', title: 'T', startDate: '2026-12-31', targetDate: '2026-01-01' }), status: 422, action: 'createProject' },
]

describe('T-22 KA-9 (F-5, K-13): geçersiz oluşturma 422/404 + denied; satır ve sayaç artışı yok', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', async (_n, c) => {
    w = await recEnv()
    const p = await w.project('AA')
    const other = await w.project('BB')
    const cyc = await w.ceo('POST', '/cycles', { body: { projectId: other.id, name: 'O', start: '2026-05-01', end: '2026-05-02' } })
    const mod = await w.ceo('POST', '/modules', { body: { projectId: other.id, name: 'O', start: '2026-05-01', end: '2026-05-02' } })
    const otherSpec = (await w.spec(other.id, 2)).spec.id as string
    const ctx = { p, other: { ...other, cycleId: body(cyc).id, moduleId: body(mod).id, phaseId: other.phases[0]!.id }, otherSpec }
    const beforeRows = rowCount(c.table)
    const beforeCounters = counters()
    const deniedBefore = w.count('audit_event', "result='denied'")
    const r = await w.ceo('POST', c.path, { body: c.make(ctx as never), headers: { 'idempotency-key': idemKey() } })
    expect(r.statusCode, r.body).toBe(c.status)
    expect(problem(r).code).toBe(c.status === 422 ? 'validation_failed' : 'not_found')
    expect(rowCount(c.table)).toBe(beforeRows)
    expect(counters()).toEqual(beforeCounters)
    const denied = w.env.auditRows("result='denied'")
    expect(denied).toHaveLength(deniedBefore + 1)
    expect(denied.at(-1)).toMatchObject({ action: c.action, actor_kind: 'ceo' })
  })
})

describe('T-22 KA-14: .strict(), Content-Type, ortak sınırlar', () => {
  const STRICT: Array<[string, 'POST' | 'PATCH' | 'PUT', string, (p: Json) => Json]> = [
    ['POST /issues', 'POST', '/issues', (p) => ({ projectId: p.id, title: 'x', fazla: 1 })],
    ['POST /questions', 'POST', '/questions', (p) => ({ projectId: p.id, title: 'x', fazla: 1 })],
    ['POST /cycles', 'POST', '/cycles', (p) => ({ projectId: p.id, name: 'x', start: '2026-01-01', end: '2026-01-02', fazla: 1 })],
    ['POST /labels', 'POST', '/labels', (p) => ({ projectId: p.id, name: 'x', color: '#112233', fazla: 1 })],
    ['POST /expectations', 'POST', '/expectations', (p) => ({ projectId: p.id, title: 'x', description: 'y', fazla: 1 })],
    ['POST /projects', 'POST', '/projects', () => ({ code: 'ZZ', title: 'x', ...D, fazla: 1 })],
    ['POST /notifications:mark-read', 'POST', '/notifications:mark-read', () => ({ all: true, fazla: 1 })],
    ['POST /answers:ack', 'POST', '/answers:ack', () => ({ upTo: 0, fazla: 1 })],
  ]
  it.each(STRICT.map((s) => [s[0], s] as const))('%s: bilinmeyen alan 422 (değer hata gövdesine girmez)', async (_n, [, method, path, make]) => {
    w = await recEnv()
    const p = await w.project('ST')
    const r = await w.ceo(method, path, { body: make(p) })
    expect(r.statusCode, r.body).toBe(422)
    expect(problem(r).errors?.some((e) => /fazla|Unrecognized/i.test(e.message + e.path))).toBe(true)
    expect(r.body).not.toContain('"fazla":1')
  })

  it('yanlış Content-Type 415 (text/plain, form); bozuk JSON 400; satır oluşmaz', async () => {
    w = await recEnv()
    const p = await w.project('CT')
    const raw = (ct: string, payload: string) =>
      w.env.app.inject({ method: 'POST', url: '/api/v1/issues', headers: { 'content-type': ct, origin: 'https://tabtab.home.arpa', cookie: `${COOKIE_NAME}=${w.session.cookie}`, 'x-csrf-token': w.session.csrf }, payload })
    for (const ct of ['text/plain', 'application/x-www-form-urlencoded']) {
      const r = await raw(ct, `projectId=${p.id}&title=x`)
      expect([r.statusCode, problem(r).code]).toEqual([415, 'unsupported_media_type'])
    }
    expect((await raw('application/json', '{bozuk')).statusCode).toBe(400)
    expect(w.count('issue')).toBe(0)
  })

  it('metin sınırları (§8.1): başlık 200, gövde 20 000, yorum 5000, gerekçe 2000, etiket 80; sınırda 2xx, aşınca 422', async () => {
    w = await recEnv()
    const p = await w.project('LM')
    const mk = (title: string, b = '') => w.ceo('POST', '/issues', { body: { projectId: p.id, title, body: b } })
    expect((await mk('a'.repeat(200))).statusCode).toBe(201)
    expect((await mk('a'.repeat(201))).statusCode).toBe(422)
    expect((await mk('t', 'b'.repeat(20_000))).statusCode).toBe(201)
    expect((await mk('t', 'b'.repeat(20_001))).statusCode).toBe(422)
    const i = body(await mk('yorumlu'))
    expect((await w.ceo('POST', `/issues/${i.id}/comments`, { body: { text: 'c'.repeat(5000) } })).statusCode).toBe(201)
    expect((await w.ceo('POST', `/issues/${i.id}/comments`, { body: { text: 'c'.repeat(5001) } })).statusCode).toBe(422)
    expect((await w.ceo('POST', '/labels', { body: { projectId: p.id, name: 'l'.repeat(81), color: '#112233' } })).statusCode).toBe(422)
    const q = await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'q' } })
    const withdraw = (reason: string) => w.ceoMatch('POST', `/questions/${body(q).id}:withdraw`, `W/"${body(q).id}:1"`, { reason })
    expect((await withdraw('r'.repeat(2001))).statusCode).toBe(422)
  })
})
