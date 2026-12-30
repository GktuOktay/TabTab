import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getTableColumns, getTableName } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MIGRATIONS_DIR, loadMigrationBundle, migrate } from '../../src/db/migrate.js'
import { lintMigrations } from '../../src/db/migration-lint.js'
import * as schema from '../../src/db/schema.js'
import type { Db } from '../../src/db/connection.js'
import { tempDb } from './testdb.js'

const TAG = '3800_spec_signature_source'
const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const mk = (migrated = true) => {
  const t = tempDb({ migrated })
  cleanups.push(t.cleanup)
  return t.db
}
const addProject = (db: Db, id: string, code: string): void => {
  db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, 'P', '2026-01-01', '2026-12-31', 'x', 'x')").run(id, code)
}
const sources = (db: Db): unknown[] => db.prepare('SELECT id, spec_signature_source AS s FROM project ORDER BY id').all()

describe('spec-0046 AC-1: proje imza kaynağı', () => {
  it('boş veritabanı: sütun boş olamaz, varsayılanı tabtab; başka değer reddedilir', () => {
    const db = mk()
    addProject(db, 'p1', 'AA')
    expect(sources(db)).toEqual([{ id: 'p1', s: 'tabtab' }])
    db.prepare("UPDATE project SET spec_signature_source = 'git'").run()
    expect(() => db.prepare("UPDATE project SET spec_signature_source = 'other'").run()).toThrow(/CHECK/)
    expect(() => db.prepare('UPDATE project SET spec_signature_source = NULL').run()).toThrow(/NOT NULL/)
  })

  it('bir önceki migration\'daki dolu veritabanı: var olan her proje tabtab olur', () => {
    const full = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    expect(lintMigrations(full.entries.map((e) => ({ name: e.tag, sql: e.sql })))).toEqual([])
    const old = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(old, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, old, { recursive: true })
    const at = full.entries.findIndex((e) => e.tag === TAG)
    expect(full.entries[at - 1]?.tag).toBe('3700_recovery_key')
    const later = full.entries.slice(at).map((e) => e.tag)
    const journal = JSON.parse(readFileSync(join(old, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }
    journal.entries = journal.entries.filter((e) => !later.includes(e.tag))
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify(journal))
    for (const t of later) rmSync(join(old, `${t}.sql`))
    // Önceki sürümün tetikleyicileri yeni sütunu bilmez.
    writeFileSync(join(old, 'triggers.sql'), readFileSync(join(old, 'triggers.sql'), 'utf8').replace(/CREATE TRIGGER f1_issue_start_guard[\s\S]*?END;\n/g, ''))

    const db = mk(false)
    migrate(db, { dir: old })
    addProject(db, 'p1', 'AA')
    addProject(db, 'p2', 'BB')
    expect(migrate(db).applied).toEqual(later)
    expect(sources(db)).toEqual([{ id: 'p1', s: 'tabtab' }, { id: 'p2', s: 'tabtab' }])
  })

  it('drizzle şeması project sütunlarına eşittir', () => {
    const db = mk()
    const sqlCols = (db.pragma(`table_info(${getTableName(schema.project)})`) as Array<{ name: string }>).map((c) => c.name).sort()
    expect(Object.values(getTableColumns(schema.project)).map((c) => c.name).sort()).toEqual(sqlCols)
    expect(sqlCols).toContain('spec_signature_source')
  })
})
