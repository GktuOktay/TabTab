import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from 'pino'
import type { Clock } from '../clock.js'
import type { JobExecutor } from '../jobs/worker.js'
import type { SnapshotResult } from '../jobs/handlers.js'
import type { Encryptor } from './age.js'
import { ArchiveError, backupFileName, buildArchive, cleanupLeftovers, freeBytes as diskFree, fsyncPath, gzipWithDigest, parseBackupName, type ArchiveFailure, type BackupKind, type BackupTier, type MissingFile } from './archive.js'

// Günlük yedek (spec-0001 §14.2, T-8b; spec 0021): `VACUUM INTO` (worker) → `integrity_check` → dosya listesi ve baytlar → zip → `age`
// → yayım. Ara dosyalar çalıştırmaya özel `.tmp-<rastgele>` klasöründe (0700) durur ve hiçbir koşulda yedek dizininde bırakılmaz.
// Ad türleri: `full` hepsi, `partial` veritabanı + sağlam dosyalar, `db` yalnız veritabanı (arşiv kurulamadı ya da `filesDir` yok).
//
// Tutma (CEO, 2026-11-27): son 3 günlük + bir "1 hafta önceki" + bir "1 ay önceki"; GÜN sayar, üç tür birlikte. Haftalık/aylık kopya, son kopya
// en az 7/30 gün eskiyse alınır (varsa o günün `full`'ından, yoksa en yeni türden). Her katmanda yaşı eşiği geçen en yeni gün ve ondan yeniler
// kalır. Yeni `full` aynı gün ve katmandaki `partial`/`db`'yi siler, tersi olmaz: gün+katman başına en çok 2 dosya (full + en yeni diğeri).
// En yeni `full` hiç silinmez. `pre-restore-*` ve `pre-update-*` dosyalarına dokunulmaz.

export const KEEP_DAILY = 3
export const WEEK_DAYS = 7
export const MONTH_DAYS = 30

export interface BackupResult {
  file: string
  weeklyFile: string | null
  monthlyFile: string | null
  bytes: number
  pruned: string[]
  kind: BackupKind
  /** `full` ise true: veritabanı ve listedeki tüm dosyalar yedekte. */
  complete: boolean
  /** `kind: 'db'` ise arşivin kurulamama nedeni; aksi halde null. */
  reason: ArchiveFailure | null
  filesBackedUp: number
  /** Yedeğe giremeyen dosyalar (tümü; bildirim ve ayrıntı en çok 20'sini gösterir). */
  missing: MissingFile[]
}

export interface BackupDeps {
  dbPath: string
  backupDir: string
  clock: Clock
  encryptor: Encryptor
  exec: JobExecutor
  logger?: Logger
  /** Dosya deposu kökü. Yoksa yedek `.db.age` + `files_failed` olur. */
  filesDir?: string | undefined
  /** Manifest'e yazılır. */
  appVersion?: string | undefined
  /** Test için boş alan okuyucu (varsayılan `statfs`). */
  freeBytes?: ((dir: string) => number) | undefined
}

const stamp = (d: Date): string => d.toISOString().slice(0, 10).replace(/-/g, '')
const RANK: Record<BackupKind, number> = { db: 0, partial: 1, full: 2 }

/** Dosya adındaki YYYYMMDD ile `now` arasındaki tam gün farkı (UTC). */
const ageDaysOf = (day: string, now: Date): number => {
  const t = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)))
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.floor((today - t) / 86_400_000)
}

interface Entry {
  name: string
  tier: BackupTier
  day: string
  kind: BackupKind
}

export class BackupService {
  constructor(private readonly d: BackupDeps) {}

  /** Sunucu açılışında ve her yedekte: 6 saatten eski `.tmp-*`/`.restore-*` kalıntısını siler. Silinen adları döner. */
  cleanup(): string[] {
    return cleanupLeftovers(this.d.backupDir, { now: this.d.clock.now().getTime() })
  }

  async run(): Promise<BackupResult> {
    const { backupDir } = this.d
    mkdirSync(backupDir, { recursive: true, mode: 0o700 })
    this.cleanup()
    const now = this.d.clock.now()
    const day = stamp(now)
    const work = mkdtempSync(join(backupDir, '.tmp-'))
    chmodSync(work, 0o700)
    try {
      const plain = join(work, 'snapshot.db')
      const gz = join(work, 'database.db.gz')
      const snap = await this.d.exec<SnapshotResult>('backup-snapshot', this.d.dbPath, { outPath: plain })
      chmodSync(plain, 0o600)
      if (snap.integrity !== 'ok') throw new Error(`integrity_check başarısız: ${snap.integrity}`)
      // Şifrelemeden önce gzip: şifreli veri sıkışmaz, SQLite sayfaları ise iyi sıkışır. Geri yükleme gzip'i kendiliğinden açar.
      const dbInfo = await gzipWithDigest(plain, gz)
      const out = join(work, 'out.age')
      let kind: BackupKind = 'db'
      let reason: ArchiveFailure | null = null
      let missing: MissingFile[] = []
      let backedUp = 0
      try {
        if (!this.d.filesDir) throw new ArchiveError('files_failed', 'dosya deposu ayarlı değil')
        const zip = join(work, 'archive.zip')
        const built = await buildArchive({ snapshotPath: plain, dbGzPath: gz, db: dbInfo, zipPath: zip, filesDir: this.d.filesDir, appVersion: this.d.appVersion ?? 'unknown', createdAt: now.toISOString(), freeBytes: () => (this.d.freeBytes ?? diskFree)(backupDir) })
        await this.d.encryptor.encrypt(zip, out)
        kind = built.kind
        missing = built.manifest.files.missing
        backedUp = built.manifest.files.count
      } catch (e) {
        reason = e instanceof ArchiveError ? e.code : (e as NodeJS.ErrnoException).code === 'ENOSPC' ? 'no_space' : 'files_failed'
        this.d.logger?.warn({ reason, err: e instanceof Error ? e.message : String(e) }, 'tam yedek kurulamadı; yalnız veritabanı yedekleniyor')
        rmSync(join(work, 'archive.zip'), { force: true })
        rmSync(out, { force: true })
        await this.d.encryptor.encrypt(gz, out)
      }
      const final = join(backupDir, backupFileName('daily', day, kind))
      this.publish(out, final)
      this.dedupe('daily', day, kind)
      const weeklyFile = this.promote(work, 'weekly', WEEK_DAYS, now, day, final, kind)
      const monthlyFile = this.promote(work, 'monthly', MONTH_DAYS, now, day, final, kind)
      return { file: final, weeklyFile, monthlyFile, bytes: statSync(final).size, pruned: this.prune(), kind, complete: kind === 'full', reason, filesBackedUp: backedUp, missing }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }

  /** fsync + rename: yayımlanan dosya ya tamdır ya da yoktur. */
  private publish(src: string, dest: string): void {
    fsyncPath(src)
    renameSync(src, dest)
    fsyncPath(this.d.backupDir)
  }

  /** Haftalık/aylık kopya: o günün `full`'ından (varsa), yoksa yeni dosyadan. Aynı gün yeniden çalışmada kopya tazelenir. */
  private promote(work: string, tier: 'weekly' | 'monthly', days: number, now: Date, day: string, final: string, kind: BackupKind): string | null {
    const newest = this.entries(tier).at(-1)
    if (newest !== undefined && newest.day !== day && ageDaysOf(newest.day, now) < days) return null
    const todaysFull = join(this.d.backupDir, backupFileName('daily', day, 'full'))
    const [src, k] = existsSync(todaysFull) ? [todaysFull, 'full' as const] : [final, kind]
    const tmp = join(work, `${tier}.age`)
    copyFileSync(src, tmp)
    const dest = join(this.d.backupDir, backupFileName(tier, day, k))
    this.publish(tmp, dest)
    this.dedupe(tier, day, k)
    return dest
  }

  /** Aynı gün+katmanda: yeni `full` hepsini siler; yeni `partial`/`db` yalnız öbür `full` olmayan türü siler (en çok 2 dosya). */
  private dedupe(tier: BackupTier, day: string, kind: BackupKind): void {
    for (const e of this.entries(tier)) {
      if (e.day !== day || e.kind === kind) continue
      if (kind === 'full' || e.kind !== 'full') rmSync(join(this.d.backupDir, e.name), { force: true })
    }
  }

  private entries(tier: BackupTier): Entry[] {
    const { backupDir } = this.d
    if (!existsSync(backupDir)) return []
    const out: Entry[] = []
    for (const name of readdirSync(backupDir)) {
      const p = parseBackupName(name)
      if (p && p.tier === tier) out.push({ name, ...p })
    }
    return out.sort((a, b) => (a.day === b.day ? RANK[a.kind] - RANK[b.kind] : a.day < b.day ? -1 : 1))
  }

  /** Son 3 günlük gün kalır; haftalık/aylıkta eşiği (7/30 gün) geçen en yeni gün ve ondan yeniler kalır; en yeni `full` korunur. */
  prune(): string[] {
    const { backupDir } = this.d
    const now = this.d.clock.now()
    const removed: string[] = []
    const all = (['daily', 'weekly', 'monthly'] as const).flatMap((t) => this.entries(t)).filter((e) => e.kind === 'full')
    let keep: Entry | undefined
    for (const e of all) if (!keep || e.day > keep.day) keep = e
    const drop = (es: Entry[]): void => {
      for (const e of es) {
        if (keep && e.name === keep.name) continue
        rmSync(join(backupDir, e.name), { force: true })
        removed.push(e.name)
      }
    }
    const daily = this.entries('daily')
    const days = [...new Set(daily.map((e) => e.day))]
    const oldDays = new Set(days.slice(0, Math.max(days.length - KEEP_DAILY, 0)))
    drop(daily.filter((e) => oldDays.has(e.day)))
    for (const [tier, limit] of [['weekly', WEEK_DAYS], ['monthly', MONTH_DAYS]] as const) {
      const es = this.entries(tier)
      const ds = [...new Set(es.map((e) => e.day))]
      let anchor = -1
      ds.forEach((dd, i) => { if (ageDaysOf(dd, now) >= limit) anchor = i })
      if (anchor > 0) {
        const old = new Set(ds.slice(0, anchor))
        drop(es.filter((e) => old.has(e.day)))
      }
    }
    return removed
  }

  list(): string[] {
    return existsSync(this.d.backupDir) ? readdirSync(this.d.backupDir).filter((f) => /^(daily|weekly|monthly|pre-restore)-.*\.age$/.test(f)).sort() : []
  }
}
