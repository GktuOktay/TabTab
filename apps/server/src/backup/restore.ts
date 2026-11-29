import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import { chmodSync, closeSync, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, readSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from 'pino'
import type { IdGen, Clock as DomainClock } from '@tabtab/domain'
import { AuditService } from '../audit/service.js'
import type { AnchorSpool } from '../audit/anchor-spool.js'
import { verifyAnchors, verifyChain, type ChainResult } from '../audit/verify.js'
import { openDatabase } from '../db/connection.js'
import { migrate } from '../db/migrate.js'
import { NotificationService } from '../notifications/service.js'
import type { JobExecutor } from '../jobs/worker.js'
import type { SnapshotResult } from '../jobs/handlers.js'
import type { Decryptor, Encryptor } from './age.js'

// Geri yükleme (spec-0001 §14.2, B-6, T-8b). Yıkıcı adımdan ÖNCE her şey salt okunur doğrulanır; çapa karşılaştırması
// kayıp gösterirse açık onay (`acceptLoss`) olmadan hiçbir şey değişmez. Mevcut DB'nin şifreli yedeği alınmadan
// (age yoksa) geri yükleme yapılmaz.

export type RestoreStatus = 'restored' | 'needs_confirmation'

export interface RestoreResult {
  status: RestoreStatus
  /** Yedekteki son denetim `seq`'i. */
  restoredSeq: number
  /** Host çapasındaki en büyük `seq` (çapa yoksa null). */
  anchorSeq: number | null
  /** Yedek sonrası kaybolan kayıt sayısı (çapa seq'i − yedek seq'i, ≥ 0). */
  lost: number
  preRestoreBackup: string | null
  chain: ChainResult | null
}

export class RestoreError extends Error {
  constructor(
    readonly code: 'integrity' | 'chain_broken' | 'anchor_mismatch' | 'pre_backup_failed' | 'file_missing',
    message: string,
  ) {
    super(message)
    this.name = 'RestoreError'
  }
}

export interface RestoreDeps {
  /** Yedek dosyası: `.age` ise `decryptor` ve `identityFile` gerekir; aksi halde düz SQLite dosyası (yalnız test/acil). */
  file: string
  dbPath: string
  backupDir: string
  anchorsDir?: string | undefined
  identityFile?: string | undefined
  decryptor?: Decryptor | undefined
  encryptor: Encryptor
  exec: JobExecutor
  clock: DomainClock & { nowDate(): Date }
  ids: IdGen
  spool?: AnchorSpool | undefined
  acceptLoss?: boolean
  logger?: Logger
}

async function gunzipIfNeeded(path: string): Promise<void> {
  const fd = openSync(path, 'r')
  const head = Buffer.alloc(2)
  try {
    readSync(fd, head, 0, 2, 0)
  } finally {
    closeSync(fd)
  }
  if (head[0] !== 0x1f || head[1] !== 0x8b) return
  const out = `${path}.unz`
  await pipeline(createReadStream(path), createGunzip(), createWriteStream(out, { mode: 0o600 }))
  renameSync(out, path)
}

export async function restoreBackup(d: RestoreDeps): Promise<RestoreResult> {
  if (!existsSync(d.file)) throw new RestoreError('file_missing', `yedek bulunamadı: ${d.file}`)
  mkdirSync(d.backupDir, { recursive: true, mode: 0o700 })
  const work = mkdtempSync(join(d.backupDir, '.restore-'))
  chmodSync(work, 0o700)
  const candidate = join(work, 'candidate.db')
  try {
    // 1) Çöz (ya da düz dosyayı kopyala).
    if (d.file.endsWith('.age')) {
      if (!d.decryptor || !d.identityFile) throw new RestoreError('file_missing', 'şifreli yedek için --identity (CEO anahtarı) gerekli')
      await d.decryptor.decrypt(d.file, candidate, d.identityFile)
    } else copyFileSync(d.file, candidate)
    chmodSync(candidate, 0o600)
    // Sıkıştırılmış yedek (gzip sihirli baytları 1f 8b) yerinde açılır; eski sıkıştırılmamış yedekler olduğu gibi kalır.
    await gunzipIfNeeded(candidate)

    // 2) Salt okur doğrulama: bütünlük, zincir, çapa.
    const ro = openDatabase(candidate, { readonly: true })
    let chain: ChainResult
    let restoredSeq: number
    let anchorSeq: number | null = null
    let lost = 0
    try {
      const ic = ro.pragma('integrity_check') as Array<{ integrity_check: string }>
      if (ic.length !== 1 || ic[0]!.integrity_check !== 'ok') throw new RestoreError('integrity', 'yedek integrity_check geçmedi')
      chain = verifyChain(ro)
      if (!chain.ok) throw new RestoreError('chain_broken', `yedekteki denetim zinciri bozuk (seq ${chain.brokenAtSeq}, ${chain.reason}); geri yüklenmez`)
      restoredSeq = chain.verifiedSeq
      if (d.anchorsDir) {
        const a = verifyAnchors(ro, d.anchorsDir)
        const bad = a.mismatches.filter((m) => m.kind === 'hash_mismatch' || m.kind === 'missing_row')
        if (bad.length) throw new RestoreError('anchor_mismatch', `yedek çapalarla çelişiyor (seq ${bad.map((b) => b.seq).join(',')}): zincir yeniden yazılmış olabilir`)
        anchorSeq = a.lastAnchorSeq
        const maxAhead = a.mismatches.filter((m) => m.kind === 'ahead_of_db').reduce((mx, m) => Math.max(mx, m.seq), 0)
        if (maxAhead > restoredSeq) lost = maxAhead - restoredSeq
      }
    } finally {
      ro.close()
    }
    if (lost > 0 && !d.acceptLoss) {
      return { status: 'needs_confirmation', restoredSeq, anchorSeq, lost, preRestoreBackup: null, chain }
    }

    // 3) Mevcut DB'nin şifreli yedeği (yıkıcı adımdan önce). Başarısızsa durur.
    let preRestoreBackup: string | null = null
    if (existsSync(d.dbPath)) {
      const plain = join(work, 'pre-restore.db')
      const enc = join(d.backupDir, `pre-restore-${d.clock.nowDate().toISOString().replace(/[-:.]/g, '').slice(0, 15)}.db.age`)
      try {
        const snap = await d.exec<SnapshotResult>('backup-snapshot', d.dbPath, { outPath: plain })
        chmodSync(plain, 0o600)
        if (snap.integrity !== 'ok') throw new Error(`mevcut DB integrity_check: ${snap.integrity}`)
        await d.encryptor.encrypt(plain, enc)
        preRestoreBackup = enc
      } catch (e) {
        throw new RestoreError('pre_backup_failed', `mevcut DB yedeklenemedi, geri yükleme iptal: ${(e as Error).message}`)
      }
    }

    // 4) Değiştir: eski dosya ve WAL/SHM kaldırılır, aday yerine konur.
    for (const suffix of ['', '-wal', '-shm']) rmSync(d.dbPath + suffix, { force: true })
    copyFileSync(candidate, d.dbPath)

    // 5) Migration, tam zincir doğrulaması, geri yükleme olayı.
    const db = openDatabase(d.dbPath)
    try {
      migrate(db, { nowIso: () => d.clock.nowIso() })
      const after = verifyChain(db)
      if (!after.ok) throw new RestoreError('chain_broken', `geri yükleme sonrası zincir bozuk (seq ${after.brokenAtSeq})`)
      const audit = new AuditService({ db, clock: d.clock, ids: d.ids, ...(d.logger ? { logger: d.logger } : {}), ...(d.spool ? { spool: d.spool } : {}) })
      const notes = new NotificationService(db, d.clock, d.ids)
      db.transaction(() => {
        audit.append(
          {
            principal: { kind: 'system', job: 'restore' },
            via: 'cli',
            action: 'restore',
            recordType: 'database',
            recordId: 'main',
            summary: `Veritabanı geri yüklendi (seq ${restoredSeq})${lost > 0 ? `; yedek sonrası ${lost} kayıt kayıp` : ''}`,
            payload: { restoredSeq, anchorSeq, lost },
          },
          { anchor: true },
        )
        if (lost > 0) {
          notes.notify({ event: 'audit_alarm', title: `Geri yükleme: yedek sonrası ${lost} denetim kaydı kayıp`, toPath: '/denetim', record: null })
        }
      }).immediate()
      audit.flushAnchors()
      return { status: 'restored', restoredSeq, anchorSeq, lost, preRestoreBackup, chain: after }
    } finally {
      db.close()
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
