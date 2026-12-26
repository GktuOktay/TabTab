import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MIGRATIONS_DIR, loadMigrationBundle, migrate } from '../../src/db/migrate.js'
import { lintMigrations } from '../../src/db/migration-lint.js'
import { tempDb } from './testdb.js'

const TAG = '3700_recovery_key'
const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

describe('spec-0025 AC-10: 3700 kurtarma anahtarı', () => {
  it('yalnız iki boş geçilebilir sütun ekler, linterden geçer; mevcut hesap aynen kalır', () => {
    const full = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    const sql = full.entries.find((e) => e.tag === TAG)!.sql
    expect(sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean)).toEqual([
      'ALTER TABLE `ceo_user` ADD `recovery_key_hash` text',
      'ALTER TABLE `ceo_user` ADD `recovery_key_created_at` text',
    ])
    expect(lintMigrations(full.entries.map((e) => ({ name: e.tag, sql: e.sql })))).toEqual([])

    const old = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(old, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, old, { recursive: true })
    const later = full.entries.map((e) => e.tag).slice(full.entries.findIndex((e) => e.tag === TAG))
    const journal = JSON.parse(readFileSync(join(old, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }
    journal.entries = journal.entries.filter((e) => !later.includes(e.tag))
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify(journal))
    for (const t of later) rmSync(join(old, `${t}.sql`))

    const t = tempDb({ migrated: false })
    cleanups.push(t.cleanup)
    migrate(t.db, { dir: old })
    t.db.prepare("INSERT INTO ceo_user (id, display_name, created_at, username, password_hash) VALUES ('ceo', 'CEO', 'x', 'ceo', 'scrypt$eski')").run()
    expect(migrate(t.db).applied).toEqual(later)
    expect(t.db.prepare('SELECT username, password_hash, recovery_key_hash, recovery_key_created_at FROM ceo_user').get()).toEqual({ username: 'ceo', password_hash: 'scrypt$eski', recovery_key_hash: null, recovery_key_created_at: null })
  })
})
