import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { sealAuditRecord } from '@tabtab/domain'
import { FileAnchorSpool } from '../../src/audit/anchor-spool.js'
import { asSystem } from '../helpers.js'
import { auditChainReadyCheck } from '../../src/audit/ready.js'
import { AuditService, rowToSealed } from '../../src/audit/service.js'
import { readAnchorLog, verifyAnchors, verifyChain } from '../../src/audit/verify.js'
import { BackupService } from '../../src/backup/service.js'
import { lossText } from '../../src/backup/loss.js'
import { restoreBackup, type RestoreDeps, type RestoreResult } from '../../src/backup/restore.js'
import { domainClock, systemClock } from '../../src/clock.js'
import { openDatabase, type Db } from '../../src/db/connection.js'
import { migrate } from '../../src/db/migrate.js'
import { ulidIdGen } from '../../src/ids.js'
import { JobRunner } from '../../src/jobs/runner.js'
import { JOB_AUDIT_FULL, JOB_AUDIT_INCREMENTAL, standardJobs } from '../../src/jobs/standard.js'
import { runInline } from '../../src/jobs/worker.js'
import { NotificationService } from '../../src/notifications/service.js'
import { FakeAge } from '../jobs/fake-age.js'
import { memoryLogger } from '../helpers.js'
import { inTx, readTail } from './helpers.js'
import { SqliteAsyncDb } from '../../src/db/async.js'

// CB-10 / CB-11 uçtan uca: gerçek BackupService, restoreBackup, dosya spool'u ve GERÇEK toplayıcı betiği (`--once`). Uydurma veri.

const COLLECT = fileURLToPath(new URL('../../../../deploy/container/anchor-collect.sh', import.meta.url))
const RESTORE_JS = new URL('../../dist/backup/restore.js', import.meta.url).href
const HAS_JQ = spawnSync('jq', ['--version']).status === 0
const GNU_STAT = spawnSync('stat', ['-c', '%s', COLLECT]).status === 0

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const ids = ulidIdGen(() => Date.now())
const dclock = domainClock(systemClock)

/** `stat`/`jq` yoksa toplayıcı kuralının kopyası (betikle aynı satır biçimi, aynı REGRESSION kuralı). */
function collectCopy(spool: string, out: string): void {
  const last = join(out, '.state-last')
  let [ls, lh] = existsSync(last) ? (readFileSync(last, 'utf8').trim().split(' ') as [string, string]) : ['-1', '']
  const files = readdirSync(spool).sort((a, b) => Number(a.split('-')[0]) - Number(b.split('-')[0]) || (a < b ? -1 : 1))
  for (const f of files) {
    const j = JSON.parse(readFileSync(join(spool, f), 'utf8')) as Record<string, string | number>
    const reg = Number(j.seq) < Number(ls) || (Number(j.seq) === Number(ls) && j.hash !== lh)
    const now = new Date().toISOString().slice(0, 19) + 'Z'
    writeFileSync(join(out, `${now.slice(0, 10)}.log`), `${j.seq} ${j.hash} ${j.at} ${j.kind} ${j.event_id} ${now}${reg ? ' REGRESSION' : ''}\n`, { flag: 'a' })
    if (!reg) {
      ls = String(j.seq)
      lh = String(j.hash)
      writeFileSync(last, `${ls} ${lh}`)
    }
    rmSync(join(spool, f))
  }
}

function world() {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-alr-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const p = { db: join(dir, 'data', 'tabtab.db'), files: join(dir, 'data', 'files'), backups: join(dir, 'backups'), spool: join(dir, 'spool'), anchors: join(dir, 'anchors'), id: join(dir, 'id.txt'), bin: join(dir, 'bin') }
  for (const d of [join(dir, 'data'), p.files, p.backups, p.spool, p.anchors, p.bin]) mkdirSync(d, { recursive: true })
  writeFileSync(p.id, 'AGE-SECRET-KEY-FAKE')
  if (!GNU_STAT) {
    // GNU `stat -c %s` yoksa yalnız bu çağrı karşılanır; betiğin kendisi değişmez.
    writeFileSync(join(p.bin, 'stat'), '#!/bin/sh\n[ "$1" = -c ] && [ "$2" = %s ] || exit 64\nwc -c < "$3" | tr -d " "\n')
    chmodSync(join(p.bin, 'stat'), 0o755)
  }
  const age = new FakeAge()
  const withDb = <T>(f: (db: Db, audit: AuditService) => T): T => {
    const db = openDatabase(p.db)
    const adb = new SqliteAsyncDb(db)
    try {
      return f(db, new AuditService({ db: adb, clock: dclock, ids, spool: new FileAnchorSpool(p.spool) }))
    } finally {
      db.close()
    }
  }
  const withDbAsync = async <T>(f: (db: Db, audit: AuditService) => Promise<T>): Promise<T> => {
    const db = openDatabase(p.db)
    const adb = new SqliteAsyncDb(db)
    try {
      return await f(db, new AuditService({ db: adb, clock: dclock, ids, spool: new FileAnchorSpool(p.spool) }))
    } finally {
      db.close()
    }
  }
  const boot = openDatabase(p.db)
  migrate(boot)
  boot.close()
  const write = async (n: number, tag = 's'): Promise<void> => {
    const db = openDatabase(p.db)
    const adb = new SqliteAsyncDb(db)
    try {
      const audit = new AuditService({ db: adb, clock: dclock, ids, spool: new FileAnchorSpool(p.spool) })
      await inTx(adb, async () => {
        for (let i = 0; i < n; i++) await audit.appendAsync({ principal: { kind: 'ceo' }, action: 'createIssue', recordType: 'issue', recordId: `i${i}`, summary: `${tag}${i}` })
      })
    } finally {
      db.close()
    }
  }
  const anchor = async (): Promise<void> => {
    const db = openDatabase(p.db)
    const adb = new SqliteAsyncDb(db)
    try {
      await asSystem(() => new AuditService({ db: adb, clock: dclock, ids, spool: new FileAnchorSpool(p.spool) }).periodicAnchor())
    } finally {
      db.close()
    }
  }
  const collect = (): void => {
    if (!HAS_JQ) return collectCopy(p.spool, p.anchors)
    execFileSync('bash', [COLLECT, '--once'], { env: { PATH: GNU_STAT ? process.env.PATH : `${p.bin}${delimiter}${process.env.PATH ?? ''}`, ANCHOR_SPOOL: p.spool, ANCHOR_OUT: p.anchors, ANCHOR_STATE: join(p.anchors, '.state') }, stdio: 'ignore' })
  }
  let n = 0
  const backup = async (kind: 'full' | 'db' = 'full'): Promise<string> => {
    const r = await new BackupService({ dbPath: p.db, backupDir: p.backups, clock: systemClock, encryptor: age, exec: runInline, ...(kind === 'full' ? { filesDir: p.files } : {}), appVersion: '1.2.3' }).run()
    expect(r.kind).toBe(kind)
    const keep = join(dir, `bk-${++n}.${kind}.age`)
    copyFileSync(r.file, keep)
    return keep
  }
  const deps = (file: string, over: Partial<RestoreDeps> = {}): RestoreDeps => ({
    file, dbPath: p.db, backupDir: p.backups, filesDir: p.files, anchorsDir: p.anchors, spoolDir: p.spool, identityFile: p.id, decryptor: age, encryptor: age, exec: runInline,
    clock: { ...dclock, nowDate: () => systemClock.now() }, ids, spool: new FileAnchorSpool(p.spool), ...over,
  })
  const restore = (file: string, over: Partial<RestoreDeps> = {}): Promise<RestoreResult> => restoreBackup(deps(file, over))
  /** Sunucunun doğrulama işi (gerçek JobRunner) + `/readyz` `auditChain`. */
  const check = async (job = JOB_AUDIT_FULL): Promise<{ job: string; ready: boolean }> => {
    const db = openDatabase(p.db)
    const adb = new SqliteAsyncDb(db)
    try {
      const audit = new AuditService({ db: adb, clock: dclock, ids, spool: new FileAnchorSpool(p.spool) })
      const r = new JobRunner({ db: adb, clock: systemClock, domainClock: dclock, ids, logger: memoryLogger().logger, notifications: new NotificationService(adb, dclock, ids), jobs: standardJobs({ dbPath: p.db, clock: systemClock, exec: runInline, audit, backup: null, anchorsDir: p.anchors, spoolDir: p.spool }) })
      const rec = await r.runJob(job)
      return { job: rec!.result!, ready: (await auditChainReadyCheck(db).run()).ok }
    } finally {
      db.close()
    }
  }
  const losses = () => withDb((db) => verifyAnchors(db, p.anchors, { spoolDir: p.spool }).acceptedLosses)
  const tail = (): number => withDb((db) => readTail(db)?.seq ?? 0)
  const log = () => readAnchorLog(p.anchors).lines
  /** `from`..son satırları içerik değiştirip zinciri yeniden kurar (DB'ye yazabilen saldırgan). */
  const rewrite = (from: number, to = Number.MAX_SAFE_INTEGER, at?: string): void =>
    withDb((db) => {
      db.exec('DROP TRIGGER IF EXISTS audit_no_update')
      const rows = db.prepare('SELECT * FROM audit_event WHERE seq >= ? ORDER BY seq').all(from) as Array<Parameters<typeof rowToSealed>[0]>
      let prev = from === 1 ? rowToSealed(rows[0]!).prevHash : (db.prepare('SELECT hash FROM audit_event WHERE seq = ?').get(from - 1) as { hash: string }).hash
      for (const raw of rows) {
        const row = { ...rowToSealed(raw), ...(raw.seq <= to ? { summary: 'SAHTE', ...(at ? { at } : {}) } : {}) }
        const s = sealAuditRecord(row, prev)
        db.prepare('UPDATE audit_event SET summary = ?, at = ?, prev_hash = ?, hash = ? WHERE seq = ?').run(s.summary, s.at, s.prevHash, s.hash, raw.seq)
        prev = s.hash
      }
      expect(verifyChain(db).ok).toBe(true)
    })
  const cut = (after: number): void =>
    withDb((db) => {
      db.exec('DROP TRIGGER IF EXISTS audit_no_delete')
      db.prepare('DELETE FROM audit_event WHERE seq > ?').run(after)
    })
  const atOf = (seq: number): string => withDb((db) => (db.prepare('SELECT at FROM audit_event WHERE seq = ?').get(seq) as { at: string }).at)
  return { dir, p, age, withDb, withDbAsync, write, anchor, collect, backup, deps, restore, check, losses, tail, log, rewrite, cut, atOf }
}
type World = ReturnType<typeof world>
const OK = { job: 'ok', ready: true }
const ALARM = { job: 'failed', ready: false }

/** Yedek seq 0, çapa seq 1 (CB-10'un çıkış durumu). */
async function lossy(w: World, kind: 'full' | 'db' = 'full'): Promise<string> {
  const b = await w.backup(kind)
  await w.write(1)
  await w.anchor()
  w.collect()
  return b
}

describe('CB-10 kayıplı geri yükleme sonrası', () => {
  it.each(['db', 'full'] as const)('(a) ilk doğrulama işi ok ve auditChain ok: toplayıcıdan önce ve sonra (%s)', async (kind) => {
    const w = world()
    const b = await lossy(w, kind)
    const r = await w.restore(b, { acceptLoss: true })
    expect(r).toMatchObject({ status: 'restored', lost: 1 })
    expect(await w.check(JOB_AUDIT_INCREMENTAL)).toEqual(OK)
    w.collect()
    expect(await w.check(JOB_AUDIT_INCREMENTAL)).toEqual(OK)
    expect(await w.check()).toEqual(OK)
  })

  it.each(['db', 'full'] as const)('(b) kayıplı geri yüklemeden sonra alınan yedek yüklenir (anchor_mismatch yok) (%s)', async (kind) => {
    const w = world()
    const b = await lossy(w, kind)
    await w.restore(b, { acceptLoss: true })
    w.collect()
    await w.write(3)
    await w.anchor()
    w.collect()
    const later = await w.backup(kind)
    expect(await w.restore(later, { acceptLoss: true })).toMatchObject({ status: 'restored', lost: 0 })
    w.collect()
    expect(await w.check()).toEqual(OK)
  })
})

/** Geri yüklemeyi ayrı süreçte çalıştırır ve `step` tamamlanınca SIGKILL ile öldürür (temizlik çalışmaz). */
function killAt(w: World, file: string, step: string, flags: { acceptLoss?: boolean; acceptUnexplained?: boolean } = { acceptLoss: true }): void {
  const child = `
    const { restoreBackup } = await import(${JSON.stringify(RESTORE_JS)})
    const { FileAnchorSpool } = await import(${JSON.stringify(new URL('../../dist/audit/anchor-spool.js', import.meta.url).href)})
    const { ulidIdGen } = await import(${JSON.stringify(new URL('../../dist/ids.js', import.meta.url).href)})
    const fs = await import('node:fs')
    const H = 'FAKE-AGE-V1\\n'
    const age = { async encrypt(i, o) { fs.writeFileSync(o, H + fs.readFileSync(i).toString('base64')) }, async decrypt(i, o) { fs.writeFileSync(o, Buffer.from(fs.readFileSync(i, 'utf8').slice(H.length), 'base64')) } }
    const a = ${JSON.stringify({ file, dbPath: w.p.db, backupDir: w.p.backups, filesDir: w.p.files, anchorsDir: w.p.anchors, spoolDir: w.p.spool, identityFile: w.p.id, ...flags })}
    await restoreBackup({ ...a, decryptor: age, encryptor: age, clock: { nowIso: () => new Date().toISOString(), nowDate: () => new Date() }, ids: ulidIdGen(() => Date.now()), spool: new FileAnchorSpool(a.spoolDir), onStep: (s) => { if (s === ${JSON.stringify(step)}) process.kill(process.pid, 'SIGKILL') } })
  `
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8' })
  expect(r.signal, r.stderr).toBe('SIGKILL')
}

describe('CB-10 devam eden hayat', () => {
  it('seq eski tepenin altındayken ve geçtikten sonra: alarm yok, o anki yedek yüklenir', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b = await w.backup()
    await w.write(8)
    await w.anchor()
    w.collect()
    expect(await w.restore(b)).toMatchObject({ status: 'needs_confirmation', lost: 8, anchorSeq: 10, unproven: false })
    expect(await w.restore(b, { acceptLoss: true })).toMatchObject({ lost: 8, marker: { base: 2, top: 10, unproven: false } })
    w.collect()
    await w.write(2) // seq 5 < 10
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    const below = await w.backup()
    await w.write(9) // seq 14 > 10
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    const above = await w.backup()
    expect(await w.restore(above)).toMatchObject({ status: 'restored', lost: 0, marker: null })
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(await w.restore(below, { acceptLoss: true })).toMatchObject({ status: 'restored', marker: { unproven: false } })
    w.collect()
    expect(await w.check()).toEqual(OK)
  })

  it('eski günlük tepesinin ALTINDA kalan yeni yedek yüklenir, sonraki yedek de', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b0 = await w.backup()
    await w.write(8)
    await w.anchor()
    w.collect()
    await w.restore(b0, { acceptLoss: true })
    w.collect()
    for (const n of [3, 2]) {
      await w.write(n)
      await w.anchor()
      w.collect()
      const b = await w.backup()
      await w.write(1)
      await w.anchor()
      w.collect()
      expect(await w.restore(b, { acceptLoss: true })).toMatchObject({ status: 'restored', marker: { unproven: false } })
      w.collect()
      expect(await w.check()).toEqual(OK)
    }
  })

  it('art arda üç kayıplı yükleme: her biri temiz kabul, hepsi listelenir', async () => {
    const w = world()
    await w.write(3)
    await w.anchor()
    const b = await w.backup()
    for (let i = 0; i < 3; i++) {
      await w.write(2 + i, `tur${i}`)
      await w.anchor()
      w.collect()
      const r = await w.restore(b, { acceptLoss: true })
      expect(r.marker).toMatchObject({ base: 3, unproven: false })
      expect(await w.check()).toEqual(OK)
      w.collect()
      expect(await w.check()).toEqual(OK)
    }
    expect(w.losses().map((l) => l.state)).toEqual(['inactive', 'inactive', 'accepted'])
    await w.write(1)
    await w.anchor()
    w.collect()
    expect(await w.restore(await w.backup(), { acceptLoss: true })).toMatchObject({ status: 'restored' })
  })

  it('A→B→A: pre-restore ile dönüş; kuyruk çapalıysa --accept-loss yeter', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b = await w.backup()
    await w.write(4)
    await w.anchor()
    w.collect()
    const r1 = await w.restore(b, { acceptLoss: true })
    w.collect()
    const back = r1.preRestoreBackup!
    expect(await w.restore(back)).toMatchObject({ status: 'needs_confirmation', needsAcceptUnexplained: false })
    expect(w.tail()).toBe(3)
    const r2 = await w.restore(back, { acceptLoss: true })
    expect(r2).toMatchObject({ status: 'restored', restoredSeq: 6, marker: { unproven: false } })
    expect(await w.check()).toEqual(OK)
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.tail()).toBe(7)
  })

  it('A→B→A: çapasız kuyrukta --accept-unexplained şart, aralık yazılır, işaret kanıtsız', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b = await w.backup()
    await w.write(2)
    await w.anchor()
    w.collect()
    await w.write(3) // 5-7 çapasız
    const r1 = await w.restore(b, { acceptLoss: true })
    w.collect()
    const before = w.tail()
    const ask = await w.restore(r1.preRestoreBackup!, { acceptLoss: true })
    expect(ask).toMatchObject({ status: 'needs_confirmation', needsAcceptUnexplained: true })
    expect(ask.notes.join()).toContain('3 kayıt (#5–#7) hiçbir çapayla doğrulanamadı')
    expect(ask.notes.join()).toMatch(/sonraki 1 çapayla \(#3, son \d{4}-\d{2}-\d{2}T[0-9:]+Z\) çelişiyor/)
    expect(w.tail()).toBe(before)
    const r2 = await w.restore(r1.preRestoreBackup!, { acceptLoss: true, acceptUnexplained: true })
    expect(r2).toMatchObject({ status: 'restored', marker: { unproven: true } })
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.losses().at(-1)).toMatchObject({ state: 'accepted', unproven: true })
  })

  it('sonradan toplanan eski çapa alarm vermez; günlükte ileri `at` geri yüklemeyi durdurmaz', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    w.collect()
    const b = await w.backup()
    await w.write(3)
    await w.anchor() // spool'da bekler: işaretten sonra toplanır
    const r = await w.restore(b, { acceptLoss: true })
    expect(r).toMatchObject({ lost: 3, marker: { base: 2, top: 5 } })
    w.collect()
    expect(w.log().some((l) => l.seq === 5)).toBe(true)
    expect(await w.check()).toEqual(OK)

    const w2 = world()
    await w2.write(2)
    const b2 = await w2.backup()
    await w2.write(1)
    const t = w2.withDb((db) => db.prepare('SELECT seq, hash FROM audit_event ORDER BY seq DESC LIMIT 1').get() as { seq: number; hash: string })
    new FileAnchorSpool(w2.p.spool).write({ seq: t.seq, hash: t.hash, at: '2099-01-01T00:00:00Z', kind: 'daily', event_id: ids.next('x') })
    w2.collect()
    expect(await w2.restore(b2, { acceptLoss: true })).toMatchObject({ status: 'restored', lost: 1 })
    w2.collect()
    expect(await w2.check()).toEqual(OK)
  })

  it('kesinti: işaret yazılıp TOPLANDIKTAN sonra, takastan önce SIGKILL: eski veritabanı sağlıklı, aynı seq çapası alarm vermez, yinelenen komut bitirir', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b = await w.backup()
    await w.write(1) // eski son seq 3 = işaretin seq'i
    await w.anchor()
    w.collect()
    const hash3 = w.withDb((db) => (db.prepare('SELECT hash FROM audit_event WHERE seq = 3').get() as { hash: string }).hash)
    killAt(w, b, 'marker')
    expect(readdirSync(join(w.dir, 'data')).some((f) => f.startsWith('.restore-'))).toBe(true)
    w.collect()
    expect(w.log().some((l) => l.kind.startsWith('restore.') && l.seq === 3)).toBe(true)
    expect(w.withDb((db) => (db.prepare('SELECT hash FROM audit_event WHERE seq = 3').get() as { hash: string }).hash)).toBe(hash3)
    expect(await w.check()).toEqual(OK)
    await w.anchor() // eski son seq = işaretin seq'i, farklı özet
    w.collect()
    expect(await w.check()).toEqual(OK)
    await w.write(2)
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.losses()).toMatchObject([{ state: 'inactive' }])
    expect(await w.restore(b, { acceptLoss: true })).toMatchObject({ status: 'restored', lost: 3, marker: { unproven: false } })
    expect(readdirSync(join(w.dir, 'data')).filter((f) => f.startsWith('.restore-'))).toEqual([])
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.losses().map((l) => l.state)).toEqual(['inactive', 'accepted'])
  })

  it('kesinti: takastan sonra, çapalar gönderilmeden SIGKILL: işaret spool\'da, sonuç temiz; bekleyen çapa sonraki açılışta gider', async () => {
    const w = world()
    const b = await lossy(w)
    killAt(w, b, 'swapped')
    expect(w.withDb((db) => db.prepare('SELECT COUNT(*) c FROM audit_anchor WHERE spooled_at IS NULL').get())).toEqual({ c: 1 })
    expect(await w.check()).toEqual(OK)
    await w.withDbAsync(async (_db, audit) => expect(await asSystem(() => audit.flushAnchorsAsync())).toBe(1))
    w.collect()
    expect(await w.check()).toEqual(OK)
  })

  it('onaysız needs_confirmation: veritabanı, dosyalar, spool, günlük ve yedek klasörü bayt bayt aynı; nonce hiçbir yere sızmaz', async () => {
    const w = world()
    const b = await lossy(w)
    const snap = (): string => execFileSync('sh', ['-c', 'find data backups spool anchors -type f -exec cksum {} + | sort'], { cwd: w.dir, encoding: 'utf8' })
    const before = snap()
    expect(await w.restore(b)).toMatchObject({ status: 'needs_confirmation', lost: 1, preRestoreBackup: null })
    expect(snap()).toBe(before)
    const { logger, lines } = memoryLogger()
    const r = await w.restore(b, { acceptLoss: true, logger })
    const nonce = w.withDb((db) => (JSON.parse((db.prepare("SELECT payload_json p FROM audit_event WHERE action = 'restore'").get() as { p: string }).p) as { nonce: string }).nonce)
    expect(nonce).toMatch(/^[0-9a-f]{32}$/)
    w.collect()
    expect(JSON.stringify([r, lines, w.log()])).not.toContain(nonce)
  })

  it('işaret yazılamazsa takas yok: spool klasörü yazılamıyor / dosya kayboldu', async () => {
    const w = world()
    const b = await lossy(w)
    const tail = w.tail()
    await expect(w.restore(b, { acceptLoss: true, spoolDir: join(w.dir, 'yok') })).rejects.toMatchObject({ code: 'marker_failed' })
    expect(w.tail()).toBe(tail)
    expect(readdirSync(join(w.dir, 'data')).filter((f) => f.startsWith('.restore-'))).toEqual([])
  })
})

describe('CB-11 kurcalama yakalanır (uçtan uca)', () => {
  /** 2 çapalı + 4 sonra, yedek seq 2; canlı veritabanı `harm` ile bozulur. */
  const damaged = async (harm: (w: World) => void): Promise<{ w: World; b: string }> => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b = await w.backup()
    await w.write(4)
    await w.anchor()
    w.collect()
    harm(w)
    return { w, b }
  }
  const cases: Array<[string, (w: World) => void]> = [
    ['kuyruğu silinmiş', (w) => w.cut(4)],
    ['yeniden yazılmış', (w) => w.rewrite(4)],
    ['bozuk', (w) => writeFileSync(w.p.db, Buffer.alloc(8192, 0x5a))],
    ['eksik', (w) => rmSync(w.p.db)],
  ]
  it.each(cases)('(e) eski veritabanı %s: --accept-loss biter, işaret yok, alarm sürer; --accept-unexplained ile kanıtsız işaret', async (_n, harm) => {
    const { w, b } = await damaged(harm)
    const ask = await w.restore(b)
    expect(ask).toMatchObject({ status: 'needs_confirmation', unproven: true })
    const r = await w.restore(b, { acceptLoss: true })
    expect(r).toMatchObject({ status: 'restored', marker: null, unproven: true })
    expect(r.unexplained.map((m) => m.seq)).toContain(6)
    expect(w.withDb((db) => db.prepare("SELECT payload_json p FROM audit_event WHERE action = 'restore'").get() as { p: string }).p).not.toContain('nonce')
    w.collect()
    expect(w.log().some((l) => l.kind.startsWith('restore'))).toBe(false)
    expect(await w.check()).toEqual(ALARM)
    const r2 = await w.restore(b, { acceptLoss: true, acceptUnexplained: true })
    expect(r2).toMatchObject({ status: 'restored', marker: { unproven: true } })
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.losses().filter((l) => l.state === 'accepted')).toMatchObject([{ unproven: true }])
  })

  it('acceptUnexplained tek başına onay değildir', async () => {
    const { w, b } = await damaged(() => undefined)
    expect(await w.restore(b, { acceptUnexplained: true })).toMatchObject({ status: 'needs_confirmation' })
    expect(w.tail()).toBe(6)
  })

  it('(g) yalnız çapasız satır kaybettiren yüklemeden sonra satırları yeniden yazılmış veritabanının yedeği: anchor_mismatch (bayraklarla da)', async () => {
    const w = world()
    await w.write(3)
    await w.anchor()
    w.collect()
    const b = await w.backup()
    await w.write(2) // çapasız
    expect(await w.restore(b, { acceptLoss: true })).toMatchObject({ lost: 2, marker: { base: 3, top: 5 } })
    w.collect()
    await w.write(3)
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    w.rewrite(5) // restore satırı (4) yerinde, sonrası sahte
    expect(await w.check()).toEqual(ALARM)
    const forged = await w.backup()
    await expect(w.restore(forged, { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ code: 'anchor_mismatch' })
    w.rewrite(4) // restore satırı da sahte: "vazgeçilmiş kol" gibi görünür ama satırlar işaretten sonraki zamanı taşır
    await expect(w.restore(await w.backup(), { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ code: 'anchor_mismatch' })
    const w2 = world()
    await w2.write(3)
    await w2.anchor()
    w2.collect()
    w2.rewrite(2)
    await expect(w2.restore(await w2.backup(), { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ code: 'anchor_mismatch' })
  })

  it('(g) 6-7 arasında kesilen yüklemeden sonra yeniden yazılmış veritabanının yedeği: anchor_mismatch', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b = await w.backup()
    await w.write(3)
    await w.anchor()
    w.collect()
    killAt(w, b, 'marker')
    w.collect()
    await w.write(2)
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    w.rewrite(6)
    expect(await w.check()).toEqual(ALARM)
    await expect(w.restore(await w.backup(), { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ code: 'anchor_mismatch' })
  })

  /** 3 çapalı satır, yedek, 2 çapasız satır, kayıplı yükleme (işaret 3..5), sonra 10 çapalı satır (tepe 14). */
  const afterLoss = async (): Promise<{ w: World; old: string }> => {
    const w = world()
    await w.write(3)
    await w.anchor()
    w.collect()
    const b = await w.backup()
    await w.write(2)
    const old = w.atOf(3)
    expect(await w.restore(b, { acceptLoss: true })).toMatchObject({ marker: { base: 3, top: 5 } })
    w.collect()
    await w.write(10)
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    return { w, old }
  }

  it('(g) `at` değerleri geriye alınmış yeniden yazım: işaretin üst sınırını aşan aday vazgeçilmiş kol sayılmaz', async () => {
    const { w, old } = await afterLoss()
    w.rewrite(4, undefined, old)
    expect(await w.check()).toEqual(ALARM)
    await expect(w.restore(await w.backup(), { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ code: 'anchor_mismatch' })
  })

  it('(g) üst sınırın içine sığan sahte kol (kalan pencere): iki bayrak ister, sonraki çapalarla çeliştiğini söyler, "0 kayıt kayıp" demez', async () => {
    const { w, old } = await afterLoss()
    w.cut(5)
    w.withDb((db) => db.prepare("UPDATE sqlite_sequence SET seq = 5 WHERE name = 'audit_event'").run())
    w.rewrite(4, undefined, old)
    const f = await w.backup()
    const ask = await w.restore(f, { acceptLoss: true })
    expect(ask).toMatchObject({ status: 'needs_confirmation', needsAcceptUnexplained: true, lostAtLeast: true })
    expect(ask.lost).toBeGreaterThanOrEqual(2)
    expect(ask.notes.join('\n')).toMatch(/sonraki 2 çapayla \(#4–#14, son \S+Z\) çelişiyor/)
    const r = await w.restore(f, { acceptLoss: true, acceptUnexplained: true })
    expect(r).toMatchObject({ status: 'restored', marker: { unproven: true } })
    expect(r.lost).toBeGreaterThanOrEqual(2)
    expect(r.warnings.join('\n')).toMatch(/sonraki 2 çapayla/)
  })

  it('(g) kesilmiş yükleme + audit_anchor üzerinden üretilmiş `daily` satırı + geriye alınmış `at`: anchor_mismatch', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    const b = await w.backup()
    await w.write(3)
    await w.anchor()
    w.collect()
    killAt(w, b, 'marker')
    w.collect()
    const m = w.log().find((l) => l.kind.startsWith('restore'))!
    await w.write(6)
    await w.anchor()
    w.collect()
    w.rewrite(6, undefined, w.atOf(5))
    const f = await w.backup()
    await w.withDbAsync(async (db, audit) => {
      db.prepare("INSERT INTO audit_anchor (event_id, seq, hash, at, kind) VALUES ('01ARZ3NDEKTSV4RRFFQ69G5FAV', ?, ?, ?, 'daily')").run(m.seq, m.hash, new Date().toISOString())
      await asSystem(() => audit.flushAnchorsAsync())
    })
    w.collect()
    expect(w.log().some((l) => l.kind === 'daily' && l.seq === m.seq && l.hash === m.hash)).toBe(true)
    await expect(w.restore(f, { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ code: 'anchor_mismatch' })
  })

  it('spool\'da işaretin adıyla FIFO: doğrulama asılı kalmaz', async () => {
    const w = world()
    const b = await lossy(w)
    await w.restore(b, { acceptLoss: true })
    w.collect()
    const row = w.withDb((db) => db.prepare("SELECT seq, id FROM audit_event WHERE action = 'restore'").get() as { seq: number; id: string })
    execFileSync('mkfifo', [join(w.p.spool, `${row.seq}-${row.id}.json`)])
    const dist = (p: string): string => JSON.stringify(new URL(`../../dist/${p}`, import.meta.url).href)
    const child = `
      const { openDatabase } = await import(${dist('db/connection.js')})
      const { verifyAnchors } = await import(${dist('audit/verify.js')})
      const db = openDatabase(${JSON.stringify(w.p.db)})
      console.log(verifyAnchors(db, ${JSON.stringify(w.p.anchors)}, { spoolDir: ${JSON.stringify(w.p.spool)} }).ok)
    `
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8', timeout: 4000, killSignal: 'SIGKILL' })
    expect(r.signal).toBeNull()
    expect(r.stdout.trim()).toBe('true')
  })

  it('okunamayan eski veritabanı + boş günlük: işaret aralığı boştur (üst = taban), kabul geçerli ve kanıtsız', async () => {
    const w = world()
    await w.write(5)
    const b = await w.backup()
    writeFileSync(w.p.db, Buffer.alloc(8192, 0x5a))
    expect(await w.restore(b, { acceptLoss: true, acceptUnexplained: true })).toMatchObject({ status: 'restored', marker: { base: 5, top: 5, unproven: true } })
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.losses()).toMatchObject([{ fromSeq: 6, toSeq: 5, state: 'accepted', unproven: true }])
  })

  it('(i) kanıtsız kabulden sonra daha eski yedeğe dönüşte "kanıtsız" kaybolmaz', async () => {
    const { w, b } = await damaged((x) => x.cut(4))
    const w0 = w
    await w0.restore(b, { acceptLoss: true, acceptUnexplained: true })
    w0.collect()
    await w0.write(2)
    await w0.anchor()
    w0.collect()
    expect(await w0.check()).toEqual(OK)
    const r = await w0.restore(b, { acceptLoss: true }) // eski temiz, ama yalnız kanıtsız işaret sayesinde
    expect(r).toMatchObject({ status: 'restored', marker: { unproven: true } })
    w0.collect()
    expect(await w0.check()).toEqual(OK)
    expect(w0.losses().find((l) => l.state === 'accepted')).toMatchObject({ unproven: true })
  })
})

// Yanlış yedeği yükleyip hemen doğrusunu yüklemek (A-1) ve arada toplama olması (A-2): iş "ok", /readyz hazır, sonraki yedek yüklenir.
describe('CB-10 yanlış yedek, sonra doğrusu', () => {
  /** eski yedek A (seq a), sonra daha yeni B (seq b), sonra canlıda 3 satır daha. */
  async function twoDays() {
    const w = world()
    await w.write(2, 'eski')
    await w.anchor()
    w.collect()
    const A = await w.backup()
    const aTail = w.tail()
    await w.write(6, 'yeni')
    await w.anchor()
    w.collect()
    const B = await w.backup()
    const bTail = w.tail()
    await w.write(3, 'son')
    await w.anchor()
    w.collect()
    return { w, A, B, aTail, bTail }
  }
  const count = (w: World, tag: string): number => w.withDb((db) => (db.prepare('SELECT COUNT(*) AS c FROM audit_event WHERE summary LIKE ?').get(`${tag}%`) as { c: number }).c)
  /** Eski tepenin ötesine satır geçirir, her turda toplar; sonra yeni bir yedek alıp yükler. */
  async function laterBackupRestores(w: World): Promise<void> {
    for (let i = 0; i < 3; i++) {
      await w.write(4, `sonra${i}`)
      await w.anchor()
      w.collect()
      expect(await w.check()).toEqual(OK)
    }
    const L = await w.backup()
    expect(await w.restore(L, { acceptLoss: true })).toMatchObject({ status: 'restored' })
    w.collect()
    expect(await w.check()).toEqual(OK)
  }

  it.each([false, true])('(a) önce eski, sonra yeni yedek; arada toplama=%s', async (between) => {
    const { w, A, B, aTail, bTail } = await twoDays()
    const liveTop = w.tail()
    const r1 = await w.restore(A, { acceptLoss: true })
    expect(r1).toMatchObject({ status: 'restored', restoredSeq: aTail })
    if (between) w.collect()
    const r2 = await w.restore(B, { acceptLoss: true })
    expect(r2).toMatchObject({ status: 'restored', restoredSeq: bTail, lost: liveTop - bTail })
    expect(count(w, 'yeni')).toBe(6)
    expect(count(w, 'son')).toBe(0)
    expect(w.tail()).toBe(bTail + 1)
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.losses().map((l) => l.state).at(-1)).toBe('accepted')
    await laterBackupRestores(w)
  })

  it.each([false, true])('(b) hemen geri al (pre-restore); arada toplama=%s', async (between) => {
    const { w, A, bTail } = await twoDays()
    const live = w.tail()
    const r1 = await w.restore(A, { acceptLoss: true })
    if (between) w.collect()
    const r2 = await w.restore(r1.preRestoreBackup!, { acceptLoss: true, acceptUnexplained: true })
    expect(r2.status).toBe('restored')
    expect(r2.restoredSeq).toBe(live)
    expect(count(w, 'son')).toBe(3)
    expect(count(w, 'yeni')).toBe(6)
    expect(w.tail()).toBe(live + 1)
    expect(bTail).toBeLessThan(live)
    w.collect()
    expect(await w.check()).toEqual(OK)
    await laterBackupRestores(w)
  })

  it('canlı veritabanı bozukken: eski, toplama, yeni: yeni yüklenir, kabul kanıtsız kalır', async () => {
    const { w, A, B, bTail } = await twoDays()
    writeFileSync(w.p.db, 'bozuk'.repeat(2000))
    expect(await w.restore(A, { acceptLoss: true, acceptUnexplained: true })).toMatchObject({ status: 'restored' })
    w.collect()
    const r2 = await w.restore(B, { acceptLoss: true, acceptUnexplained: true })
    expect(r2).toMatchObject({ status: 'restored', restoredSeq: bTail })
    expect(count(w, 'yeni')).toBe(6)
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.losses().at(-1)).toMatchObject({ state: 'accepted', unproven: true })
  })
})

describe('S-11/S-13 vazgeçilmiş kola dönüş ve toplanmamış son çapa', () => {
  /** b1 (seq 3), b2 (seq 8); canlının son çapası spool'da, toplanmamış. */
  async function spooled() {
    const w = world()
    await w.write(3)
    await w.anchor()
    w.collect()
    const b1 = await w.backup()
    await w.write(5)
    await w.anchor()
    w.collect()
    const b2 = await w.backup()
    await w.write(4)
    await w.anchor() // toplanmaz
    const liveTop = w.tail()
    expect(readdirSync(w.p.spool).length).toBeGreaterThan(0)
    return { w, b1, b2, liveTop }
  }
  /** Bayrakları sırayla dener: önce yalnız kabul, gerekirse kanıtsız kabul de. */
  async function restoreAny(w: World, file: string): Promise<RestoreResult> {
    for (const o of [{ acceptLoss: true }, { acceptLoss: true, acceptUnexplained: true }]) {
      const r = await w.restore(file, o)
      if (r.status === 'restored') return r
    }
    throw new Error('yüklenmedi')
  }
  async function afterOk(w: World): Promise<void> {
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.withDb((db) => verifyAnchors(db, w.p.anchors, { spoolDir: w.p.spool }).mismatches)).toEqual([])
    await w.write(6)
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    const next = await w.backup()
    await w.write(1)
    expect(await restoreAny(w, next)).toMatchObject({ status: 'restored' })
    w.collect()
    expect(await w.check()).toEqual(OK)
  }

  it('(S-11) b1, sonra b2, toplama yok: son çapa spool\'da kalsa da iş ok, hazır, sonraki yedek yüklenir', async () => {
    const { w, b1, b2 } = await spooled()
    await restoreAny(w, b1)
    await restoreAny(w, b2)
    await afterOk(w)
  })

  it('(S-11) b1 iki kez, sonra b2', async () => {
    const { w, b1, b2 } = await spooled()
    await restoreAny(w, b1)
    await restoreAny(w, b1)
    await restoreAny(w, b2)
    await afterOk(w)
  })

  it('(S-13) gerçek kol #12; #3 sonra #10 yüklenince "en az" denir (atLeast + metin)', async () => {
    const { w, b1, b2 } = await spooled()
    const r1 = await restoreAny(w, b1)
    expect(r1.lostAtLeast).toBe(false)
    w.collect()
    const r2 = await restoreAny(w, b2)
    expect(r2.notes.join(' ')).toContain('daha önce geride bırakılmış bir kola')
    expect(r2.lostAtLeast).toBe(true)
    expect(lossText(r2.lost, r2.lostAtLeast)).toMatch(/^en az \d+ kayıt kayıp$/)
  })
})

describe('S-18 toplayıcı kapalıyken ikinci geri yükleme ilk işaretten 15 dk sonra', () => {
  const late = { clock: { ...dclock, nowDate: () => new Date(Date.now() + 20 * 60_000) } }

  it('(S-18) b1 kabul, saat +20 dk, b2 kabul, sonra toplama: iş ok, hazır, sonraki yedek yüklenir', async () => {
    const w = world()
    await w.write(3)
    await w.anchor()
    w.collect()
    const b1 = await w.backup()
    await w.write(5)
    await w.anchor() // toplanmaz
    const b2 = await w.backup()
    await w.write(4)
    await w.anchor() // toplanmaz
    expect(await w.restore(b1, { acceptLoss: true })).toMatchObject({ status: 'restored' })
    expect(await w.restore(b2, { acceptLoss: true, ...late })).toMatchObject({ status: 'restored' })
    w.collect()
    expect(await w.check()).toEqual(OK)
    expect(w.withDb((db) => verifyAnchors(db, w.p.anchors, { spoolDir: w.p.spool }).mismatches)).toEqual([])
    await w.write(6)
    await w.anchor()
    w.collect()
    expect(await w.check()).toEqual(OK)
    const next = await w.backup()
    await w.write(1)
    expect(await w.restore(next, { acceptLoss: true })).toMatchObject({ status: 'restored' })
    w.collect()
    expect(await w.check()).toEqual(OK)
  })

  it('(S-18, CB-11 f) 15 dk\'dan eski spool işareti kanıt sayılmaz; taze olan sayılır', async () => {
    const w = world()
    const b = await lossy(w)
    await w.restore(b, { acceptLoss: true }) // işaret spool'da, toplanmadı
    const now = Date.now()
    const fresh = w.withDb((db) => verifyAnchors(db, w.p.anchors, { spoolDir: w.p.spool, nowMs: now }).acceptedLosses)
    const old = w.withDb((db) => verifyAnchors(db, w.p.anchors, { spoolDir: w.p.spool, nowMs: now + 20 * 60_000 }).acceptedLosses)
    expect(fresh.length).toBeGreaterThan(0)
    expect(old).toEqual([])
  })
})

describe('S-16/S-17 spool klasörü listelenmez', () => {
  /** macOS imzalı kurulumdaki gibi: spool'da yazma var, listeleme yok (-wx). */
  async function withNoListing<T>(w: World, f: () => Promise<T>): Promise<T> {
    chmodSync(w.p.spool, 0o300)
    try {
      return await f()
    } finally {
      chmodSync(w.p.spool, 0o700)
    }
  }

  it('(S-16) listeleme yasak spool: kayıplı yükleme yüklenir, toplamadan sonra iş ok', async () => {
    const w = world()
    const b = await lossy(w)
    const r = await withNoListing(w, () => w.restore(b, { acceptLoss: true }))
    expect(r).toMatchObject({ status: 'restored', lost: 1 })
    w.collect()
    expect(await w.check()).toEqual(OK)
  })

  it('(S-16) listeleme yasak spool: kayıpsız yükleme yüklenir, toplamadan sonra iş ok', async () => {
    const w = world()
    await w.write(2)
    await w.anchor()
    w.collect()
    const b = await w.backup()
    const r = await withNoListing(w, () => w.restore(b, {}))
    expect(r).toMatchObject({ status: 'restored', lost: 0 })
    w.collect()
    expect(await w.check()).toEqual(OK)
  })

  it('(S-17) spool\'a konan uydurma ad (dosya, klasör, sembolik bağ) işaretin üstünü değiştirmez', async () => {
    const w = world()
    const b = await lossy(w)
    writeFileSync(join(w.p.spool, '999999999999-x.json'), '{}')
    mkdirSync(join(w.p.spool, '999999999998-d.json'))
    symlinkSync('/nonexistent', join(w.p.spool, '999999999997-l.json'))
    expect(await w.restore(b, { acceptLoss: true })).toMatchObject({ status: 'restored', lost: 1 })
    const top = w.losses().at(-1)!.toSeq
    expect(top).toBeLessThan(1000)
    expect(top).toBeGreaterThanOrEqual(1)
  })
})
