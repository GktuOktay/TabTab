import { afterEach, describe, expect, it } from 'vitest'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_MIGRATIONS_DIR, loadMigrationBundle, migrate } from '../../src/db/migrate.js'
import { tempDb } from '../db/testdb.js'

// spec-0018 AC-11: 3600 (beş indeks) ve 3601 (arşiv hizalama) migration'ları.
const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const mk = (opts?: Parameters<typeof tempDb>[0]) => {
  const t = tempDb(opts)
  cleanups.push(t.cleanup)
  return t
}
const NOW = '2026-12-01T10:00:00.000Z'
const FIVE = ['question_option_question_idx', 'decision_question_idx', 'p_issue_proj', 'p_issue_status', 'p_q_open']

/** 3600'den önceki sürüme kadar kurulmuş DB (3600 ve sonrası paketten çıkarılır). */
function dbBefore3600() {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-perf-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const old = join(dir, 'old')
  cpSync(DEFAULT_MIGRATIONS_DIR, old, { recursive: true })
  const j = JSON.parse(readFileSync(join(old, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string; idx: number }> }
  const later = j.entries.filter((e) => e.idx >= 3600).map((e) => e.tag)
  j.entries = j.entries.filter((e) => e.idx < 3600)
  writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify(j))
  for (const t of later) rmSync(join(old, `${t}.sql`))
  const t = mk({ migrated: false })
  migrate(t.db, { dir: old })
  return { ...t, later }
}
const addProject = (db: ReturnType<typeof mk>['db'], id: string, status: string, archivedAt: string | null) =>
  db.prepare("INSERT INTO project (id, code, title, status, start_date, target_date, created_at, updated_at, archived_at) VALUES (?, ?, 'P', ?, '2026-01-01', '2027-01-01', ?, '2026-12-02T00:00:00.000Z', ?)").run(id, id.replace(/\d/g, (d) => String.fromCharCode(65 + Number(d))).toUpperCase().padEnd(2, 'X'), status, NOW, archivedAt)
const archivedAtOf = (db: ReturnType<typeof mk>['db'], id: string) => (db.prepare('SELECT archived_at a FROM project WHERE id = ?').get(id) as { a: string | null }).a
const plan = (db: ReturnType<typeof mk>['db'], sql: string) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((r) => r.detail).join('\n')

describe('spec-0018 AC-11 migration içeriği', () => {
  it('3600 yalnız beş CREATE INDEX; 3601 yalnız iki UPDATE; ikisi günlükte', () => {
    const b = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    const strip = (s: string) => s.split('--> statement-breakpoint').map((x) => x.replace(/^--(?!>)[^\n]*\n/gm, '').trim()).filter(Boolean)
    const e3600 = b.entries.find((e) => e.tag === '3600_archive_perf_indexes')!
    const e3601 = b.entries.find((e) => e.tag === '3601_archive_align')!
    expect(e3600).toBeDefined()
    expect(e3601).toBeDefined()
    expect(b.entries.map((e) => e.idx).filter((i) => i >= 3600 && i < 3700)).toEqual([3600, 3601])
    const s0 = strip(e3600.sql)
    expect(s0).toHaveLength(5)
    expect(s0.every((s) => /^CREATE INDEX /.test(s))).toBe(true)
    const s1 = strip(e3601.sql)
    expect(s1).toHaveLength(2)
    expect(s1.every((s) => /^UPDATE `project` /.test(s))).toBe(true)
  })

  it('boş veritabanında hatasız; beş indeks var; ikinci koşu bir şey uygulamaz', () => {
    const { db } = mk()
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as Array<{ name: string }>).map((r) => r.name)
    for (const n of FIVE) expect(names).toContain(n)
    expect(migrate(db).applied).toEqual([])
    expect((db.prepare('SELECT COUNT(*) c FROM project').get() as { c: number }).c).toBe(0)
  })
})

describe('spec-0018 AC-11 3601 hizalama (D-2)', () => {
  it('uyumsuz satırlar hizalanır, uyumlulara dokunulmaz', () => {
    const { db, later } = dbBefore3600()
    addProject(db, 'a1', 'archived', null) // uyumsuz: arşivli ama zaman damgası yok
    addProject(db, 'a2', 'archived', '2026-11-20T00:00:00.000Z') // uyumlu: değişmez
    addProject(db, 'a3', 'active', '2026-11-21T00:00:00.000Z') // uyumsuz: etkin ama arşiv damgalı
    addProject(db, 'a4', 'active', null) // uyumlu
    addProject(db, 'a5', 'paused', '2026-11-22T00:00:00.000Z') // uyumsuz
    addProject(db, 'a6', 'done', null) // uyumlu
    expect(migrate(db).applied).toEqual(later)
    expect(archivedAtOf(db, 'a1')).toBe('2026-12-02T00:00:00.000Z') // updated_at
    expect(archivedAtOf(db, 'a2')).toBe('2026-11-20T00:00:00.000Z')
    expect(archivedAtOf(db, 'a3')).toBeNull()
    expect(archivedAtOf(db, 'a4')).toBeNull()
    expect(archivedAtOf(db, 'a5')).toBeNull()
    expect(archivedAtOf(db, 'a6')).toBeNull()
  })

  it('yalnız uyumlu satırlar varsa hiçbir satır değişmez', () => {
    const { db } = dbBefore3600()
    addProject(db, 'b1', 'archived', '2026-11-20T00:00:00.000Z')
    addProject(db, 'b2', 'active', null)
    const before = db.prepare('SELECT * FROM project ORDER BY id').all()
    migrate(db)
    // Sonraki migration yalnız varsayılanlı bir sütun ekler.
    expect(db.prepare('SELECT * FROM project ORDER BY id').all()).toEqual(before.map((r) => ({ ...(r as object), spec_signature_source: 'tabtab' })))
  })

  it('boş veritabanı (eski sürümden) hatasız geçer', () => {
    const { db, later } = dbBefore3600()
    expect(migrate(db).applied).toEqual(later)
  })
})

describe('spec-0018 AC-11 EXPLAIN QUERY PLAN', () => {
  // Gerçek sorgu biçimleri: questions/repo.ts + core/paging.ts, dashboard/service.ts, work/repo.ts, kanıt dosyası §3. Planlayıcı çok az satırda tarama seçebileceğinden satırlar eklenir ve ANALYZE koşulur.
  function seeded() {
    const t = mk()
    const { db } = t
    addProject(db, 'pr1', 'active', null)
    db.pragma('foreign_keys = OFF')
    const iq = db.prepare("INSERT INTO question (id, key, project_id, title, status, created_at, updated_at, created_by, asked_by, clarification) VALUES (?, ?, 'pr1', 'S', ?, ?, ?, 'ceo', 'ceo', 0)")
    const io = db.prepare("INSERT INTO question_option (id, question_id, label, position) VALUES (?, ?, 'A', 0)")
    const ii = db.prepare("INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, sort_key, archived_at, state_id) VALUES (?, ?, 'pr1', 'I', ?, ?, ?, 'ceo', ?, ?, ?, 'st')")
    const idc = db.prepare("INSERT INTO decision (id, key, project_id, title, status, created_at, updated_at, created_by, question_id) VALUES (?, ?, 'pr1', 'D', 'accepted', ?, ?, 'ceo', ?)")
    db.transaction(() => {
      for (let i = 0; i < 3000; i++) {
        const at = new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString()
        iq.run(`q${i}`, `K-S${i}`, i % 20 === 0 ? 'open' : 'answered', at, at)
        io.run(`o${i}`, `q${i}`)
        idc.run(`d${i}`, `K-D${i}`, at, at, `q${i}`)
        ii.run(`i${i}`, `K-${i}`, ['todo', 'doing', 'done', 'blocked'][i % 4]!, at, at, i + 1, String(i).padStart(8, '0'), i % 50 === 0 ? at : null)
      }
    })()
    db.exec('ANALYZE')
    return db
  }

  it('soru listesi sayfası ve açık sayaçlar p_q_open kullanır', () => {
    const db = seeded()
    expect(plan(db, "SELECT q.id FROM question q WHERE q.status = 'open' AND q.clarification = 0 AND q.archived_at IS NULL ORDER BY q.updated_at DESC, q.id ASC LIMIT 50")).toContain('p_q_open')
    expect(plan(db, "SELECT COUNT(*) AS c FROM question q WHERE q.status = 'open' AND q.clarification = 0 AND q.archived_at IS NULL")).toContain('p_q_open')
    expect(plan(db, "SELECT COUNT(*) AS c FROM question q WHERE q.status = 'open' AND q.archived_at IS NULL")).toContain('p_q_open')
  })

  it('soru şıkları question_option_question_idx, karar araması decision_question_idx kullanır', () => {
    const db = seeded()
    expect(plan(db, "SELECT * FROM question_option WHERE question_id = 'q1' ORDER BY position")).toContain('question_option_question_idx')
    expect(plan(db, "SELECT id FROM decision WHERE question_id = 'q1' ORDER BY rowid LIMIT 1")).toContain('decision_question_idx')
  })

  it('pano ve iş listesi iş indekslerini kullanır', () => {
    const db = seeded()
    expect(plan(db, "SELECT i.project_id AS pid, COUNT(*) AS c FROM issue i WHERE i.archived_at IS NULL AND i.status NOT IN ('done','canceled') GROUP BY i.project_id")).toContain('p_issue_proj')
    expect(plan(db, "SELECT i.project_id AS pid, SUM(CASE WHEN i.status = 'blocked' THEN 1 ELSE 0 END) AS bl FROM issue i WHERE i.archived_at IS NULL GROUP BY i.project_id")).toContain('p_issue_proj')
    expect(plan(db, "SELECT COUNT(*) AS c FROM issue i WHERE i.archived_at IS NULL AND i.status IN ('doing')")).toMatch(/p_issue_(proj|status)/)
    expect(plan(db, "SELECT i.id FROM issue i WHERE i.archived_at IS NULL AND i.status IN ('doing') ORDER BY i.updated_at DESC, i.id ASC LIMIT 50")).toContain('p_issue_status')
  })
})
