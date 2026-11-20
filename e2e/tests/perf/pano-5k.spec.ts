import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cpus, loadavg } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from '../../support/fixtures.js'
import { projectCode, runTag } from '../../support/seed.js'

// Q-1 (spec-0001 kapı raporu): 5 000 kayıtla (3 500 iş + 1 500 soru) Pano'nun ilk anlamlı içeriğe (açık soru KPI'ı sıfırdan büyük) süresi < 1 sn.
// Tohum: hızlı toplu SQL (sunucu zaten çalışıyor; WAL + busy_timeout ile ikinci bağlantı güvenli). Ölçüm: gezinme başlangıcından KPI görünene
// kadar `performance.now()`; 1 ısınma + 3 ölçüm, medyan. Sonuç `e2e/reports/pano-5k.md` dosyasına yazılır.

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const Database = require('better-sqlite3') as new (f: string) => {
  pragma(s: string): unknown
  prepare(s: string): { run(...a: unknown[]): unknown; get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] }
  transaction(fn: () => void): () => void
  close(): void
}

const ISSUES = 3_500
const QUESTIONS = 1_500
const BUDGET_MS = 1_000
const MAX_LOAD = 1.5 // çekirdek başına 1 dk yük ortalaması bunu aşarsa ölçüm geçersiz sayılır

test('Q-1: 5 bin kayıtla Pano ilk anlamlı içerik < 1 sn (medyan, 3 ölçüm)', async ({ ceo, api }) => {
  test.setTimeout(180_000)
  const tag = runTag()
  const codes = [projectCode('PF'), projectCode('PF')]
  const pa = await api.project(codes[0]!, 'Perf A')
  const pb = await api.project(codes[1]!, 'Perf B')
  const db = new Database(process.env.E2E_DB!)
  db.pragma('busy_timeout = 15000')
  try {
    const states = (pid: string) => Object.fromEntries((db.prepare('SELECT id, slug FROM issue_state WHERE project_id = ?').all(pid) as Array<{ id: string; slug: string }>).map((s) => [s.slug, s.id]))
    const proj = [pa, pb].map((p, i) => ({ id: p.id as string, code: codes[i]!, states: states(p.id) }))
    const STATUS = ['backlog', 'todo', 'doing', 'review', 'done', 'canceled'] as const
    const PRIO = ['none', 'low', 'medium', 'high', 'urgent'] as const
    const base = Date.parse('2026-01-01T00:00:00.000Z')
    const at = (i: number) => new Date(base + i * 60_000).toISOString()
    const insIssue = db.prepare(
      `INSERT INTO issue (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, sequence, body, state_id, priority, assignee, cycle_id, parent_id, spec_ref, start_date, due, estimate, paused, blocked_by_spec_id, blocked_prev_status)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, NULL, 'ceo', ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, 0, 0, NULL, NULL)`,
    )
    const insQ = db.prepare(
      `INSERT INTO question (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, body, asked_by, recommendation, source, message_id, withdrawn_reason)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, NULL, 'qa-engineer', 'bağlam', 'qa-engineer', NULL, NULL, NULL, NULL)`,
    )
    db.transaction(() => {
      for (let i = 0; i < ISSUES; i++) {
        const p = proj[i % 2]!
        const n = Math.floor(i / 2) + 2
        const status = STATUS[i % STATUS.length]!
        insIssue.run(`${tag}I${String(i).padStart(19, '0')}`, `${p.code}-${n}`, p.id, `Ölçüm işi ${i}`, status, 'internal', at(i), at(i), n, 'gövde '.repeat(20), p.states[status], PRIO[i % PRIO.length])
      }
      for (let i = 0; i < QUESTIONS; i++) {
        const p = proj[i % 2]!
        insQ.run(`${tag}Q${String(i).padStart(19, '0')}`, `${p.code}-S${i + 1}`, p.id, `Ölçüm sorusu ${i}`, i % 4 === 0 ? 'answered' : 'open', 'internal', at(i), at(i))
      }
      const upd = db.prepare('UPDATE project_counter SET next = ? WHERE project_id = ? AND kind = ?')
      for (const p of proj) {
        upd.run(ISSUES / 2 + 10, p.id, 'issue')
        upd.run(QUESTIONS + 10, p.id, 'question')
      }
    })()
  } finally {
    db.close()
  }

  const total = ((await api.ok(api.call('GET', '/issues?limit=1'))).json.total as number | undefined) ?? 0
  expect(total).toBeGreaterThanOrEqual(ISSUES)

  // CEO kovası (600 istek/dk) önceki testlerden dolu olabilir; perf projesi ayrı işçide koştuğundan bütçe izi yok: 429 bitene dek bekle.
  await expect.poll(async () => (await api.call('GET', '/counters')).status, { message: 'CEO kovası açılmadı', timeout: 90_000, intervals: [2_000] }).not.toBe(429)

  const slow: Array<{ url: string; ms: number }> = []
  ceo.on('requestfinished', (r) => {
    const t = r.timing()
    if (r.url().includes('/api/v1/')) slow.push({ url: r.url().replace(/^.*\/api\/v1/, ''), ms: Math.round(t.responseEnd) })
  })
  // Her yüklemede API isteği sayısı ve durumları (hangi uçlar kaç kez, 429 var mı).
  let calls: Array<{ path: string; status: number }> = []
  ceo.on('response', (r) => {
    if (r.url().includes('/api/v1/')) calls.push({ path: r.url().replace(/^.*\/api\/v1/, '').replace(/\?.*$/, ''), status: r.status() })
  })
  const summarize = () => {
    const by = new Map<string, number>()
    for (const c of calls) by.set(`${c.path} ${c.status}`, (by.get(`${c.path} ${c.status}`) ?? 0) + 1)
    return { total: calls.length, limited: calls.filter((c) => c.status === 429).length, top: [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) }
  }
  const load = async (): Promise<number> => {
    slow.length = 0
    calls = []
    await ceo.goto('about:blank')
    await ceo.goto('/', { waitUntil: 'commit' })
    const kpi = ceo.getByRole('link', { name: /^[1-9]\d* Açık sorular$/ })
    await expect(kpi).toBeVisible({ timeout: 60_000 })
    return ceo.evaluate(() => performance.now())
  }
  const loadPerCpu = loadavg()[0]! / cpus().length
  await load() // ısınma
  const warm = summarize()
  console.warn('[perf] ısınma istekleri:', JSON.stringify(warm))
  // Pano ilk yüklemesi sunucu özetiyle (GET /dashboard/summary) tek istek: tüm kayıtlar sayfa sayfa çekilmez.
  expect(warm.limited).toBe(0)
  // İlk yükleme 11 uç çağrısı yapar (ör. /me, /counters, /projects, /dashboard/summary): hiçbiri kayıt başına değil. Bütçe bu temele göre.
  expect(warm.total).toBeLessThanOrEqual(12)
  const warmSlow = [...slow].sort((a, b) => b.ms - a.ms).slice(0, 6)
  const runs: number[] = []
  for (let i = 0; i < 3; i++) runs.push(await load())
  const median = [...runs].sort((a, b) => a - b)[1]!

  const dir = join(here, '../../reports')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'pano-5k.md'),
    `# Pano ilk anlamlı içerik (Q-1)\n\n- Tohum: ${ISSUES} iş + ${QUESTIONS} soru (toplu SQL), 2 proje; ısınma 1 + ölçüm 3.\n- Ölçüt: gezinme başlangıcından "Açık sorular" KPI'ı görünene kadar.\n- Süreler (ms): ${runs.map((r) => r.toFixed(0)).join(', ')}\n- Medyan: **${median.toFixed(0)} ms** (hedef < ${BUDGET_MS} ms)\n- Makine yükü (1 dk ort. / çekirdek): ${loadPerCpu.toFixed(2)}${loadPerCpu > MAX_LOAD ? ' (ölçüm yük altında: geçerlilik dışı, eşik uygulanmadı)' : ''}\n- Not: Pano limit=200 imleçle tüm işleri sırayla çeker; süre iş sayısıyla doğrusal artar.\n`,
  )
  console.warn('[perf] en yavaş istekler (ısınma):', JSON.stringify(warmSlow))
  console.warn(`[perf] Pano 5k: ${runs.map((r) => r.toFixed(0)).join(', ')} ms; medyan ${median.toFixed(0)} ms`)
  // Yoğun makinede (başka işlemler çekirdekleri doldurmuşken) süre ölçümü anlamsızdır: sonuç raporlanır, eşik uygulanmaz. CI/sakin makinede zorunlu.
  test.info().annotations.push({ type: 'load-per-cpu', description: loadPerCpu.toFixed(2) })
  if (loadPerCpu <= MAX_LOAD) expect(median).toBeLessThan(BUDGET_MS)
})
