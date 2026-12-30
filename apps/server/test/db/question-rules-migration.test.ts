import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getTableColumns, getTableName } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MIGRATIONS_DIR, loadMigrationBundle, migrate } from '../../src/db/migrate.js'
import { lintMigrations } from '../../src/db/migration-lint.js'
import * as schema from '../../src/db/schema.js'
import { tempDb } from './testdb.js'

const TAG = '4000_question_rules'
const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

describe('spec-0042 AC-1: soru kuralları migration', () => {
  it('dolu veritabanı: her ajan warn, eski soru maliyetsiz; kolona başka değer yazılamaz; şema sütunlara eşit', () => {
    const full = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    expect(lintMigrations(full.entries.map((e) => ({ name: e.tag, sql: e.sql })))).toEqual([])
    const old = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(old, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, old, { recursive: true })
    const at = full.entries.findIndex((e) => e.tag === TAG)
    expect(full.entries[at - 1]?.tag).toBe('3900_agent_usage')
    const later = full.entries.slice(at).map((e) => e.tag)
    const journal = JSON.parse(readFileSync(join(old, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }
    journal.entries = journal.entries.filter((e) => !later.includes(e.tag))
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify(journal))
    for (const t of later) rmSync(join(old, `${t}.sql`))

    const t = tempDb({ migrated: false })
    cleanups.push(t.cleanup)
    const db = t.db
    migrate(db, { dir: old })
    db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('p1', 'AA', 'P', '2026-01-01', '2026-12-31', 'x', 'x')").run()
    db.prepare("INSERT INTO agent (id, display_name, created_at) VALUES ('eski', 'A', 'x')").run()
    db.prepare("INSERT INTO question (id, key, project_id, title, status, visibility, created_at, updated_at, created_by, body, asked_by) VALUES ('q1', 'AA-S1', 'p1', 'T', 'open', 'internal', 'x', 'x', 'eski', '', 'eski')").run()
    expect(migrate(db).applied).toEqual(later)
    expect(db.prepare('SELECT question_rules FROM agent').all()).toEqual([{ question_rules: 'warn' }])
    expect(db.prepare('SELECT rollback_cost FROM question').all()).toEqual([{ rollback_cost: null }])
    db.prepare("UPDATE agent SET question_rules = 'reject'").run()
    expect(() => db.prepare("UPDATE agent SET question_rules = 'off'").run()).toThrow(/CHECK/)
    expect(() => db.prepare('UPDATE agent SET question_rules = NULL').run()).toThrow(/NOT NULL/)
    const sqlCols = (db.pragma(`table_info(${getTableName(schema.agent)})`) as Array<{ name: string }>).map((c) => c.name).sort()
    expect(Object.values(getTableColumns(schema.agent)).map((c) => c.name).sort()).toEqual(sqlCols)
  })
})
