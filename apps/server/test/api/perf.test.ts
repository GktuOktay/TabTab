import { performance } from 'node:perf_hooks'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asyncOf } from '../../src/db/async.js'
import { asSystem } from '../helpers.js'
import { QuestionRepo } from '../../src/questions/repo.js'
import { WorkRepo } from '../../src/work/repo.js'
import { body, recEnv, type Json, type RecEnv } from '../records/env.js'

// T-22 performans ölçümü (§13, C-46): 10 000 iş + 2 000 soru ile liste/sayfalama gecikmesi.
// Hedef: liste (limit=50) p95 ≤ 150 ms, yazma p95 ≤ 100 ms. Eşik aşılırsa uyarı yazılır (kırmızı değil);
// regresyon bekçisi olarak hedefin 10 katı aşılırsa test düşer. Çıktı: `[perf]` satırları.

const ISSUES = 10_000
const QUESTIONS = 2_000
const REPS = 30
const LIST_TARGET = 150
const WRITE_TARGET = 100

let w: RecEnv
const rows: Array<{ op: string; n: number; p50: number; p95: number; max: number; target: number }> = []

const pct = (xs: number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!
}

async function measure(op: string, target: number, fn: (i: number) => Promise<{ statusCode: number }>, reps = REPS): Promise<number> {
  const ms: number[] = []
  await fn(-1) // ısınma
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now()
    const r = await fn(i)
    ms.push(performance.now() - t0)
    expect(r.statusCode, op).toBeLessThan(300)
  }
  const p95 = pct(ms, 0.95)
  rows.push({ op, n: reps, p50: pct(ms, 0.5), p95, max: Math.max(...ms), target })
  return p95
}

beforeAll(async () => {
  w = await recEnv()
  const db = w.env.db
  const pa = await w.project('PA')
  const pb = await w.project('PB')
  // Müşteri görünümü ölçümü için projeler müşteriye açık (kayıt görünürlüğü proje görünürlüğüyle birlikte süzülür).
  for (const pr of [pa, pb]) {
    const g = await w.ceo('GET', `/projects/${pr.id}`)
    expect((await w.ceoMatch('PATCH', `/projects/${pr.id}/visibility`, g.headers.etag as string, { visibility: 'customer' })).statusCode).toBe(200)
  }
  const work = new WorkRepo(asyncOf(db))
  const qrepo = new QuestionRepo(asyncOf(db))
  const STATUS = ['backlog', 'todo', 'doing', 'review', 'done', 'canceled'] as const
  const PRIO = ['none', 'low', 'medium', 'high', 'urgent'] as const
  const base = Date.parse('2026-01-01T00:00:00.000Z')
  const at = (i: number) => new Date(base + i * 60_000).toISOString()
  const seed = async (): Promise<void> => {
    for (let i = 0; i < ISSUES; i++) {
      const p = i % 2 === 0 ? pa : pb
      const n = Math.floor(i / 2) + 2
      const status = STATUS[i % STATUS.length]!
      await work.insertIssue({
        id: `01PERF${String(i).padStart(20, '0')}`,
        key: `${p.key}-${n}`,
        project_id: p.id,
        phase_id: null,
        title: `Performans işi ${i} ${i % 7 === 0 ? 'oturum' : 'liste'}`,
        status,
        visibility: i % 10 === 0 ? 'customer' : 'internal',
        created_at: at(i),
        updated_at: at(i),
        version: 1,
        archived_at: null,
        created_by: 'ceo',
        sequence: n,
        body: 'gövde '.repeat(20),
        state_id: p.states.find((s) => s.slug === status)!.id,
        priority: PRIO[i % PRIO.length]!,
        assignee: null,
        cycle_id: null,
        parent_id: null,
        spec_ref: null,
        start_date: null,
        due: null,
        estimate: 0,
        paused: 0,
        blocked_by_spec_id: null,
        blocked_prev_status: null,
        sort_key: `${String(i).padStart(8, '0')}5`,
      })
    }
    for (let i = 0; i < QUESTIONS; i++) {
      const p = i % 2 === 0 ? pa : pb
      await qrepo.insertQuestion({
        id: `01PQST${String(i).padStart(20, '0')}`,
        key: `${p.key}-S${i + 1}`,
        project_id: p.id,
        phase_id: null,
        title: `Performans sorusu ${i}`,
        status: i % 4 === 0 ? 'answered' : 'open',
        visibility: i % 10 === 0 ? 'customer' : 'internal',
        created_at: at(i),
        updated_at: at(i),
        version: 1,
        archived_at: null,
        created_by: 'qa-engineer',
        body: 'bağlam',
        asked_by: 'qa-engineer',
        recommendation: null,
        source: null,
        message_id: null,
        withdrawn_reason: null,
        clarification: 0,
      })
    }
  }
  // 12.000 ekleme tek işlemde.
  await asSystem(() => asyncOf(db).tx(seed))
  // Sayaç seed'in ötesine: yeni iş anahtarı çakışmaz.
  db.prepare("UPDATE project_counter SET next = ? WHERE kind = 'issue'").run(ISSUES / 2 + 10)
  db.prepare("UPDATE project_counter SET next = ? WHERE kind = 'question'").run(QUESTIONS + 10)
}, 120_000)

afterAll(async () => {
  console.warn(['[perf]', `${ISSUES} iş + ${QUESTIONS} soru, ${REPS} tekrar (ms)`].join(' '))
  console.warn(`[perf] ${'işlem'.padEnd(46)} p50      p95      max     hedef`)
  for (const r of rows) console.warn(`[perf] ${r.op.padEnd(46)} ${r.p50.toFixed(1).padStart(6)} ${r.p95.toFixed(1).padStart(8)} ${r.max.toFixed(1).padStart(8)} ${String(r.target).padStart(7)}${r.p95 > r.target ? '  UYARI: hedef aşıldı' : ''}`)
  await w?.close()
})

describe('T-22 performans: 10k iş + 2k soru', () => {
  it('liste ve sayfalama (CEO): limit=50, süzgeç, sıralama, arama, imleç yürüyüşü', async () => {
    const worst: number[] = []
    worst.push(await measure('GET /issues?limit=50', LIST_TARGET, () => w.ceo('GET', '/issues?limit=50')))
    worst.push(await measure('GET /issues f.status=doing sort=priority,updated', LIST_TARGET, () => w.ceo('GET', '/issues?limit=50&f.status=doing&sort=priority:asc,updated:desc')))
    worst.push(await measure('GET /issues project=PA limit=200', LIST_TARGET, () => w.ceo('GET', '/issues?limit=200&project=PA')))
    worst.push(await measure('GET /issues f.q=oturum (LIKE)', LIST_TARGET, () => w.ceo('GET', '/issues?limit=50&f.q=oturum')))
    // imleç yürüyüşü: ardışık 20 sayfa; her sayfa ayrı ölçülür, tekrar/kayıp yok
    let cursor: string | null = null
    const seen = new Set<string>()
    const pageMs: number[] = []
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now()
      const r = await w.ceo('GET', `/issues?limit=50${cursor ? `&cursor=${cursor}` : ''}`)
      pageMs.push(performance.now() - t0)
      expect(r.statusCode).toBe(200)
      const page = body<{ items: Json[]; nextCursor: string | null; total: number }>(r)
      expect(page.total).toBeGreaterThanOrEqual(ISSUES)
      for (const it of page.items) {
        expect(seen.has(it.id)).toBe(false)
        seen.add(it.id)
      }
      cursor = page.nextCursor
      if (!cursor) break
    }
    expect(seen.size).toBe(1000)
    rows.push({ op: 'GET /issues imleç yürüyüşü (20 sayfa × 50)', n: pageMs.length, p50: pct(pageMs, 0.5), p95: pct(pageMs, 0.95), max: Math.max(...pageMs), target: LIST_TARGET })
    worst.push(pct(pageMs, 0.95))
    // derin sayfa: 150. sayfa (7 500. kayıt) için imleç, ofset değil → sabit maliyet
    let deep: string | null = null
    for (let i = 0; i < 150; i++) {
      const r = await w.ceo('GET', `/issues?limit=50${deep ? `&cursor=${deep}` : ''}`)
      deep = body<{ nextCursor: string | null }>(r).nextCursor
    }
    worst.push(await measure('GET /issues derin imleç (150. sayfa)', LIST_TARGET, () => w.ceo('GET', `/issues?limit=50&cursor=${deep}`)))
    worst.push(await measure('GET /questions f.status=open limit=50', LIST_TARGET, () => w.ceo('GET', '/questions?limit=50&f.status=open')))
    worst.push(await measure('GET /counters', LIST_TARGET, () => w.ceo('GET', '/counters')))
    worst.push(await measure('GET /notifications limit=50', LIST_TARGET, () => w.ceo('GET', '/notifications?limit=50')))
    for (const p95 of worst) expect(p95).toBeLessThan(LIST_TARGET * 10)
  }, 120_000)

  it('müşteri görünümü ve ajan kapsamı listeleri (görünürlük süzgeci ek maliyeti)', async () => {
    const a = await w.agent('perf-reader', ['read', 'write:issues'])
    const p1 = await measure('agent GET /issues?limit=50', LIST_TARGET, () => a.req('GET', '/issues?limit=50'))
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    const p2 = await measure('customerView GET /issues?limit=50', LIST_TARGET, () => w.ceo('GET', '/issues?limit=50'))
    const cv = body<{ total: number; items: Json[] }>(await w.ceo('GET', '/issues?limit=50'))
    expect(cv.total).toBe(ISSUES / 10) // yalnız müşteri-görünür iş sayısı
    expect(cv.items.every((i) => i.visibility === 'customer')).toBe(true)
    const p3 = await measure('customerView GET /questions?limit=50', LIST_TARGET, () => w.ceo('GET', '/questions?limit=50'))
    await w.ceo('PUT', '/me/customer-view', { body: { on: false } })
    for (const p95 of [p1, p2, p3]) expect(p95).toBeLessThan(LIST_TARGET * 10)
  }, 120_000)

  it('yazma (iş oluştur, güncelle, taşı) 10k kayıt üzerinde', async () => {
    const pa = body<{ items: Array<{ id: string; key: string }> }>(await w.ceo('GET', '/projects')).items.find((p) => p.key === 'PA')!
    const created: Array<{ id: string; rowVersion: number }> = []
    const create = await measure('POST /issues (CEO)', WRITE_TARGET, async (i) => {
      const r = await w.ceo('POST', '/issues', { body: { projectId: pa.id, title: `yeni ${i}` } })
      if (r.statusCode === 201) created.push(body(r) as never)
      return r
    }, 50)
    let k = 0
    const patch = await measure('PATCH /issues/{id}', WRITE_TARGET, async () => {
      const it = created[1 + (k++ % (created.length - 1))]!
      const r = await w.ceoMatch('PATCH', `/issues/${it.id}`, `W/"${it.id}:${it.rowVersion}"`, { title: `d ${k}` })
      if (r.statusCode === 200) it.rowVersion = (body(r).issue as { rowVersion: number }).rowVersion
      return r
    }, 40)
    for (const p95 of [create, patch]) expect(p95).toBeLessThan(WRITE_TARGET * 10)
    expect(w.env.auditRows("action='createIssue'").length).toBeGreaterThanOrEqual(50)
  }, 120_000)
})
