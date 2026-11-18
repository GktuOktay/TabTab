import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getTableColumns, getTableName } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { pragmaValue } from '../../src/db/connection.js'
import { DEFAULT_MIGRATIONS_DIR, MigrationError, loadMigrationBundle, migrate, migrationState } from '../../src/db/migrate.js'
import * as schema from '../../src/db/schema.js'
import { dbReadyCheck } from '../../src/db/ready.js'
import { openDatabase } from '../../src/db/connection.js'
import { fakeClock } from '../helpers.js'
import { tempDb } from './testdb.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const mk = (opts?: Parameters<typeof tempDb>[0]) => {
  const t = tempDb(opts)
  cleanups.push(t.cleanup)
  return t
}

describe('T-7 pragma ve şema', () => {
  it('WAL, synchronous=FULL, foreign_keys, busy_timeout', () => {
    const { db } = mk()
    expect(pragmaValue(db, 'journal_mode')).toBe('wal')
    expect(pragmaValue(db, 'synchronous')).toBe(2) // FULL
    expect(pragmaValue(db, 'foreign_keys')).toBe(1)
    expect(pragmaValue(db, 'busy_timeout')).toBe(5000)
    expect(pragmaValue(db, 'wal_autocheckpoint')).toBe(1000)
    expect(pragmaValue(db, 'journal_size_limit')).toBe(67108864)
  })

  it('§6.1 tabloları var', () => {
    const { db } = mk()
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name)
    for (const t of ['project', 'project_key_alias', 'project_link', 'phase', 'issue_state', 'label', 'cycle', 'module', 'issue', 'issue_label', 'issue_module', 'issue_relation', 'issue_activity', 'comment', 'question', 'question_option', 'question_answer', 'decision', 'decision_option', 'spec', 'spec_version', 'spec_gate', 'gate_result', 'spec_finding', 'signature', 'approval', 'expectation', 'agent_cursor', 'record_link', 'ceo_user', 'webauthn_credential', 'enroll_code', 'session', 'webauthn_challenge', 'agent', 'agent_token', 'idempotency_key', 'audit_event', 'audit_anchor', 'project_counter', 'job_run', 'notification']) {
      expect(names).toContain(t)
    }
  })

  it('drizzle şeması SQL sütunlarıyla uyuşur (sapma koruması)', () => {
    const { db } = mk()
    for (const value of Object.values(schema)) {
      const table = value as SQLiteTable
      const name = getTableName(table)
      const sqlCols = (db.pragma(`table_info(${name})`) as Array<{ name: string }>).map((c) => c.name).sort()
      const tsCols = Object.values(getTableColumns(table)).map((c) => c.name).sort()
      expect(tsCols, name).toEqual(sqlCols)
    }
  })

  it('ceo_user tek satır (CHECK id=ceo)', () => {
    const { db } = mk()
    db.prepare("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo','CEO','2026-11-18T00:00:00Z')").run()
    expect(() => db.prepare("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('x','CEO','2026-11-18T00:00:00Z')").run()).toThrow(/CHECK/)
  })
})

describe('T-7 migration sarmalayıcısı (§14.1)', () => {
  it('idempotent: ikinci çalıştırma uygulanacak migration bulmaz, tetikleyiciler yerinde', () => {
    const { db } = mk()
    const r = migrate(db)
    expect(r.applied).toEqual([])
    expect(r.triggers.sort()).toEqual([...loadMigrationBundle().expectedTriggers].sort())
    expect(r.triggers).toEqual(expect.arrayContaining(['audit_chain_link', 'audit_no_delete', 'audit_no_update']))
    expect(migrationState(db)).toMatchObject({ upToDate: true, triggersOk: true })
    expect(pragmaValue(db, 'foreign_keys')).toBe(1)
  })

  it('silinmiş tetikleyici yeniden başlatmada geri gelir (tetikleyici kaybı önlenir, A-4)', () => {
    const { db } = mk()
    db.exec('DROP TRIGGER audit_no_update')
    expect(migrationState(db).triggersOk).toBe(false)
    migrate(db)
    expect(migrationState(db).triggersOk).toBe(true)
  })

  it('tüm tetikleyiciler tablo yeniden yaratan migration sonrası da ayakta; foreign_keys tekrar ON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true })
    const N = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR).entries.length
    // normal (korumasız) tabloyu yeniden yaratan ikinci migration: notification
    writeFileSync(
      join(dir, `${String(N).padStart(4, '0')}_rebuild_notification.sql`),
      'CREATE TABLE notification_new (id text PRIMARY KEY, x text);\nDROP TABLE notification;\nALTER TABLE notification_new RENAME TO notification;\n',
    )
    const j = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8'))
    j.entries.push({ idx: N, version: '6', when: 1763424003000 + N, tag: `${String(N).padStart(4, '0')}_rebuild_notification`, breakpoints: true })
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(j))
    const { db } = mk({ migrated: false })
    const first = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    expect(first.entries.length).toBe(N)
    const r = migrate(db, { dir })
    expect(r.applied).toHaveLength(N + 1)
    expect(r.triggers).toHaveLength(first.expectedTriggers.length)
    expect(pragmaValue(db, 'foreign_keys')).toBe(1)
  })

  it('başarısız migration ROLLBACK eder, tetikleyiciler korunur, foreign_keys ON', () => {
    const { db } = mk()
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true })
    const N = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR).entries.length
    writeFileSync(join(dir, `${String(N).padStart(4, '0')}_bad.sql`), 'CREATE TABLE ok_table (id text);\nINSERT INTO no_such_table VALUES (1);\n')
    const j = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8'))
    j.entries.push({ idx: N, version: '6', when: 1763424003000 + N, tag: `${String(N).padStart(4, '0')}_bad`, breakpoints: true })
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(j))
    expect(() => migrate(db, { dir })).toThrow(MigrationError)
    expect(db.inTransaction).toBe(false)
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name='ok_table'").get()).toBeUndefined()
    expect(migrationState(db).triggersOk).toBe(true)
    expect(pragmaValue(db, 'foreign_keys')).toBe(1)
  })

  it('triggers.sql içindeki yorumlanmış tanım beklenen listeye girmez', () => {
    const { db } = mk()
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true })
    const t = readFileSync(join(dir, 'triggers.sql'), 'utf8').replace(/-- TR-2[\s\S]*?END;\n/, '-- CREATE TRIGGER audit_no_delete (kaldırıldı)\n')
    writeFileSync(join(dir, 'triggers.sql'), t)
    const r = migrate(db, { dir })
    expect(r.triggers).toEqual(expect.arrayContaining(['audit_chain_link', 'audit_no_update']))
    expect(r.triggers).not.toContain('audit_no_delete')
  })

  it('uygulanmış migration dosyası değişirse reddedilir (tampered)', () => {
    const { db } = mk()
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true })
    writeFileSync(join(dir, '0001_notification.sql'), readFileSync(join(dir, '0001_notification.sql'), 'utf8') + '\n-- değişti\n')
    expect(() => migrate(db, { dir })).toThrowError(/değişmiş/)
  })

  it('korunan tabloyu yeniden yaratan migration lint ile reddedilir', () => {
    const { db } = mk()
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true })
    const N = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR).entries.length
    writeFileSync(join(dir, `${String(N).padStart(4, '0')}_evil.sql`), 'ALTER TABLE audit_event RENAME TO audit_event_old;\n')
    const j = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8'))
    j.entries.push({ idx: N, version: '6', when: 1763424003000 + N, tag: `${String(N).padStart(4, '0')}_evil`, breakpoints: true })
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(j))
    try {
      migrate(db, { dir })
      expect.unreachable()
    } catch (e) {
      expect((e as MigrationError).code).toBe('lint')
    }
  })
})

describe('T-7 /readyz DB kontrolü', () => {
  it('hazır DB ok; bekleyen migration ve eksik tetikleyici 503 nedeni', async () => {
    const t = mk()
    const ro = openDatabase(t.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    const check = dbReadyCheck(ro, fakeClock())
    expect((await check.run()).ok).toBe(true)
    t.db.exec('DROP TRIGGER audit_no_delete')
    const r = await check.run()
    expect(r).toMatchObject({ ok: false, detail: 'triggers_missing' })
  })

  it('migrate edilmemiş DB: migration_pending', async () => {
    const t = mk({ migrated: false })
    t.db.exec('CREATE TABLE x (a)') // WAL dosyası oluşsun
    const ro = openDatabase(t.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    expect((await dbReadyCheck(ro, fakeClock()).run()).detail).toMatch(/migration_pending/)
  })

  it('quick_check 10 dk önbelleklenir', async () => {
    const t = mk()
    const ro = openDatabase(t.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    const clock = fakeClock()
    let calls = 0
    const orig = ro.pragma.bind(ro)
    ro.pragma = ((s: string, o?: unknown) => {
      if (s === 'quick_check') calls++
      return orig(s, o as never)
    }) as typeof ro.pragma
    const check = dbReadyCheck(ro, clock)
    await check.run()
    await check.run()
    expect(calls).toBe(1)
    clock.set('2026-11-18T10:11:00.000Z')
    await check.run()
    expect(calls).toBe(2)
  })
})
