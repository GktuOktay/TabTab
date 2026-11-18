import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from 'pino'
import type { Clock } from '../clock.js'
import type { JobExecutor } from '../jobs/worker.js'
import type { SnapshotResult } from '../jobs/handlers.js'
import type { Encryptor } from './age.js'

// Günlük yedek (spec-0001 §14.2, T-8b): `VACUUM INTO` (worker) → `integrity_check` → `age` ile şifreleme → düz dosya
// silinir. 14 günlük + 8 haftalık tutma. Düz dosya hiçbir koşulda yedek dizininde bırakılmaz.

export const KEEP_DAILY = 14
export const KEEP_WEEKLY = 8

export interface BackupResult {
  file: string
  weeklyFile: string | null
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

export class BackupService {
  constructor(private readonly d: BackupDeps) {}

  async run(): Promise<BackupResult> {
    const { backupDir } = this.d
    mkdirSync(backupDir, { recursive: true, mode: 0o700 })
    const now = this.d.clock.now()
    const day = stamp(now)
    const plain = join(backupDir, `.tmp-daily-${day}.db`)
    const encTmp = join(backupDir, `.tmp-daily-${day}.db.age`)
    const final = join(backupDir, `daily-${day}.db.age`)
    rmSync(plain, { force: true })
    try {
      const snap = await this.d.exec<SnapshotResult>('backup-snapshot', this.d.dbPath, { outPath: plain })
      chmodSync(plain, 0o600)
      if (snap.integrity !== 'ok') throw new Error(`integrity_check başarısız: ${snap.integrity}`)
      await this.d.encryptor.encrypt(plain, encTmp)
      renameSync(encTmp, final)
    } finally {
      rmSync(plain, { force: true })
      rmSync(encTmp, { force: true })
    }
    let weeklyFile: string | null = null
    if (now.getUTCDay() === 0) {
      weeklyFile = join(backupDir, `weekly-${day}.db.age`)
      copyFileSync(final, weeklyFile)
    }
    return { file: final, weeklyFile, bytes: statSync(final).size, pruned: this.prune() }
  }

  /** En yeni 14 günlük + 8 haftalık kalır (ad tarih sıralıdır). */
  prune(): string[] {
    const { backupDir } = this.d
    if (!existsSync(backupDir)) return []
    const removed: string[] = []
    for (const [prefix, keep] of [['daily-', KEEP_DAILY], ['weekly-', KEEP_WEEKLY]] as const) {
      const files = readdirSync(backupDir).filter((f) => f.startsWith(prefix) && f.endsWith('.db.age')).sort()
      for (const f of files.slice(0, Math.max(files.length - keep, 0))) {
        rmSync(join(backupDir, f), { force: true })
        removed.push(f)
      }
    }
    return removed
  }

  list(): string[] {
    return existsSync(this.d.backupDir) ? readdirSync(this.d.backupDir).filter((f) => /^(daily|weekly|pre-restore)-.*\.db\.age$/.test(f)).sort() : []
  }
}
