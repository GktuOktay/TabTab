import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cpus, loadavg } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from '../../support/fixtures.js'
import { projectCode, runTag } from '../../support/seed.js'

// WP-18 kalanları: 5 000 işle /plan (yol haritası çubuğu) ve /projeler (proje kartı sayaçları) ilk anlamlı içerik < 1 sn (medyan, 3 ölçüm).
// İki sayfa da sunucu özetini kullanır (`GET /plan/summary`, `GET /projects/summary`): tüm işler istemciye çekilmez (limit=200 imleç döngüsü yok).
// Tohum: toplu SQL (isler-5k ile aynı yöntem) + proje başına 3 cycle ve 3 modül. Sonuç `e2e/reports/plan-projeler-5k.md`.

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

test('WP-18: 5 bin işle /plan ve /projeler ilk içerik < 1 sn (medyan, 3 ölçüm); işler tek tek çekilmez', async ({ ceo, api }) => {
  test.setTimeout(240_000)
  const tag = runTag()
  const codes = [projectCode('PP'), projectCode('PP')]
  const pa = await api.project(codes[0]!, 'Plan A')
  const pb = await api.project(codes[1]!, 'Plan B')
  const db = new Database(process.env.E2E_DB!)
  db.pragma('busy_timeout = 15000')
  try {
    const states = (pid: string) => Object.fromEntries((db.prepare('SELECT id, slug FROM issue_state WHERE project_id = ?').all(pid) as Array<{ id: string; slug: string }>).map((s) => [s.slug, s.id]))
    const proj = [pa, pb].map((p, i) => ({ id: p.id as string, code: codes[i]!, states: states(p.id), cycles: [] as string[], modules: [] as string[] }))
    const base = Date.parse('2026-01-01T00:00:00.000Z')
    const at = (i: number) => new Date(base + i * 60_000).toISOString()
    const cyc = db.prepare(
      `INSERT INTO cycle (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, start, "end", description) VALUES (?, ?, ?, NULL, ?, ?, 'internal', ?, ?, 1, NULL, 'ceo', ?, ?, '')`,
    )
    const mod = db.prepare(
      `INSERT INTO module (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, start, "end", description, lead) VALUES (?, ?, ?, NULL, ?, ?, 'internal', ?, ?, 1, NULL, 'ceo', ?, ?, '', NULL)`,
    )
    const ins = db.prepare(
      `INSERT INTO issue (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, sequence, body, state_id, priority, assignee, cycle_id, parent_id, spec_ref, start_date, due, estimate, paused, blocked_by_spec_id, blocked_prev_status)
       VALUES (?, ?, ?, NULL, ?, ?, 'internal', ?, ?, 1, NULL, 'ceo', ?, ?, ?, 'none', NULL, ?, NULL, NULL, NULL, NULL, 0, 0, NULL, NULL)`,
    )
    const link = db.prepare('INSERT INTO issue_module (issue_id, module_id) VALUES (?, ?)')
    const STATUS = ['backlog', 'todo', 'doing', 'review', 'done', 'canceled'] as const
    db.transaction(() => {
      proj.forEach((p, pi) => {
        for (let k = 0; k < 3; k++) {
          const cid = `${tag}C${pi}${String(k).padStart(18, '0')}`
          const mid = `${tag}M${pi}${String(k).padStart(18, '0')}`
          cyc.run(cid, `CY-${k + 1}`, p.id, `Döngü ${k + 1}`, k === 1 ? 'active' : 'planned', at(0), at(0), `2026-0${k + 1}-01`, `2026-0${k + 1}-28`)
          mod.run(mid, `MD-${k + 1}`, p.id, `Modül ${k + 1}`, 'active', at(0), at(0), `2026-0${k + 1}-01`, `2026-0${k + 2}-28`)
          p.cycles.push(cid)
          p.modules.push(mid)
        }
      })
      for (let i = 0; i < ISSUES; i++) {
        const p = proj[i % 2]!
        const n = Math.floor(i / 2) + 2
        const status = STATUS[i % STATUS.length]!
        const id = `${tag}K${String(i).padStart(19, '0')}`
        ins.run(id, `${p.code}-${n}`, p.id, `Plan işi ${i}`, status, at(i), at(i), n, 'gövde '.repeat(20), p.states[status], p.cycles[i % 3])
        link.run(id, p.modules[i % 3])
      }
      const upd = db.prepare('UPDATE project_counter SET next = ? WHERE project_id = ? AND kind = ?')
      for (const p of proj) upd.run(ISSUES / 2 + 10, p.id, 'issue')
    })()
  } finally {
    db.close()
  }

  // Sunucu özeti: SQL toplamı doğru (iki projede toplam 5 000 iş, hepsi bir cycle'da).
  const plan = (await api.ok(api.call('GET', `/plan/summary?project=${codes.join(',')}`))).json as { rows: Array<{ kind: string; total: number }> }
  expect(plan.rows.filter((r) => r.kind === 'cycle').reduce((a, r) => a + r.total, 0)).toBe(ISSUES)
  const ps = (await api.ok(api.call('GET', '/projects/summary'))).json as { items: Array<{ projectId: string; openIssues: number }> }
  expect(ps.items.find((x) => x.projectId === pa.id)!.openIssues).toBeGreaterThan(1000)

  await expect.poll(async () => (await api.call('GET', '/counters')).status, { message: 'CEO kovası açılmadı', timeout: 90_000, intervals: [2_000] }).not.toBe(429)

  let calls: Array<{ path: string; query: string; status: number }> = []
  ceo.on('response', (r) => {
    if (!r.url().includes('/api/v1/')) return
    const u = new URL(r.url())
    calls.push({ path: u.pathname.replace('/api/v1', ''), query: u.search, status: r.status() })
  })
  const loadPlan = async (): Promise<number> => {
    calls = []
    await ceo.goto('about:blank')
    await ceo.goto('/plan', { waitUntil: 'commit' })
    await expect(ceo.locator('a.wk-gbar').first()).toBeVisible({ timeout: 60_000 })
    return ceo.evaluate(() => performance.now())
  }
  const loadProjects = async (): Promise<number> => {
    calls = []
    await ceo.goto('about:blank')
    await ceo.goto('/projeler', { waitUntil: 'commit' })
    await expect(ceo.locator('.pcard-cnt b').first()).not.toHaveText('0', { timeout: 60_000 })
    return ceo.evaluate(() => performance.now())
  }
  const measure = async (load: () => Promise<number>) => {
    await load() // ısınma
    const warm = [...calls]
    expect(warm.filter((c) => c.status === 429)).toHaveLength(0)
    // İşler tek tek çekilmez: iş listesi isteği yok ya da en çok bir sayfa; limit=200 imleç döngüsü yok.
    expect(warm.filter((c) => c.path === '/issues' && c.query.includes('limit=200'))).toHaveLength(0)
    expect(warm.filter((c) => c.path === '/issues').length).toBeLessThanOrEqual(1)
    const runs: number[] = []
    for (let i = 0; i < 3; i++) runs.push(await load())
    return { runs, median: [...runs].sort((a, b) => a - b)[1]!, calls: warm.length }
  }
  const loadPerCpu = loadavg()[0]! / cpus().length
  const p1 = await measure(loadPlan)
  const p2 = await measure(loadProjects)

  const dir = join(here, '../../reports')
  mkdirSync(dir, { recursive: true })
  const fmt = (m: { runs: number[]; median: number; calls: number }) => `${m.runs.map((r) => r.toFixed(0)).join(', ')} ms; medyan **${m.median.toFixed(0)} ms** (hedef < ${BUDGET_MS} ms); ilk yükleme ${m.calls} API isteği`
  writeFileSync(
    join(dir, 'plan-projeler-5k.md'),
    `# /plan ve /projeler ilk anlamlı içerik (WP-18)\n\n- Tohum: ${ISSUES} iş, 2 proje, projede 3 cycle + 3 modül (toplu SQL); ısınma 1 + ölçüm 3.\n- /plan (ilk yol haritası çubuğu): ${fmt(p1)}\n- /projeler (ilk proje kartı sayaçları): ${fmt(p2)}\n- Makine yükü (1 dk ort. / çekirdek): ${loadPerCpu.toFixed(2)}${loadPerCpu > MAX_LOAD ? ' (ölçüm yük altında: geçerlilik dışı, eşik uygulanmadı)' : ''}\n- Not: iki sayfa sunucu özetini (SQL toplamı) kullanır; süre iş sayısıyla doğrusal artmaz.\n`,
  )
  console.warn(`[perf] /plan 5k: ${p1.runs.map((r) => r.toFixed(0)).join(', ')} ms; medyan ${p1.median.toFixed(0)} ms; /projeler: ${p2.runs.map((r) => r.toFixed(0)).join(', ')} ms; medyan ${p2.median.toFixed(0)} ms`)
  test.info().annotations.push({ type: 'load-per-cpu', description: loadPerCpu.toFixed(2) })
  if (loadPerCpu <= MAX_LOAD) {
    expect(p1.median).toBeLessThan(BUDGET_MS)
    expect(p2.median).toBeLessThan(BUDGET_MS)
  }
})
