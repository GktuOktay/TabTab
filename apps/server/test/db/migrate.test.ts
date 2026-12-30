import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { Logger } from 'pino'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getTableColumns, getTableName } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { pragmaValue, type Db } from '../../src/db/connection.js'
import { DEFAULT_MIGRATIONS_DIR, MigrationError, loadMigrationBundle, migrate, migrationState } from '../../src/db/migrate.js'
import * as schema from '../../src/db/schema.js'
import { QUICK_CHECK_TTL_MS, dbReadyCheck } from '../../src/db/ready.js'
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
    // Veri katmanı kendi yazma bağlantısında beklemeyi 0 yapar: açılış ayarı ayrı bir bağlantıda okunur.
    const db = openDatabase(mk().path)
    cleanups.push(() => db.close())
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

  it('spec-0022 CB-1: başka bağlantı search_fts yazdıktan sonra quick_check yanlış alarm vermez', async () => {
    const t = mk()
    const ro = openDatabase(t.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    const clock = fakeClock()
    const check = dbReadyCheck(ro, clock)
    expect((await check.run()).ok).toBe(true)
    t.db.exec("INSERT INTO search_fts (rowid, title, body) VALUES (1, 'deneme', 'deneme metni')")
    clock.set(new Date(clock.now().getTime() + QUICK_CHECK_TTL_MS).toISOString())
    expect(await check.run()).toMatchObject({ ok: true })
  })

  it('spec-0022 L-1: quick_check bağlantısı açılamazsa db_error; hata önbelleklenmez', async () => {
    const t = mk()
    const ro = openDatabase(t.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    const check = dbReadyCheck(ro, fakeClock())
    expect(migrationState(ro).upToDate).toBe(true) // ro, WAL dosyalarını taşımadan önce açsın
    renameSync(t.path, `${t.path}.tasindi`) // root'ta da açılamaz (chmod'un aksine)
    try {
      expect(migrationState(ro).upToDate).toBe(true) // açık bağlantı çalışıyor: hata yalnız yeni açılıştan
      expect(await check.run()).toEqual({ ok: false, detail: 'db_error' })
    } finally {
      renameSync(`${t.path}.tasindi`, t.path)
    }
    expect(await check.run()).toMatchObject({ ok: true })
  })

  it('quick_check 10 dk önbelleklenir', async () => {
    const t = mk()
    const ro = openDatabase(t.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    const clock = fakeClock()
    const spy = vi.spyOn(Database.prototype, 'pragma')
    cleanups.push(() => spy.mockRestore())
    // quick_check koşan bağlantılar (her biri yeni açılmış olmalı)
    const conns = () => spy.mock.contexts.filter((_, i) => spy.mock.calls[i]![0] === 'quick_check') as Db[]
    const check = dbReadyCheck(ro, clock)
    await check.run()
    expect(conns()).toHaveLength(1)
    await check.run()
    expect(conns()).toHaveLength(1)
    clock.set('2026-11-18T10:11:00.000Z')
    await check.run()
    expect(conns()).toHaveLength(2)
    expect(new Set([ro, ...conns()]).size).toBe(3)
    expect(conns().map((c) => c.open)).toEqual([false, false])
  })

  it('spec-0022 PB-1/CB-2: bozuk DB quick_check_failed; tek warn, en çok 5 satır, sonuçta satır yok', async () => {
    const t = mk()
    // NULL satırlar eklenir, sonra şema NOT NULL'a çevrilir (salt okunur bağlantı CHECK ihlalini raporlamıyor)
    t.db.exec('CREATE TABLE bozuk (n INTEGER)')
    t.db.exec('INSERT INTO bozuk (n) VALUES (NULL), (NULL), (NULL), (NULL), (NULL), (NULL), (NULL)')
    t.db.unsafeMode(true)
    t.db.pragma('writable_schema = ON')
    t.db.exec("UPDATE sqlite_master SET sql = 'CREATE TABLE bozuk (n INTEGER NOT NULL)' WHERE name = 'bozuk'")
    t.db.close()
    const ro = openDatabase(t.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    const warn = vi.fn()
    const check = dbReadyCheck(ro, fakeClock(), undefined, { warn } as unknown as Logger)
    expect(await check.run()).toEqual({ ok: false, detail: 'quick_check_failed' })
    expect(await check.run()).toEqual({ ok: false, detail: 'quick_check_failed' })
    expect(warn).toHaveBeenCalledTimes(1)
    const { rows } = warn.mock.calls[0]![0] as { rows: string[] }
    expect(rows).toHaveLength(5)
    expect(rows[0]).toMatch(/NULL value in bozuk\.n/)
  })

  it('spec-0011 AC-13: 3500 approval_policy yeniden kurar; satırlar aynen, kısıtlar ve tetikleyici sayısı korunur', () => {
    const KINDS = ['git_push', 'git_merge', 'git_tag', 'deploy', 'spec_sign', 'external_message', 'money', 'permanent_delete', 'dependency_add', 'prod_config_change']
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const full = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    const tag = '3500_agent_project_create'
    const later = full.entries.map((e) => e.tag).slice(full.entries.findIndex((e) => e.tag === tag)) // 3500 ve sonrası (spec-0018: 3600/3601 eklendi)
    expect(later[0]).toBe(tag)
    // 3400 DB: 3500 ve sonrası paketten çıkarılır
    const old = join(dir, 'old')
    cpSync(DEFAULT_MIGRATIONS_DIR, old, { recursive: true })
    const j = JSON.parse(readFileSync(join(old, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }
    j.entries = j.entries.filter((e) => !later.includes(e.tag))
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify(j))
    for (const t of later) rmSync(join(old, `${t}.sql`))
    const { db } = mk({ migrated: false })
    migrate(db, { dir: old })
    const ins = db.prepare("INSERT INTO approval_policy (scope, kind, mode, updated_at, updated_by) VALUES (?, ?, ?, '2026-12-01T00:00:00Z', 'ceo')")
    for (const k of KINDS) {
      ins.run('global', k, 'webauthn')
      ins.run('P1', k, 'session')
    }
    const before = db.prepare('SELECT scope, kind, mode, updated_at, updated_by FROM approval_policy ORDER BY scope, kind').all()
    const trig = (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger'").get() as { n: number }).n
    expect(before).toHaveLength(20)
    const r = migrate(db)
    expect(r.applied).toEqual(later)
    expect(db.prepare('SELECT scope, kind, mode, updated_at, updated_by FROM approval_policy ORDER BY scope, kind').all()).toEqual(before)
    expect((db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger'").get() as { n: number }).n).toBe(trig)
    expect(() => ins.run('global', 'git_push', 'auto')).toThrow(/UNIQUE|PRIMARY/)
    expect(() => db.prepare("INSERT INTO approval_policy (scope, kind, mode, updated_at) VALUES ('global','deploy2','auto','x')").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO approval_policy (scope, kind, mode, updated_at) VALUES ('P1','agent_project_create','bogus','x')").run()).toThrow(/CHECK/)
    db.prepare("INSERT INTO approval_policy (scope, kind, mode, updated_at) VALUES ('global','agent_project_create','auto','2026-12-05T00:00:00Z')").run()
    expect(db.prepare("SELECT updated_by FROM approval_policy WHERE kind='agent_project_create'").get()).toEqual({ updated_by: 'ceo' })
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name='project_code_uq'").get()).toBeDefined()
  })

  it('spec-0043 AC-12: dolu veride issue ve issue_relation satırları aynen kalır, task_json boştur', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const full = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    const tag = '4100_issue_task_json'
    const later = full.entries.map((e) => e.tag).slice(full.entries.findIndex((e) => e.tag === tag))
    expect(later[0]).toBe(tag)
    const old = join(dir, 'old')
    cpSync(DEFAULT_MIGRATIONS_DIR, old, { recursive: true })
    const j = JSON.parse(readFileSync(join(old, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }
    j.entries = j.entries.filter((e) => !later.includes(e.tag))
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify(j))
    for (const t of later) rmSync(join(old, `${t}.sql`))
    const { db } = mk({ migrated: false })
    migrate(db, { dir: old })
    const at = '2026-12-01T00:00:00Z'
    db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('p', 'SR', 'P', '2026-01-01', '2026-12-31', ?, ?)").run(at, at)
    db.prepare("INSERT INTO issue_state (id, project_id, slug, name, color, position) VALUES ('s', 'p', 'todo', 'todo', '#000000', 1)").run()
    db.prepare("INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, state_id) VALUES ('i1', 'SR-1', 'p', 'İş', 'todo', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 'ceo', 1, 's')").run()
    db.prepare("INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, state_id) VALUES ('i2', 'SR-2', 'p', 'İş', 'todo', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 'ceo', 2, 's')").run()
    db.prepare("INSERT INTO issue_relation (id, from_id, to_id, type) VALUES ('r1', 'i1', 'i2', 'blocked_by')").run()
    const before = { issue: db.prepare('SELECT * FROM issue').all() as object[], rel: db.prepare('SELECT * FROM issue_relation').all() }
    expect(migrate(db).applied).toEqual(later)
    expect(db.prepare('SELECT * FROM issue').all()).toEqual(before.issue.map((r) => ({ ...r, task_json: null })))
    expect(db.prepare('SELECT * FROM issue_relation').all()).toEqual(before.rel)
  })

  it('spec-0041 AC-13: eski şemadaki ajanlar taşınır; taşınan ve yeni ajanda iki sınır da boş, sayaç kısıtları geçerli', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const full = loadMigrationBundle(DEFAULT_MIGRATIONS_DIR)
    const tag = '3900_agent_usage'
    const later = full.entries.map((e) => e.tag).slice(full.entries.findIndex((e) => e.tag === tag))
    expect(later[0]).toBe(tag)
    const old = join(dir, 'old')
    cpSync(DEFAULT_MIGRATIONS_DIR, old, { recursive: true })
    const j = JSON.parse(readFileSync(join(old, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }
    j.entries = j.entries.filter((e) => !later.includes(e.tag))
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify(j))
    for (const t of later) rmSync(join(old, `${t}.sql`))
    const { db } = mk({ migrated: false })
    migrate(db, { dir: old })
    const add = (id: string) => db.prepare("INSERT INTO agent (id, display_name, created_at) VALUES (?, 'A', '2026-12-01T00:00:00Z')").run(id)
    add('eski')
    expect(migrate(db).applied).toEqual(later)
    add('yeni')
    expect(db.prepare('SELECT id, daily_request_limit, daily_write_limit FROM agent ORDER BY id').all()).toEqual([
      { id: 'eski', daily_request_limit: null, daily_write_limit: null },
      { id: 'yeni', daily_request_limit: null, daily_write_limit: null },
    ])
    db.prepare("INSERT INTO agent_usage_day (agent_id, day) VALUES ('eski', '2026-12-30')").run()
    expect(db.prepare('SELECT requests, writes FROM agent_usage_day').get()).toEqual({ requests: 0, writes: 0 })
    const usage = (agent: string, day: string, requests: number, writes: number) => () =>
      db.prepare('INSERT INTO agent_usage_day (agent_id, day, requests, writes) VALUES (?, ?, ?, ?)').run(agent, day, requests, writes)
    expect(usage('eski', '2026-12-30', 1, 1)).toThrow(/UNIQUE|PRIMARY/)
    expect(usage('eski', '2026-12-31', -1, 0)).toThrow(/CHECK/)
    expect(usage('eski', '2026-12-31', 0, -1)).toThrow(/CHECK/)
    expect(usage('eski', '31.12.2026', 0, 0)).toThrow(/CHECK/)
    expect(usage('yok', '2026-12-31', 0, 0)).toThrow(/FOREIGN KEY/)
    for (const col of ['daily_request_limit', 'daily_write_limit']) {
      const set = (v: number) => () => db.prepare(`UPDATE agent SET ${col} = ? WHERE id = 'eski'`).run(v)
      expect(set(0)).toThrow(/CHECK/)
      expect(set(1_000_001)).toThrow(/CHECK/)
      set(1_000_000)()
    }
  })
})
