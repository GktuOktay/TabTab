import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileAnchorSpool } from '../../src/audit/anchor-spool.js'
import { AuditService } from '../../src/audit/service.js'
import { verifyAnchors, verifyChain } from '../../src/audit/verify.js'
import { generateToken } from '../../src/agents/token.js'
import { buildApp } from '../../src/app.js'
import { sha256Hex } from '../../src/auth/crypto.js'
import { restoreBackup, type RestoreDeps } from '../../src/backup/restore.js'
import { NotificationService } from '../../src/notifications/service.js'
import { createServices } from '../../src/services.js'
import { memoryLogger, testConfig } from '../helpers.js'
import { domainClock } from '../../src/clock.js'
import { openDatabase } from '../../src/db/connection.js'
import { DEFAULT_MIGRATIONS_DIR, migrate, MigrationError } from '../../src/db/migrate.js'
import { backupSnapshotJob } from '../../src/jobs/handlers.js'
import { runInline } from '../../src/jobs/worker.js'
import { runUpdate, type Current, type UpdaterPorts, type UpdateRunRecord } from '../../src/update/updater.js'
import { auditEnv, readRange } from '../audit/helpers.js'
import { FakeAge } from '../jobs/fake-age.js'
import { NEW, OLD, REPO } from './fakes.js'
import { inTx } from '../audit/helpers.js'
import { SqliteAsyncDb } from '../../src/db/async.js'

// Gerçek SQLite ile geri dönüş: kasıtlı başarısız migration ve sağlıksız yeni imajda veri kaybı YOK, denetim zinciri sağlam.
// Çalışma zamanı (docker) sahte; veritabanı işlemleri üretimdeki kodun kendisi (migrate, VACUUM INTO, restoreBackup).

const cleanups: Array<() => void> = []
const token = generateToken('01KTTTTTTTTTTTTTTTTTTTTTTT')
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

/** Yeni imajın migration klasörü: gerçek klasörün kopyası + ek migration (SQL yazılır, günlüğe eklenir). */
function migrationsWith(extra: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true })
  const jp = join(dir, 'meta', '_journal.json')
  const j = JSON.parse(readFileSync(jp, 'utf8')) as { entries: Array<Record<string, unknown>> }
  // Ek migration her zaman en sona eklenir (paralel numara bantları 0300-0900+ olabilir): numara = en büyük + 1.
  const idx = Math.max(...j.entries.map((e) => e.idx as number)) + 1
  const tag = `${String(idx).padStart(4, '0')}_extra`
  writeFileSync(join(dir, `${tag}.sql`), extra)
  j.entries.push({ idx, version: '6', when: 1763424300000 + idx * 1000, tag, breakpoints: true })
  writeFileSync(jp, JSON.stringify(j))
  return dir
}

class LocalPorts implements UpdaterPorts {
  recorded: UpdateRunRecord | null = null
  running: Current = { image: OLD, version: '1.0.0' }
  healthy = true
  /** Çapa günlüğü/spool'lu kurulum (varsayılan: yok). */
  extra: Partial<RestoreDeps> = {}
  readonly age = new FakeAge()
  constructor(
    private readonly e: ReturnType<typeof auditEnv>,
    private readonly newMigrations: string,
  ) {}
  private get backupDir(): string {
    return join(this.e.dir, 'backups')
  }
  now = (): string => '2026-11-18T10:00:00.000Z'
  sleep = (): Promise<void> => Promise.resolve()
  verify = (): Promise<void> => Promise.resolve()
  current = (): Promise<Current> => Promise.resolve(this.running)
  private withDb<T>(f: (db: ReturnType<typeof openDatabase>) => T): T {
    const db = openDatabase(this.e.path)
    try {
      return f(db)
    } finally {
      db.close()
    }
  }
  setMaintenance(on: boolean): Promise<void> {
    this.withDb((db) => (on ? db.prepare("INSERT OR REPLACE INTO system_flag (key, value, updated_at) VALUES ('maintenance', 'x', 'now')").run() : db.prepare("DELETE FROM system_flag WHERE key = 'maintenance'").run()))
    return Promise.resolve()
  }
  async backup(): Promise<{ encrypted: string; snapshot: string }> {
    const snapshot = join(this.backupDir, 'pre-update-20261118T100000.db')
    const encrypted = join(this.backupDir, 'daily-20261118.db.age')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(this.backupDir, { recursive: true })
    const snap = backupSnapshotJob(this.e.path, { outPath: snapshot })
    if (snap.integrity !== 'ok') throw new Error('integrity')
    await this.age.encrypt(snapshot, encrypted)
    return { encrypted, snapshot }
  }
  pull = (): Promise<void> => Promise.resolve()
  async migrate(): Promise<void> {
    try {
      this.withDb((db) => migrate(db, { dir: this.newMigrations }))
    } catch (e) {
      throw e instanceof MigrationError ? e : new Error(String(e))
    }
  }
  start(image: string, version: string): Promise<void> {
    this.running = { image, version }
    return Promise.resolve()
  }
  health = (): Promise<{ ok: boolean }> => Promise.resolve({ ok: this.running.image === NEW ? this.healthy : true })
  async restore(_old: string, snapshot: string): Promise<void> {
    await restoreBackup({ file: snapshot, dbPath: this.e.path, backupDir: this.backupDir, encryptor: this.age, exec: runInline, clock: { ...domainClock(this.e.clock), nowDate: () => this.e.clock.now() }, ids: this.e.ids, acceptLoss: true, ...this.extra })
  }
  dropSnapshot(s: string): Promise<void> {
    rmSync(s, { force: true })
    return Promise.resolve()
  }
  record(run: UpdateRunRecord): Promise<void> {
    this.recorded = run
    return Promise.resolve()
  }
}

async function setup(extraSql: string) {
  const e = auditEnv({ spool: false })
  cleanups.push(e.cleanup)
  await e.write(5)
  e.db.prepare("INSERT INTO system_flag (key, value, updated_at) VALUES ('canary', 'veri', 'now')").run()
  e.db.pragma('wal_checkpoint(TRUNCATE)')
  const before = { rows: readRange(e.db, 0, 100).map((r) => r.hash), applied: (e.db.prepare('SELECT COUNT(*) c FROM schema_migration').get() as { c: number }).c }
  e.db.close()
  const ports = new LocalPorts(e, migrationsWith(extraSql))
  const inspect = <T>(f: (db: ReturnType<typeof openDatabase>) => T): T => {
    const db = openDatabase(e.path)
    try {
      return f(db)
    } finally {
      db.close()
    }
  }
  const go = () => runUpdate(ports, { repo: REPO, image: NEW, version: '2.0.0', healthAttempts: 2, healthIntervalMs: 0 })
  return { e, ports, before, inspect, go }
}

const tableExists = (db: ReturnType<typeof openDatabase>, name: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined

describe('B4 gerçek SQLite ile otomatik geri dönüş: veri kaybı yok (§11 B4 çıkış ölçütü)', () => {
  it('kasıtlı başarısız migration: rolled_back, tablo/veri/denetim zinciri aynı, geri dönüş anlık görüntüsü silindi, bakım kapalı', async () => {
    const s = await setup('CREATE TABLE half_done (x INTEGER);\nINSERT INTO half_done VALUES (1);\nINSERT INTO table_that_does_not_exist VALUES (1);')
    const r = await s.go()
    expect(r).toMatchObject({ status: 'rolled_back', reason: 'migration başarısız' })
    expect(r.run.steps.find((x) => x.name === 'migrate')).toMatchObject({ ok: false })
    expect(r.run.steps.find((x) => x.name === 'migrate')!.detail).toMatch(/Migration başarısız/)
    s.inspect((db) => {
      expect(tableExists(db, 'half_done')).toBe(false)
      expect((db.prepare('SELECT COUNT(*) c FROM schema_migration').get() as { c: number }).c).toBe(s.before.applied)
      expect(db.prepare("SELECT value FROM system_flag WHERE key='canary'").get()).toEqual({ value: 'veri' })
      expect(db.prepare("SELECT COUNT(*) c FROM system_flag WHERE key='maintenance'").get()).toEqual({ c: 0 })
      const chain = verifyChain(db)
      expect(chain.ok).toBe(true)
      // özgün 5 denetim satırı değişmedi (hash'ler aynı); yalnız `restore` olayı eklendi
      const rows = db.prepare('SELECT hash, action FROM audit_event ORDER BY seq').all() as Array<{ hash: string; action: string }>
      expect(rows.slice(0, 5).map((x) => x.hash)).toEqual(s.before.rows.slice(0, 5))
      expect(rows.at(-1)!.action).toBe('restore')
    })
    expect(s.ports.running.image).toBe(OLD)
    expect(existsSync(join(s.e.dir, 'backups', 'pre-update-20261118T100000.db'))).toBe(false)
    expect(existsSync(join(s.e.dir, 'backups', 'daily-20261118.db.age'))).toBe(true) // şifreli yedek kalır
  })

  it('migration başarılı ama yeni imaj sağlıksız: DB eski şemaya döner (yeni tablo gider), veri ve zincir sağlam', async () => {
    const s = await setup('CREATE TABLE extra_t (x INTEGER);\nINSERT INTO extra_t VALUES (42);')
    s.ports.healthy = false
    const r = await s.go()
    expect(r).toMatchObject({ status: 'rolled_back', reason: 'sağlık denetimi geçmedi' })
    s.inspect((db) => {
      expect(tableExists(db, 'extra_t')).toBe(false)
      expect((db.prepare('SELECT COUNT(*) c FROM schema_migration').get() as { c: number }).c).toBe(s.before.applied)
      expect(db.prepare("SELECT value FROM system_flag WHERE key='canary'").get()).toEqual({ value: 'veri' })
      expect(verifyChain(db).ok).toBe(true)
    })
    expect(s.ports.running).toEqual({ image: OLD, version: '1.0.0' })
  })

  it('başarılı güncelleme: yeni şema kalır, veri aynı, bakım kapalı, zincir sağlam', async () => {
    const s = await setup('CREATE TABLE extra_t (x INTEGER);\nINSERT INTO extra_t VALUES (42);')
    const r = await s.go()
    expect(r.status).toBe('succeeded')
    s.inspect((db) => {
      expect(db.prepare('SELECT x FROM extra_t').get()).toEqual({ x: 42 })
      expect((db.prepare('SELECT COUNT(*) c FROM schema_migration').get() as { c: number }).c).toBe(s.before.applied + 1)
      expect(db.prepare("SELECT value FROM system_flag WHERE key='canary'").get()).toEqual({ value: 'veri' })
      expect(db.prepare("SELECT COUNT(*) c FROM system_flag WHERE key='maintenance'").get()).toEqual({ c: 0 })
      expect(verifyChain(db).ok).toBe(true)
    })
    expect(s.ports.running).toEqual({ image: NEW, version: '2.0.0' })
  })

  it('güncelleme sırasında çapalanmış kayıt varken geri dönüş (yalnız --accept-loss): temiz kabul işareti, çapa denetimi ok, dosyalara dokunulmaz (CB-8, CB-10)', async () => {
    const s = await setup('CREATE TABLE extra_t (x INTEGER);')
    const [spoolDir, anchorsDir, filesDir] = ['spool', 'anchors', 'files'].map((n) => join(s.e.dir, n)) as [string, string, string]
    for (const d of [spoolDir, anchorsDir, filesDir]) mkdirSync(d)
    writeFileSync(join(filesDir, 'dokunma'), 'x')
    s.ports.extra = { spoolDir, anchorsDir, filesDir, spool: new FileAnchorSpool(spoolDir), clock: { nowIso: () => new Date().toISOString(), nowDate: () => new Date() } }
    s.ports.healthy = false
    const migrateOk = s.ports.migrate.bind(s.ports)
    s.ports.migrate = async () => {
      await migrateOk()
      // Yeni imaj bir denetim satırı yazar ve çapalar; toplayıcı günlüğe alır.
      const db = openDatabase(s.e.path)
      const adb = new SqliteAsyncDb(db)
      try {
        const audit = new AuditService({ db: adb, clock: domainClock(s.e.clock), ids: s.e.ids })
        const row = await inTx(adb, () => audit.appendAsync({ principal: { kind: 'ceo' }, action: 'createIssue', recordType: 'issue', recordId: 'x', summary: 'yeni imaj' }))
        writeFileSync(join(anchorsDir, '2026-11-18.log'), `${row.seq} ${row.hash} ${row.at} daily ${s.e.ids.next('an')} ${row.at}\n`)
      } finally {
        db.close()
      }
    }
    expect((await s.go()).status).toBe('rolled_back')
    s.inspect((db) => {
      expect(verifyChain(db).ok).toBe(true)
      expect(verifyAnchors(db, anchorsDir, { spoolDir })).toMatchObject({ ok: true, acceptedLosses: [{ fromSeq: 6, toSeq: 6, state: 'accepted', unproven: false }] })
    })
    expect(readdirSync(filesDir)).toEqual(['dokunma'])
  })

  it('spec 0024 AC-12: yeni şemalı doğrulanmış eski veritabanıyla açık token açık, bakımda değişen parola geçerli, kapatılan oturum kapalı kalır', async () => {
    const s = await setup('CREATE TABLE extra_t (x INTEGER); ALTER TABLE agent_token ADD COLUMN extra TEXT;')
    const [spoolDir, anchorsDir] = ['spool', 'anchors'].map((n) => join(s.e.dir, n)) as [string, string]
    for (const d of [spoolDir, anchorsDir]) mkdirSync(d)
    const at = '2026-11-01T00:00:00.000Z'
    s.inspect((db) => {
      db.prepare("INSERT INTO ceo_user (id, display_name, created_at, username, password_hash, password_changed_at) VALUES ('ceo', 'CEO', ?, 'ceo', 'scrypt$eski', ?)").run(at, at)
      db.prepare("INSERT INTO session (id_hash, created_at, last_seen_at, expires_at, csrf_token_hash) VALUES ('s1', ?, ?, '2099-01-01T00:00:00.000Z', 'c')").run(at, at)
      db.prepare("INSERT INTO agent (id, display_name, created_at) VALUES ('a1', 'a1', ?)").run(at)
      db.prepare("INSERT INTO agent_token (id, agent_id, token_hash, prefix, scopes, projects, created_at, expires_at) VALUES ('t1', 'a1', ?, 'p', '[\"read\"]', '[\"*\"]', ?, '2099-01-01T00:00:00.000Z')").run(sha256Hex(token), at)
    })
    const last = s.inspect((db) => db.prepare('SELECT seq, hash, at, id FROM audit_event ORDER BY seq DESC LIMIT 1').get()) as { seq: number; hash: string; at: string; id: string }
    writeFileSync(join(anchorsDir, '2026-11-18.log'), `${last.seq} ${last.hash} ${last.at} daily ${last.id} ${last.at}\n`)
    s.ports.extra = { spoolDir, anchorsDir }
    s.ports.healthy = false
    const migrateOk = s.ports.migrate.bind(s.ports)
    s.ports.migrate = async () => {
      await migrateOk()
      s.inspect((db) => db.prepare("UPDATE ceo_user SET password_hash = 'scrypt$yeni', password_changed_at = '2026-11-18T09:00:00.000Z'").run())
    }
    expect((await s.go()).status).toBe('rolled_back')
    s.inspect((db) => {
      expect(tableExists(db, 'extra_t')).toBe(false)
      expect(db.prepare('SELECT password_hash h FROM ceo_user').get()).toEqual({ h: 'scrypt$yeni' })
      expect(db.prepare('SELECT COUNT(*) c FROM session WHERE revoked_at IS NULL').get()).toEqual({ c: 0 })
    })
    const db = openDatabase(s.e.path)
    const adb = new SqliteAsyncDb(db)
    cleanups.push(() => db.close())
    const config = testConfig()
    const clock = domainClock(s.e.clock)
    const { logger } = memoryLogger()
    const services = createServices({ db, adb, config, clock, ids: s.e.ids, logger, audit: new AuditService({ db: adb, clock, ids: s.e.ids }), notifications: new NotificationService(adb, clock, s.e.ids) })
    const app = buildApp({ config, logger, clock: s.e.clock, services })
    cleanups.push(() => {
      app.close().catch(() => undefined)
    })
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200)
  })
})
