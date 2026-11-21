import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cpus, loadavg } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from '../../support/fixtures.js'
import { projectCode, runTag } from '../../support/seed.js'

// WP-18: 5 000 işle /isler ilk anlamlı içerik (ilk iş satırı görünür) süresi < 1 sn (medyan, 3 ölçüm) ve süzgeçli/sıralı yükleme.
// Tohum: hızlı toplu SQL (pano-5k ile aynı yöntem). Liste süzgeç, sıralama ve toplamı sunucudan alır; istemci tüm işleri çekmez
// (limit=200 imleç döngüsü yok). Sonuç `e2e/reports/isler-5k.md` dosyasına yazılır.

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const Database = require('better-sqlite3') as new (f: string) => {
  pragma(s: string): unknown
  prepare(s: string): { run(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] }
  transaction(fn: () => void): () => void
  close(): void
}

const ISSUES = 5_000
const BUDGET_MS = 1_000
const MAX_LOAD = 1.5

test('WP-18: 5 bin işle /isler ilk içerik < 1 sn (medyan, 3 ölçüm); süzgeç ve sıralama sunucuda', async ({ ceo, api }) => {
  test.setTimeout(240_000)
  const tag = runTag()
  const codes = [projectCode('PI'), projectCode('PI')]
  const pa = await api.project(codes[0]!, 'Liste A')
  const pb = await api.project(codes[1]!, 'Liste B')
  const db = new Database(process.env.E2E_DB!)
  db.pragma('busy_timeout = 15000')
  try {
    const states = (pid: string) => Object.fromEntries((db.prepare('SELECT id, slug FROM issue_state WHERE project_id = ?').all(pid) as Array<{ id: string; slug: string }>).map((s) => [s.slug, s.id]))
    const proj = [pa, pb].map((p, i) => ({ id: p.id as string, code: codes[i]!, states: states(p.id) }))
    const STATUS = ['backlog', 'todo', 'doing', 'review', 'done', 'canceled'] as const
    const PRIO = ['none', 'low', 'medium', 'high', 'urgent'] as const
    const base = Date.parse('2026-01-01T00:00:00.000Z')
    const at = (i: number) => new Date(base + i * 60_000).toISOString()
    const ins = db.prepare(
      `INSERT INTO issue (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, sequence, body, state_id, priority, assignee, cycle_id, parent_id, spec_ref, start_date, due, estimate, paused, blocked_by_spec_id, blocked_prev_status)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, NULL, 'ceo', ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, 0, 0, NULL, NULL)`,
    )
    db.transaction(() => {
      for (let i = 0; i < ISSUES; i++) {
        const p = proj[i % 2]!
        const n = Math.floor(i / 2) + 2
        const status = STATUS[i % STATUS.length]!
        ins.run(`${tag}J${String(i).padStart(19, '0')}`, `${p.code}-${n}`, p.id, `Liste işi ${i}`, status, 'internal', at(i), at(i), n, 'gövde '.repeat(20), p.states[status], PRIO[i % PRIO.length], i % 3 === 0 ? 'ceo' : null)
      }
      const upd = db.prepare('UPDATE project_counter SET next = ? WHERE project_id = ? AND kind = ?')
      for (const p of proj) upd.run(ISSUES / 2 + 10, p.id, 'issue')
    })()
  } finally {
    db.close()
  }

  const total = ((await api.ok(api.call('GET', '/issues?limit=1'))).json.total as number | undefined) ?? 0
  expect(total).toBeGreaterThanOrEqual(ISSUES)
  // Sunucu süzgeci: öncelik + atanan + sıralama toplamı süzgeçli sayıdır.
  const urgentMine = (await api.ok(api.call('GET', `/issues?project=${codes.join(',')}&f.priority=urgent&f.assignee=ceo&sort=sequence:asc&limit=5`))).json
  expect(urgentMine.total).toBeGreaterThan(0)
  expect(urgentMine.total).toBeLessThan(ISSUES / 4)
  expect(urgentMine.items.length).toBeLessThanOrEqual(5)

  // CEO kovası (600 istek/dk) önceki testlerden dolu olabilir: 429 bitene dek bekle.
  await expect.poll(async () => (await api.call('GET', '/counters')).status, { message: 'CEO kovası açılmadı', timeout: 90_000, intervals: [2_000] }).not.toBe(429)

  let calls: Array<{ path: string; query: string; status: number }> = []
  ceo.on('response', (r) => {
    if (!r.url().includes('/api/v1/')) return
    const u = new URL(r.url())
    calls.push({ path: u.pathname.replace('/api/v1', ''), query: u.search, status: r.status() })
  })
  const load = async (path: string): Promise<number> => {
    calls = []
    await ceo.goto('about:blank')
    await ceo.goto(path, { waitUntil: 'commit' })
    await expect(ceo.getByRole('button', { name: /Liste işi \d+, önizle/ }).first()).toBeVisible({ timeout: 60_000 })
    return ceo.evaluate(() => performance.now())
  }
  const loadPerCpu = loadavg()[0]! / cpus().length
  await load('/isler') // ısınma
  const issueCalls = calls.filter((c) => c.path === '/issues')
  console.warn('[perf] /isler ısınma istekleri:', JSON.stringify(calls.map((c) => `${c.path}${c.query} ${c.status}`)))
  // Tüm işler sayfa sayfa çekilmez: sunucu sayfası (limit=100), 429 yok.
  expect(calls.filter((c) => c.status === 429)).toHaveLength(0)
  expect(issueCalls.length).toBeLessThanOrEqual(2)
  for (const c of issueCalls) expect(c.query).not.toContain('limit=200')

  const runs: number[] = []
  for (let i = 0; i < 3; i++) runs.push(await load('/isler'))
  const median = [...runs].sort((a, b) => a - b)[1]!

  // Süzgeçli ve sıralı yükleme de sunucu sayfasıdır (URL süzgeci -> sorgu).
  const filtered: number[] = []
  for (let i = 0; i < 3; i++) filtered.push(await load('/isler?f.priority=urgent&f.assignee=ceo&s=priority:desc'))
  const fmedian = [...filtered].sort((a, b) => a - b)[1]!
  const fcalls = calls.filter((c) => c.path === '/issues')
  expect(fcalls.some((c) => c.query.includes('f.priority=urgent') && c.query.includes('f.assignee=ceo') && c.query.includes('sort=priority%3Aasc'))).toBe(true)

  const dir = join(here, '../../reports')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'isler-5k.md'),
    `# /isler ilk anlamlı içerik (WP-18)\n\n- Tohum: ${ISSUES} iş (toplu SQL), 2 proje; ısınma 1 + ölçüm 3.\n- Ölçüt: gezinme başlangıcından ilk iş satırı görünene kadar.\n- Süzgeçsiz (ms): ${runs.map((r) => r.toFixed(0)).join(', ')}; medyan **${median.toFixed(0)} ms** (hedef < ${BUDGET_MS} ms)\n- Süzgeçli+sıralı (öncelik=acil, atanan=CEO) (ms): ${filtered.map((r) => r.toFixed(0)).join(', ')}; medyan ${fmedian.toFixed(0)} ms\n- Makine yükü (1 dk ort. / çekirdek): ${loadPerCpu.toFixed(2)}${loadPerCpu > MAX_LOAD ? ' (ölçüm yük altında: geçerlilik dışı, eşik uygulanmadı)' : ''}\n- Not: liste sunucu sayfasıdır (limit=100), süre iş sayısıyla doğrusal artmaz.\n`,
  )
  console.warn(`[perf] /isler 5k: ${runs.map((r) => r.toFixed(0)).join(', ')} ms; medyan ${median.toFixed(0)} ms; süzgeçli medyan ${fmedian.toFixed(0)} ms`)
  test.info().annotations.push({ type: 'load-per-cpu', description: loadPerCpu.toFixed(2) })
  if (loadPerCpu <= MAX_LOAD) {
    expect(median).toBeLessThan(BUDGET_MS)
    expect(fmedian).toBeLessThan(BUDGET_MS)
  }
})
