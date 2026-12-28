import { copyFileSync, cpSync, existsSync, readFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackupToolError } from '../../src/backup/age.js'
import { BackupService } from '../../src/backup/service.js'
import { restoreBackup, RestoreError, type RestoreDeps } from '../../src/backup/restore.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { verifyChain } from '../../src/audit/verify.js'
import { domainClock } from '../../src/clock.js'
import { openDatabase } from '../../src/db/connection.js'
import { DEFAULT_MIGRATIONS_DIR, loadMigrationBundle, migrate } from '../../src/db/migrate.js'
import { runInline } from '../../src/jobs/worker.js'
import { NotificationService } from '../../src/notifications/service.js'
import { auditEnv, readRange } from '../audit/helpers.js'
import { FakeAge } from './fake-age.js'
import { testAdb } from '../db/testdb.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

async function setup() {
  const e = auditEnv({ spool: false })
  cleanups.push(e.cleanup)
  const backupDir = join(e.dir, 'backups')
  const age = new FakeAge()
  await e.write(5)
  const bak = await new BackupService({ dbPath: e.path, backupDir, clock: e.clock, encryptor: age, exec: runInline }).run()
  const identity = join(e.dir, 'identity.txt')
  writeFileSync(identity, 'AGE-SECRET-KEY-FAKE')
  const anchors = join(e.dir, 'anchors')
  mkdirSync(anchors)
  const spool = new MemoryAnchorSpool()
  const deps = (over: Partial<RestoreDeps> = {}): RestoreDeps => ({
    file: bak.file,
    dbPath: e.path,
    backupDir,
    anchorsDir: anchors,
    identityFile: identity,
    decryptor: age,
    encryptor: age,
    exec: runInline,
    clock: { ...domainClock(e.clock), nowDate: () => e.clock.now() },
    ids: e.ids,
    spool,
    ...over,
  })
  const writeAnchors = (lines: string[]): void => writeFileSync(join(anchors, '2026-11-18.log'), lines.join('\n') + '\n')
  const tailSeq = (): number => {
    const db = openDatabase(e.path, { readonly: true })
    try {
      return (db.prepare('SELECT MAX(seq) m FROM audit_event').get() as { m: number }).m
    } finally {
      db.close()
    }
  }
  return { e, backupDir, age, bak, deps, writeAnchors, spool, tailSeq, anchors, identity }
}

describe('T-8b geri yükleme (§14.2, B-6)', () => {
  it('çapa yokken geri yükler: yedek seq’ine döner, restore olayı yazar, pre-restore yedek şifreli alınır, zincir sağlam', async () => {
    const s = await setup()
    await s.e.write(3) // yedekten sonra 3 kayıt daha (8 oldu)
    s.e.db.close()
    const r = await restoreBackup(s.deps({ anchorsDir: undefined }))
    expect(r).toMatchObject({ status: 'restored', restoredSeq: 5, lost: 0 })
    expect(r.preRestoreBackup).toMatch(/pre-restore-.*\.db\.age$/)
    expect(existsSync(r.preRestoreBackup!)).toBe(true)
    expect(['-wal', '-shm'].filter((x) => existsSync(s.e.path + x))).toEqual([])
    const db = openDatabase(s.e.path)
    cleanups.push(() => db.close())
    expect(verifyChain(db)).toMatchObject({ ok: true, verifiedSeq: 6 }) // 5 + restore olayı
    expect(db.prepare("SELECT action, via, actor_id FROM audit_event WHERE seq = 6").get()).toEqual({ action: 'restore', via: 'cli', actor_id: 'system:restore' })
    expect(s.spool.entries.at(-1)).toMatchObject({ seq: 6, kind: 'sign' })
    expect(db.prepare("SELECT COUNT(*) c FROM audit_anchor WHERE spooled_at IS NULL AND kind IN ('daily','sign')").get()).toEqual({ c: 0 })
    expect(readdirSync(s.backupDir).filter((f) => f.startsWith('.'))).toEqual([]) // çalışma dizini temizlendi
  })

  it('çapa yedekten ilerideyse: onay ister, HİÇBİR ŞEY değişmez; --accept-loss ile kayıp uyarısı + urgent bildirim', async () => {
    const s = await setup()
    await s.e.write(3)
    const rows = readRange(s.e.db, 0, 20)
    s.writeAnchors([`8 ${rows[7]!.hash} 2026-11-18T10:00:00Z daily ev8 r`, `5 ${rows[4]!.hash} 2026-11-18T09:00:00Z daily ev5 r`])
    s.e.db.close()
    const first = await restoreBackup(s.deps())
    expect(first).toMatchObject({ status: 'needs_confirmation', restoredSeq: 5, anchorSeq: 8, lost: 3, preRestoreBackup: null })
    expect(s.tailSeq()).toBe(8)
    expect(readdirSync(s.backupDir).filter((f) => f.startsWith('pre-restore'))).toEqual([])

    const r = await restoreBackup(s.deps({ acceptLoss: true }))
    expect(r).toMatchObject({ status: 'restored', lost: 3 })
    const db = openDatabase(s.e.path)
    const adb = testAdb(db)
    cleanups.push(() => db.close())
    const ev = db.prepare("SELECT summary FROM audit_event WHERE action = 'restore'").get() as { summary: string }
    expect(ev.summary).toMatch(/3 kayıt kayıp/)
    const notes = await new NotificationService(adb, domainClock(s.e.clock), s.e.ids).list({ kind: 'ceo' })
    expect(notes[0]).toMatchObject({ urgent: true, visibility: 'internal' })
    expect(notes[0]!.title).toMatch(/3 denetim kaydı kayıp/)
  })

  it('yedekteki zincir bozuksa geri yüklenmez; DB’ye dokunulmaz', async () => {
    const s = await setup()
    s.e.db.exec('DROP TRIGGER audit_no_update')
    s.e.db.prepare("UPDATE audit_event SET summary='x' WHERE seq=3").run()
    s.e.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const bad = join(s.e.dir, 'bad.db')
    copyFileSync(s.e.path, bad)
    await s.e.write(0)
    s.e.db.close()
    await expect(restoreBackup(s.deps({ file: bad }))).rejects.toMatchObject({ code: 'chain_broken' })
    expect(s.tailSeq()).toBe(5)
  })

  it('yedek çapalarla çelişirse (zincir yeniden yazılmış) reddedilir', async () => {
    const s = await setup()
    s.writeAnchors([`3 ${'f'.repeat(64)} 2026-11-18T10:00:00Z daily ev3 r`])
    s.e.db.close()
    await expect(restoreBackup(s.deps())).rejects.toMatchObject({ code: 'anchor_mismatch' })
  })

  it('aday veritabanındaki yazma işlemi düşerse canlı veritabanına dokunulmaz', async () => {
    const s = await setup()
    // Yalnız yedekteki ifade dizini (migration tetikleyicileri yeniden kurar, dizine dokunmaz): işlem, erişim kuralları ve
    // `restore` kaydı yazıldıktan sonra bildirim eklenirken düşer.
    s.e.db.exec('CREATE UNIQUE INDEX t_fail ON notification (abs(-9223372036854775807 - 1))')
    s.e.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const failing = join(s.e.dir, 'failing.db')
    copyFileSync(s.e.path, failing)
    s.e.db.exec('DROP INDEX t_fail')
    await s.e.write(2)
    s.e.db.close()
    await expect(restoreBackup(s.deps({ file: failing, anchorsDir: undefined }))).rejects.toMatchObject({ code: 'prepare_failed', message: expect.stringContaining('integer overflow') })
    expect(['-wal', '-shm'].filter((x) => existsSync(s.e.path + x))).toEqual([])
    expect(s.tailSeq()).toBe(7)
    expect(readdirSync(dirname(s.e.path)).filter((f) => f.startsWith('.restore-'))).toEqual([])
    expect(readdirSync(s.backupDir).filter((f) => f.startsWith('.'))).toEqual([])
  })

  it('mevcut DB yedeklenemezse (age yok) yıkıcı adım yapılmaz', async () => {
    const s = await setup()
    await s.e.write(2)
    s.e.db.close()
    s.age.fail = null
    const enc = { encrypt: () => Promise.reject(new BackupToolError('age_not_found', 'age yok')) }
    await expect(restoreBackup(s.deps({ encryptor: enc, anchorsDir: undefined }))).rejects.toMatchObject({ code: 'pre_backup_failed' })
    expect(s.tailSeq()).toBe(7)
    expect(readdirSync(s.backupDir).filter((f) => f.startsWith('.'))).toEqual([])
  })

  it('şifreli yedek için kimlik gerekir; eksik dosya ve yanlış kimlik hata verir', async () => {
    const s = await setup()
    s.e.db.close()
    await expect(restoreBackup(s.deps({ identityFile: undefined }))).rejects.toThrow(/--identity/)
    await expect(restoreBackup(s.deps({ file: join(s.e.dir, 'yok.age') }))).rejects.toBeInstanceOf(RestoreError)
    await expect(restoreBackup(s.deps({ identityFile: join(s.e.dir, 'yok-anahtar') }))).rejects.toBeInstanceOf(BackupToolError)
  })

  it('eski şemalı (yalnız 0000) düz yedek geri yükleme sonrası migrate edilir', async () => {
    const s = await setup()
    s.e.db.close()
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-old-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, join(dir, 'm'), { recursive: true })
    rmSync(join(dir, 'm', '0001_notification.sql'))
    // Eski sürümün tetikleyici dosyası yalnız TR-1..TR-3'ü içerir (sonraki tablolar yok).
    writeFileSync(join(dir, 'm/triggers.sql'), readFileSync(join(dir, 'm/triggers.sql'), 'utf8').split('-- TR-4')[0]!)
    const j = JSON.parse(readFileSync(join(dir, 'm/meta/_journal.json'), 'utf8'))
    j.entries = j.entries.slice(0, 1)
    writeFileSync(join(dir, 'm/meta/_journal.json'), JSON.stringify(j))
    const oldPath = join(dir, 'old.db')
    const odb = openDatabase(oldPath)
    migrate(odb, { dir: join(dir, 'm') })
    odb.close()
    expect(existsSync(oldPath)).toBe(true)
    const r = await restoreBackup(s.deps({ file: oldPath, anchorsDir: undefined }))
    expect(r.status).toBe('restored')
    const db = openDatabase(s.e.path)
    cleanups.push(() => db.close())
    expect(db.prepare('SELECT count(*) c FROM schema_migration').get()).toEqual({ c: loadMigrationBundle().entries.length })
    expect(db.prepare("SELECT 1 x FROM sqlite_master WHERE name='notification'").get()).toEqual({ x: 1 })
  })
})
