import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect } from 'vitest'
import { sealAuditRecord } from '@tabtab/domain'
import { FileAnchorSpool } from '../../src/audit/anchor-spool.js'
import { asSystem } from '../helpers.js'
import { auditChainReadyCheck } from '../../src/audit/ready.js'
import { AuditService, rowToSealed } from '../../src/audit/service.js'
import { readAnchorLog, verifyAnchors, verifyChain } from '../../src/audit/verify.js'
import { BackupService } from '../../src/backup/service.js'
import { restoreBackup, type RestoreDeps, type RestoreResult } from '../../src/backup/restore.js'
import { domainClock, systemClock } from '../../src/clock.js'
import { openDatabase, type Db } from '../../src/db/connection.js'
import { migrate } from '../../src/db/migrate.js'
import { ulidIdGen } from '../../src/ids.js'
import { JobRunner } from '../../src/jobs/runner.js'
import { JOB_AUDIT_FULL, standardJobs } from '../../src/jobs/standard.js'
import { runInline } from '../../src/jobs/worker.js'
import { NotificationService } from '../../src/notifications/service.js'
import { FakeAge } from '../jobs/fake-age.js'
import { memoryLogger } from '../helpers.js'
import { inTx, readTail } from './helpers.js'
import { SqliteAsyncDb } from '../../src/db/async.js'

// Kabul edilen kayıp testlerinin ortak dünyası: gerçek BackupService, restoreBackup, dosya spool'u ve GERÇEK toplayıcı betiği. Uydurma veri.

const COLLECT = fileURLToPath(new URL('../../../../deploy/container/anchor-collect.sh', import.meta.url))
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

export function world() {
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
  return { dir, p, age, withDb, write, anchor, collect, backup, deps, restore, check, losses, tail, log, rewrite, cut, atOf }
}
export type World = ReturnType<typeof world>
export const OK = { job: 'ok', ready: true }
export const ALARM = { job: 'failed', ready: false }

/** Yedek seq 0, çapa seq 1 (CB-10'un çıkış durumu). */
export async function lossy(w: World, kind: 'full' | 'db' = 'full'): Promise<string> {
  const b = await w.backup(kind)
  await w.write(1)
  await w.anchor()
  w.collect()
  return b
}

export const BOTH = { acceptLoss: true, acceptUnexplained: true }
export const mismatches = (w: World) => w.withDb((db) => verifyAnchors(db, w.p.anchors, { spoolDir: w.p.spool }).mismatches)

export type SeedRun = { seed: number; trace: string; problems: string[] }

/**
 * Rastgele geçmiş: yazma, çapa, toplama, yedek ve (bayrak merdiveniyle) geri yükleme karışımı. Aynı tohum aynı geçmişi verir.
 * Beklenen: son toplamadan sonra kalıcı alarm yok, sahte olmayan hiçbir yedek reddedilmez, temiz durumda sonraki yedek yüklenir.
 */
export async function runSeed(seed: number): Promise<SeedRun> {
  let x = seed * 7919 + 13
  const rnd = (n: number): number => {
    x = (x * 1103515245 + 12345) % 2147483648
    return Math.floor((x / 2147483648) * n)
  }
  const code = (e: unknown): string => String((e as { code?: string }).code)
  const slow = seed % 3 === 0 // toplayıcı uzun süre kapalı
  const problems: string[] = []
  const w = world()
  await w.write(2)
  await w.anchor()
  w.collect()
  const bk: string[] = [await w.backup()]
  const trace: string[] = ['b0']
  for (let i = 0; i < 14; i++) {
    const o = rnd(10)
    if (o < 3) {
      const k = 1 + rnd(5)
      await w.write(k)
      trace.push('w' + k)
    } else if (o < 5) {
      await w.anchor()
      trace.push('a')
      if (!slow) {
        w.collect()
        trace.push('c')
      }
    } else if (o < 6) {
      w.collect()
      trace.push('c')
    } else if (o < 7) {
      bk.push(await w.backup())
      trace.push(`B${bk.length - 1}@${w.tail()}`)
    } else {
      const j = rnd(bk.length)
      const before = w.tail()
      let r: RestoreResult | null = null
      let how = ''
      for (const f of [{}, { acceptLoss: true }, BOTH]) {
        try {
          r = await w.restore(bk[j]!, f)
        } catch (e) {
          how = 'ERR ' + code(e)
          r = null
          break
        }
        if (r.status === 'restored') {
          how = f === BOTH ? 'both' : 'acceptLoss' in f ? 'loss' : 'none'
          break
        }
        if (w.tail() !== before) problems.push('onaysız istek veritabanını değiştirdi')
      }
      if (r?.status === 'restored' && !r.marker && how === 'loss') {
        trace.push('yinele') // işaretsiz kayıplı yükleme: ikinci bayrakla yinelenir
        try {
          r = await w.restore(bk[j]!, BOTH)
          how = 'both'
        } catch (e) {
          how = 'ERR ' + code(e)
          r = null
        }
      }
      trace.push(`R${j}:${how}:${r?.restoredSeq}/${r?.marker ? r.marker.base + '-' + r.marker.top : ''}`)
      if (how.startsWith('ERR')) problems.push(`sahte olmayan yedek reddedildi (${how})`)
      if (r?.preRestoreBackup && rnd(2)) bk.push(r.preRestoreBackup)
    }
  }
  w.collect()
  const c = await w.check()
  if (c.job !== 'ok' || !c.ready) problems.push(`kalıcı alarm (${c.job}, hazır=${c.ready}) ${JSON.stringify(mismatches(w))}`)
  else {
    await w.write(1)
    const n = await w.backup()
    try {
      await w.restore(n, {})
    } catch (e) {
      problems.push(`temiz durumda sonraki yedek reddedildi (${code(e)})`)
    }
  }
  while (cleanups.length) cleanups.pop()!()
  return { seed, trace: trace.join(' '), problems }
}
