import { chmodSync, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import type { Logger } from 'pino'
import type { Clock } from '../clock.js'
import type { JobExecutor } from '../jobs/worker.js'
import type { SnapshotResult } from '../jobs/handlers.js'
import type { Encryptor } from './age.js'

// Günlük yedek (spec-0001 §14.2, T-8b): `VACUUM INTO` (worker) → `integrity_check` → `age` ile şifreleme → düz dosya
// silinir. Düz dosya hiçbir koşulda yedek dizininde bırakılmaz.
//
// Tutma (CEO, 2026-11-27): son 3 günlük + bir "1 hafta önceki" + bir "1 ay önceki". Yeni yedek geldikçe eskiler silinir.
// Haftalık/aylık kopya, son kopya en az 7/30 gün eskiyse bugünkü yedekten alınır. Her katmanda yaşı eşiği geçen en
// yeni kopya ve ondan yeni olanlar kalır; daha eskiler silinir. Böylece eşikten eski bir kopya hep vardır ve katman
// başına en çok 2 dosya olur (biri eşiği geçmiş, biri yeni alınmış).

export const KEEP_DAILY = 3
export const WEEK_DAYS = 7
export const MONTH_DAYS = 30

export interface BackupResult {
  file: string
  weeklyFile: string | null
  monthlyFile: string | null
  bytes: number
  pruned: string[]
}

export interface BackupDeps {
  dbPath: string
  backupDir: string
  clock: Clock
  encryptor: Encryptor
  exec: JobExecutor
  logger?: Logger
}

const stamp = (d: Date): string => d.toISOString().slice(0, 10).replace(/-/g, '')

/** Dosya adındaki YYYYMMDD ile `now` arasındaki tam gün farkı (UTC). */
const ageDays = (file: string, now: Date): number => {
  const m = /-(\d{4})(\d{2})(\d{2})\.db\.age$/.exec(file)
  if (!m) return 0
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.floor((today - t) / 86_400_000)
}

export class BackupService {
  constructor(private readonly d: BackupDeps) {}

  async run(): Promise<BackupResult> {
    const { backupDir } = this.d
    mkdirSync(backupDir, { recursive: true, mode: 0o700 })
    const now = this.d.clock.now()
    const day = stamp(now)
    const plain = join(backupDir, `.tmp-daily-${day}.db`)
    const gz = join(backupDir, `.tmp-daily-${day}.db.gz`)
    const encTmp = join(backupDir, `.tmp-daily-${day}.db.age`)
    const final = join(backupDir, `daily-${day}.db.age`)
    rmSync(plain, { force: true })
    rmSync(gz, { force: true })
    try {
      const snap = await this.d.exec<SnapshotResult>('backup-snapshot', this.d.dbPath, { outPath: plain })
      chmodSync(plain, 0o600)
      if (snap.integrity !== 'ok') throw new Error(`integrity_check başarısız: ${snap.integrity}`)
      // Şifrelemeden önce gzip: şifreli veri sıkışmaz, SQLite sayfaları ise iyi sıkışır. Geri yükleme gzip'i kendiliğinden açar.
      await pipeline(createReadStream(plain), createGzip({ level: 9 }), createWriteStream(gz, { mode: 0o600 }))
      await this.d.encryptor.encrypt(gz, encTmp)
      renameSync(encTmp, final)
    } finally {
      rmSync(plain, { force: true })
      rmSync(gz, { force: true })
      rmSync(encTmp, { force: true })
    }
    const promote = (prefix: 'weekly-' | 'monthly-', days: number): string | null => {
      const newest = this.files(prefix).at(-1)
      if (newest !== undefined && ageDays(newest, now) < days) return null
      const f = join(backupDir, `${prefix}${day}.db.age`)
      copyFileSync(final, f)
      return f
    }
    const weeklyFile = promote('weekly-', WEEK_DAYS)
    const monthlyFile = promote('monthly-', MONTH_DAYS)
    return { file: final, weeklyFile, monthlyFile, bytes: statSync(final).size, pruned: this.prune() }
  }

  private files(prefix: string): string[] {
    const { backupDir } = this.d
    return existsSync(backupDir) ? readdirSync(backupDir).filter((f) => f.startsWith(prefix) && /-\d{8}\.db\.age$/.test(f)).sort() : []
  }

  /** Son 3 günlük kalır; haftalık/aylıkta eşiği (7/30 gün) geçen en yeni kopya ve ondan yeniler kalır. */
  prune(): string[] {
    const { backupDir } = this.d
    const now = this.d.clock.now()
    const removed: string[] = []
    const drop = (fs: string[]): void => {
      for (const f of fs) {
        rmSync(join(backupDir, f), { force: true })
        removed.push(f)
      }
    }
    const daily = this.files('daily-')
    drop(daily.slice(0, Math.max(daily.length - KEEP_DAILY, 0)))
    for (const [prefix, days] of [['weekly-', WEEK_DAYS], ['monthly-', MONTH_DAYS]] as const) {
      const fs = this.files(prefix)
      let anchor = -1
      fs.forEach((f, i) => { if (ageDays(f, now) >= days) anchor = i })
      if (anchor > 0) drop(fs.slice(0, anchor))
    }
    return removed
  }

  list(): string[] {
    return existsSync(this.d.backupDir) ? readdirSync(this.d.backupDir).filter((f) => /^(daily|weekly|monthly|pre-restore)-.*\.db\.age$/.test(f)).sort() : []
  }
}
