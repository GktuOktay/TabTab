import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, closeSync, constants, copyFileSync, createReadStream, createWriteStream, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, renameSync, rmSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { createGunzip } from 'node:zlib'
import Database from 'better-sqlite3'
import type { Logger } from 'pino'
import type { IdGen, Clock as DomainClock } from '@tabtab/domain'
import { AuditService } from '../audit/service.js'
import { writeMarker, type AnchorSpool } from '../audit/anchor-spool.js'
import { markerKind, markerPayload, verifyChain, type AnchorMismatch, type ChainResult } from '../audit/verify.js'
import { assertOutsideTx, runInContext, SqliteAsyncDb } from '../db/async.js'
import { openDatabase, type Db } from '../db/connection.js'
import { migrate } from '../db/migrate.js'
import { NotificationService } from '../notifications/service.js'
import type { JobExecutor } from '../jobs/worker.js'
import { ZipError, ZipReader, ZipWriter } from '../transfer/zip.js'
import { applyAccess, readOldAccess, type AccessSummary, type OldAccess } from './access.js'
import type { Decryptor, Encryptor } from './age.js'
import { ARCHIVE_LIMITS, BackupFormatError, cleanupLeftovers, ENTRY_DB, ENTRY_MANIFEST, fileEntryName, freeBytes as diskFree, fsyncPath, holdWorkDir, listFileShas, parseManifest, shaOfEntryName, type BackupManifest } from './archive.js'
import { checkCandidate, hasAuditTable, lossText, planLoss, unexplainedAnchors, type AnchorSources, type CandidateCheck, type LossPlan, type OldDb } from './loss.js'

// Geri yükleme (spec-0001 §14.2, B-6, T-8b; spec 0021). Sıra:
//   1 adayı doğrula → 2 eski veritabanını kilitle ve denetle → 3 pre-restore → 4 dosyaları ekle → 5 yeni veritabanını hazırla
//   → 6 işareti yaz → 7 rename + klasör fsync → 8 çapaları gönder.
// 7. adıma dek eski veritabanı yerindedir: fırlatılan HER hata "veritabanı değişmedi" demektir. 7'den sonraki hata yalnız uyarıdır.
//
// DİKKAT (POSIX kilidi): kilit alındıktan sonra bu süreç canlı veritabanı dosyasını `fs` ile AÇMAZ; açıp kapatmak süreçteki bütün
// fcntl kilitlerini, yani SQLite'ın özel kilidini düşürür. Ham kopya bu yüzden alt süreçte alınır.

export type RestoreStatus = 'restored' | 'needs_confirmation'

export interface RestoreFiles {
  /** Geri yüklenen veritabanının gösterdiği farklı bayt sayısı (= written + present + missing). */
  total: number
  written: number
  present: number
  missing: number
  /** Eksiklerin ham adları (en çok 20; logo için özet). Yalnız konsola, süzülerek yazılır; günlük ve bildirime girmez. */
  missingNames: string[]
}

export interface RestoreResult {
  status: RestoreStatus
  /** Yedekteki son denetim `seq`'i. */
  restoredSeq: number
  /** Host çapasındaki en büyük `seq` (işaret satırları dışında; çapa yoksa null). */
  anchorSeq: number | null
  /** Kaybolan denetim kaydı sayısı; `lostAtLeast` ise alt sınır. */
  lost: number
  lostAtLeast: boolean
  preRestoreBackup: string | null
  chain: ChainResult | null
  /** `needs_confirmation`: yalnız `--accept-loss` yetmez, `--accept-unexplained` de gerekir. */
  needsAcceptUnexplained: boolean
  /** `--accept-loss` geri yükler ama kayıp işareti yazılmaz (zincir alarmı sürer); kabul için `--accept-unexplained` gerekir. */
  unproven: boolean
  /** Onayın gerekçeleri. */
  notes: string[]
  /** Yazılan çapalı işaret. */
  marker: { base: number; top: number; unproven: boolean } | null
  /** İşaretsiz biten kayıplı geri yüklemede açıklanamayan çapalar. */
  unexplained: AnchorMismatch[]
  files: RestoreFiles
  /** Uygulanan erişim kuralları (spec 0024); `needs_confirmation`'da null. */
  access: AccessSummary | null
  /** Takası engellemeyen sorunlar (çapa gönderilemedi, ham pre-restore …). */
  warnings: string[]
}

export type RestoreErrorCode =
  | 'integrity'
  | 'chain_broken'
  | 'anchor_mismatch'
  | 'pre_backup_failed'
  | 'file_missing'
  | 'archive_invalid'
  | 'no_space'
  | 'db_in_use'
  | 'files_failed'
  | 'prepare_failed'
  | 'marker_failed'
  | 'swap_failed'

export class RestoreError extends Error {
  constructor(
    readonly code: RestoreErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RestoreError'
  }
}

/** Tamamlanan adım (kesinti testleri için). `marker` yalnız işaret yazıldıysa, `swapped` `rename` + klasör `fsync`'inden sonradır. */
export type RestoreStep = 'verified' | 'locked' | 'pre_restore' | 'files' | 'prepared' | 'marker' | 'swapped'

export interface RestoreDeps {
  /** Yedek dosyası: `.age` ise `decryptor` ve `identityFile` gerekir. Açılmış içerik zip (tam/kısmi), gzip ya da düz SQLite olabilir. */
  file: string
  dbPath: string
  backupDir: string
  /** Dosya deposu kökü; dosya içeren arşivde zorunludur. */
  filesDir?: string | undefined
  anchorsDir?: string | undefined
  /** Kabul edilmiş kayıp işaretinin yazılacağı spool klasörü. Yoksa işaret yazılamaz (uyarı; zincir alarmı sürer). */
  spoolDir?: string | undefined
  identityFile?: string | undefined
  decryptor?: Decryptor | undefined
  encryptor: Encryptor
  /** Kullanılmaz (eski çağıranlar için): eski veritabanı kilit altında aynı bağlantıdan yedeklenir. */
  exec?: JobExecutor
  clock: DomainClock & { nowDate(): Date }
  ids: IdGen
  spool?: AnchorSpool | undefined
  acceptLoss?: boolean
  acceptUnexplained?: boolean
  logger?: Logger
  /** Test için boş alan okuyucu (varsayılan `statfs`). */
  freeBytes?: ((dir: string) => number) | undefined
  onStep?: ((step: RestoreStep) => void) | undefined
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const sqliteCode = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? '')
const isFull = (e: unknown): boolean => ['ENOSPC', 'EDQUOT', 'SQLITE_FULL'].includes(sqliteCode(e))
const sizeOf = (p: string): number => {
  try {
    return statSync(p).size
  } catch {
    return 0
  }
}
const dbPlusWal = (p: string): number => sizeOf(p) + sizeOf(`${p}-wal`)
const integrityOk = (db: Db): boolean => {
  const r = db.pragma('integrity_check') as Array<{ integrity_check: string }>
  return r.length === 1 && r[0]!.integrity_check === 'ok'
}
/** En yakın var olan üst klasör (henüz kurulmamış `/data` için boş alan sorgusu). */
const existingDir = (p: string): string => (existsSync(p) || dirname(p) === p ? p : existingDir(dirname(p)))

// --- 1. Adayı doğrula ------------------------------------------------------------------------------------------------

type Payload = 'zip' | 'gzip' | 'sqlite'

/** Tür addan değil içerikten anlaşılır. */
function detectPayload(path: string): Payload {
  const fd = openSync(path, 'r')
  const head = Buffer.alloc(16)
  try {
    readSync(fd, head, 0, 16, 0)
  } finally {
    closeSync(fd)
  }
  if (head.readUInt32LE(0) === 0x04034b50) return 'zip'
  if (head[0] === 0x1f && head[1] === 0x8b) return 'gzip'
  if (head.toString('latin1') === 'SQLite format 3\0') return 'sqlite'
  throw new RestoreError('archive_invalid', 'yedek biçimi tanınmadı (tam yedek, sıkıştırılmış ya da düz veritabanı değil)')
}

/** gzip'i `limit` bayta kadar açar; aşılırsa `onLimit` hatası. */
async function gunzipLimited(src: Readable, out: string, limit: number, onLimit: () => RestoreError): Promise<{ size: number; sha256: string }> {
  const hash = createHash('sha256')
  let size = 0
  const guard = new Transform({
    transform(chunk: Buffer, _e, cb) {
      size += chunk.length
      if (size > limit) return cb(onLimit())
      hash.update(chunk)
      cb(null, chunk)
    },
  })
  try {
    await pipeline(src, createGunzip(), guard, createWriteStream(out, { mode: 0o600, flags: 'wx' }))
  } catch (e) {
    if (isFull(e)) throw new RestoreError('no_space', 'yedek açılırken disk doldu')
    if (sqliteCode(e).startsWith('Z_')) throw new RestoreError('archive_invalid', `yedek sıkıştırması bozuk (${errText(e)})`)
    throw e
  }
  return { size, sha256: hash.digest('hex') }
}

interface Archive {
  zip: ZipReader
  manifest: BackupManifest
  shas: string[]
}

/** Merkezi dizin ve manifest denetimi: hiçbir girdi açılmadan sınır, ad ve toplamlar. */
async function readArchive(path: string): Promise<Archive> {
  const L = ARCHIVE_LIMITS
  const bad = (m: string): never => {
    throw new RestoreError('archive_invalid', `yedek arşivi geçersiz: ${m}`)
  }
  const archiveBytes = statSync(path).size
  if (archiveBytes > L.maxArchiveBytes) bad('4 GiB sınırını aşıyor')
  const zip = await ZipReader.open(path, { maxEntries: L.maxFiles + 2 })
  const shas: string[] = []
  let bytes = 0
  for (const e of zip.entries.values()) {
    if (e.name === ENTRY_MANIFEST || e.name === ENTRY_DB) continue
    const sha = shaOfEntryName(e.name)
    if (sha === null) return bad('izin verilmeyen girdi adı')
    if (e.method !== 0 || e.csize !== e.usize) bad('dosya girdisi sıkıştırılmış')
    if (e.usize > L.maxFileBytes) bad('64 MiB üstü dosya girdisi')
    bytes += e.usize
    shas.push(sha)
  }
  if (!zip.has(ENTRY_MANIFEST) || !zip.has(ENTRY_DB)) bad('manifest ya da veritabanı yok')
  // Dosyalar sıkıştırılmaz: toplam arşivden büyükse girdiler aynı baytları paylaşıyordur (zip bombası).
  if (bytes > archiveBytes) bad('girdi toplamı arşivden büyük')
  const manifest = parseManifest(await zip.read(ENTRY_MANIFEST, L.maxManifestBytes))
  if (manifest.files.bytes !== bytes) bad('girdi toplamı manifestle uyuşmuyor')
  if (manifest.files.count !== shas.length) bad('dosya sayısı manifestle uyuşmuyor')
  return { zip, manifest, shas }
}

/** Arşivdeki her dosyanın özetini akarak doğrular ve kümeyi adaydaki satırlarla karşılaştırır. */
async function verifyArchiveFiles(a: Archive, listed: ReadonlyMap<string, number | null>): Promise<void> {
  const bad = (m: string): never => {
    throw new RestoreError('archive_invalid', `yedek arşivi geçersiz: ${m}`)
  }
  const have = new Set(a.shas)
  for (const m of a.manifest.files.missing) {
    if (have.has(m.sha256)) bad('bir dosya hem var hem eksik görünüyor')
    have.add(m.sha256)
  }
  if (have.size !== listed.size || [...listed.keys()].some((s) => !have.has(s))) bad('dosya kümesi veritabanındaki kayıtlarla uyuşmuyor')
  for (const sha of a.shas) {
    const e = a.zip.entries.get(fileEntryName(sha))!
    const want = listed.get(sha)
    if (want !== null && want !== e.usize) bad(`dosya boyutu kayıtla uyuşmuyor (${sha})`)
    if ((await a.zip.sha256(fileEntryName(sha))) !== sha) bad(`dosya özeti tutmuyor (${sha})`)
  }
}

interface Candidate {
  path: string
  archive: Archive | null
  listed: Map<string, number | null>
  chain: ChainResult
  check: CandidateCheck
}

async function verifyCandidate(d: RestoreDeps, work: string, sources: AnchorSources, free: (dir: string) => number): Promise<Candidate> {
  const reserve = ARCHIVE_LIMITS.reserveBytes
  const payload = join(work, 'payload')
  const path = join(work, 'candidate.db')
  const live = dbPlusWal(d.dbPath)
  const archiveBytes = statSync(d.file).size
  const needBackups = (expanded: number): void => {
    if (free(d.backupDir) < archiveBytes + expanded + live + reserve) throw new RestoreError('no_space', `yedek klasöründe boş alan yetersiz (en az ${archiveBytes + expanded + live + reserve} bayt gerekir)`)
  }
  needBackups(0)
  if (d.file.endsWith('.age')) {
    if (!d.decryptor || !d.identityFile) throw new RestoreError('file_missing', 'şifreli yedek için --identity (CEO anahtarı) gerekli')
    await d.decryptor.decrypt(d.file, payload, d.identityFile)
  } else copyFileSync(d.file, payload)
  chmodSync(payload, 0o600)

  let archive: Archive | null = null
  const kind = detectPayload(payload)
  if (kind === 'zip') {
    archive = await readArchive(payload)
    const { db } = archive.manifest
    needBackups(db.size)
    const got = await gunzipLimited(await archive.zip.stream(ENTRY_DB), path, db.size, () => new RestoreError('archive_invalid', 'veritabanı bildirilenden büyük'))
    if (got.size !== db.size || got.sha256 !== db.sha256) throw new RestoreError('archive_invalid', 'yedekteki veritabanının özeti ya da boyutu tutmuyor')
  } else if (kind === 'gzip') {
    await gunzipLimited(createReadStream(payload), path, Math.max(free(d.backupDir) - reserve, 0), () => new RestoreError('no_space', 'yedek açılınca boş alanı aşıyor'))
    rmSync(payload)
  } else renameSync(payload, path)
  if (detectPayload(path) !== 'sqlite') throw new RestoreError('archive_invalid', 'yedekteki veri bir SQLite veritabanı değil')

  // Salt okur doğrulama: bütünlük, zincir, çapa.
  const ro = openDatabase(path, { readonly: true })
  let chain: ChainResult
  let check: CandidateCheck
  try {
    if (!integrityOk(ro)) throw new RestoreError('integrity', 'yedek integrity_check geçmedi')
    if (!hasAuditTable(ro)) throw new RestoreError('integrity', 'yedek bir TabTab veritabanı değil')
    chain = verifyChain(ro)
    if (!chain.ok) throw new RestoreError('chain_broken', `yedekteki denetim zinciri bozuk (seq ${chain.brokenAtSeq}, ${chain.reason}); geri yüklenmez`)
    check = checkCandidate(ro, sources)
    if (check.mismatchSeqs.length) throw new RestoreError('anchor_mismatch', `yedek çapalarla çelişiyor (seq ${check.mismatchSeqs.join(',')}): zincir yeniden yazılmış olabilir`)
  } catch (e) {
    if (sqliteCode(e).startsWith('SQLITE_')) throw new RestoreError('integrity', `yedekteki veritabanı okunamıyor (${errText(e)})`)
    throw e
  } finally {
    ro.close()
  }

  const listed = new Map(listFileShas(path).map((l) => [l.sha, l.size]))
  let newBytes = 0
  if (archive) {
    if (archive.shas.length > 0 && !d.filesDir) throw new RestoreError('files_failed', 'dosya klasörü ayarlı değil; arşivdeki dosyalar yazılamaz')
    await verifyArchiveFiles(archive, listed)
    for (const sha of archive.shas) {
      const size = archive.zip.entries.get(fileEntryName(sha))!.usize
      if (sizeOf(storePath(d.filesDir!, sha)) !== size) newBytes += size
    }
  }
  const needData = sizeOf(path) + newBytes + reserve
  if (free(existingDir(dirname(d.dbPath))) < needData) throw new RestoreError('no_space', `veri klasöründe boş alan yetersiz (en az ${needData} bayt gerekir)`)
  return { path, archive, listed, chain, check }
}

// --- 2. Eski veritabanı: özel kilit ------------------------------------------------------------------------------------

interface Locked {
  /** Kilidi tutan bağlantı; veritabanı hiç açılamıyorsa null. */
  conn: Database.Database | null
  old: OldDb
  /** Dosya yoktu, kilit için boş dosya bu süreçte yaratıldı. */
  placeholder: boolean
  /** Kilit yan addan tutuluyor (`lockAside`): bağlantı kapanırken canlı `-wal`'a dokunmaz. */
  aside?: boolean
}

/** Ana dosyaya işlenmemiş kayıt taşıyabilen yan dosyalardan dolu olan var mı. */
const hasLogBytes = (dbPath: string): boolean => sizeOf(`${dbPath}-wal`) > 0 || sizeOf(`${dbPath}-journal`) > 0

/**
 * Ana dosya yok/0 bayt ama `-wal` dolu: SQLite bu adı açarsa WAL'ı siler (son kayıtların tek kopyası). Bu yüzden aynı inode'a verilen geçici
 * sabit bağ kilitlenir: fcntl kilidi inode'a aittir, açık duran (0 bayta düşmüş) sunucuda `db_in_use` verir ve sunucunun açılmasını da
 * engeller; SQLite WAL'ı bağın adıyla aradığı için canlı `-wal`'a dokunmaz. Dosya silinmişse eski sunucunun inode'u görülemez (uyarı yazılır).
 * Sabit bağ desteklenmiyorsa kilitsiz sürer (aynı uyarı).
 */
function lockAside(dbPath: string, placeholder: boolean): Locked {
  const old: OldDb = { state: 'unreadable', logOnly: true }
  const link = join(dirname(dbPath), `.restore-kilit-${randomBytes(8).toString('hex')}`)
  let conn: Database.Database | null = null
  try {
    if (placeholder) closeSync(openSync(dbPath, 'wx', 0o600))
    if (!lstatSync(dbPath).isFile()) return { conn: null, old, placeholder, aside: true }
    linkSync(dbPath, link)
    conn = new Database(link, { timeout: 2000, fileMustExist: true })
    conn.exec('BEGIN EXCLUSIVE') // açık tutulur; hiçbir sayfa yazılmaz
    return { conn, old, placeholder, aside: true }
  } catch (e) {
    conn?.close()
    if (/^SQLITE_(BUSY|LOCKED)/.test(sqliteCode(e)) || (placeholder && sqliteCode(e) === 'EEXIST')) throw new RestoreError('db_in_use', IN_USE)
    return { conn: null, old, placeholder, aside: true }
  } finally {
    rmSync(link, { force: true })
  }
}

const IN_USE = 'veritabanı kullanımda (sunucu açık mı?); önce sunucuyu durdurun'

/**
 * Özel kilit takasa dek tutulur: sunucu açıksa `db_in_use`, sonradan açılmak istenirse sunucu `SQLITE_BUSY` ile başlayamaz (böylece
 * açılış temizliği `.restore-*` adayını silemez). Canlı veritabanı yokken de aynı nedenle boş bir dosya kilitlenir.
 */
function lockLive(dbPath: string): Locked {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 })
  const placeholder = !existsSync(dbPath)
  if (sizeOf(dbPath) === 0 && hasLogBytes(dbPath)) return lockAside(dbPath, placeholder)
  let conn: Database.Database | null = null
  try {
    conn = new Database(dbPath, { timeout: 2000 })
    conn.pragma('locking_mode = EXCLUSIVE')
    conn.exec('BEGIN EXCLUSIVE')
    const empty = (conn.prepare('SELECT COUNT(*) AS c FROM sqlite_master').get() as { c: number }).c === 0
    // Boşta işlem açık tutulur (COMMIT dosyaya sayfa yazardı); doluda `locking_mode` kilidi işlemden sonra da korur.
    if (empty) return { conn, old: { state: 'missing' }, placeholder }
    conn.exec('COMMIT')
    if (!integrityOk(conn)) return { conn, old: { state: 'unreadable' }, placeholder }
    return { conn, old: { state: 'ok', db: conn }, placeholder }
  } catch (e) {
    const code = sqliteCode(e)
    if (/^SQLITE_(BUSY|LOCKED)/.test(code)) {
      conn?.close()
      throw new RestoreError('db_in_use', IN_USE)
    }
    // Açılamıyor ya da bozuk: kilit alınabildiyse bağlantı tutulur.
    return { conn, old: { state: 'unreadable' }, placeholder }
  }
}

// --- 3. pre-restore ----------------------------------------------------------------------------------------------------

/** `pre-restore-<zaman>.<uzantı>`; aynı saniyede ikinci geri yükleme öncekinin üstüne yazmaz. */
function preRestoreName(d: RestoreDeps, ext: string): string {
  const stamp = d.clock.nowDate().toISOString().replace(/[-:.]/g, '').slice(0, 15)
  for (let i = 1; ; i++) {
    const p = join(d.backupDir, `pre-restore-${stamp}${i === 1 ? '' : `-${i}`}.${ext}`)
    if (!existsSync(p)) return p
  }
}

async function encryptInto(d: RestoreDeps, work: string, plain: string, dest: string): Promise<string> {
  const tmp = join(work, 'pre-restore.age')
  await d.encryptor.encrypt(plain, tmp)
  fsyncPath(tmp)
  renameSync(tmp, dest)
  fsyncPath(d.backupDir)
  rmSync(plain, { force: true })
  return dest
}

const COPY_SCRIPT = "const fs=require('node:fs');const [f,t,...n]=process.argv.slice(1);for(const x of n){fs.copyFileSync(f+'/'+x,t+'/'+x);fs.chmodSync(t+'/'+x,0o600)}"
const rawNames = (dbPath: string): string[] => ['', '-wal', '-shm', '-journal'].map((s) => basename(dbPath) + s).filter((n) => existsSync(join(dirname(dbPath), n)))

/**
 * Takas olmadan bırakılan BOZUK veritabanı: SQLite kapanırken WAL'ı bozuk dosyaya işleyip silerdi (ham kanıt kaybolurdu). Kapanmadan
 * önce ham baytlar yana kopyalanır, kapandıktan sonra değişen ya da silinen dosya yerine konur. Kopya alınamazsa (ör. `/data` dolu)
 * `closeMoved` yer gerektirmeden aynı sonucu verir.
 */
function closeKeepingBytes(conn: Database.Database, dbPath: string): void {
  const dir = dirname(dbPath)
  const names = rawNames(dbPath)
  let keep: string | null = null
  assertOutsideTx('restore_copy') // `try` dışında: yedek yol hatayı yutmasın
  try {
    keep = mkdtempSync(join(dir, '.restore-ham-'))
    execFileSync(process.execPath, ['-e', COPY_SCRIPT, dir, keep, ...names], { stdio: 'ignore' })
  } catch {
    if (keep) rmSync(keep, { recursive: true, force: true })
    return closeMoved(conn, dbPath)
  }
  try {
    conn.close()
    for (const n of names.filter((x) => !x.endsWith('-shm'))) {
      if (sizeOf(join(keep, n)) === 0 && sizeOf(join(dir, n)) === 0) continue
      renameSync(join(keep, n), join(dir, n))
    }
    fsyncPath(dir)
  } finally {
    if (conn.open) conn.close()
    rmSync(keep, { recursive: true, force: true })
  }
}

/**
 * Yedek yol: SQLite, dosyası adından ayrılmışsa (inode farklı) kapanışta WAL'ı işlemez ve silmez. Ana dosya kapanış süresince yan ada alınır.
 * Yan ad bilerek `.restore-` ile başlamaz: tam arada ölünürse açılış temizliği veritabanını silemez. Adlandırma da olmazsa bağlantı yine
 * kapanır (WAL işlenebilir): süreç çıkışı da aynı şeyi yapardı.
 */
function closeMoved(conn: Database.Database, dbPath: string): void {
  const aside = `${dbPath}.ham-${randomBytes(8).toString('hex')}`
  let moved = false
  try {
    renameSync(dbPath, aside)
    moved = true
  } finally {
    try {
      conn.close()
    } finally {
      if (moved) renameSync(aside, dbPath)
    }
  }
}

/** Ham `db`/`-wal`/`-shm`/`-journal` kopyası alt süreçte alınır (dosya başındaki kilit notu), zip'lenir ve şifrelenir. */
async function backupRaw(d: RestoreDeps, work: string, placeholder: boolean): Promise<string> {
  const raw = join(work, 'raw')
  mkdirSync(raw, { mode: 0o700 })
  const names = rawNames(d.dbPath).filter((n) => !placeholder || n !== basename(d.dbPath)) // kilit için yaratılan boş dosya kanıt değildir
  assertOutsideTx('restore_copy')
  await promisify(execFile)(process.execPath, ['-e', COPY_SCRIPT, dirname(d.dbPath), raw, ...names])
  const zipPath = join(work, 'raw.zip')
  const zip = new ZipWriter(zipPath)
  try {
    for (const n of names) await zip.addStream(n, createReadStream(join(raw, n)))
    await zip.close()
  } catch (e) {
    zip.abort()
    throw e
  }
  rmSync(raw, { recursive: true, force: true })
  return encryptInto(d, work, zipPath, preRestoreName(d, 'raw.age'))
}

/** Kilitli bağlantıdan `VACUUM INTO`: WAL'daki satırlar dahildir. Bozuksa fırlatır (çağıran ham kopyaya düşer). */
function snapshotLocked(conn: Database.Database, out: string): void {
  // WAL içeri alınır, `-wal` kalkar; özel kilit sürer. Böylece eski WAL yeni veritabanının yanında kalamaz.
  if (conn.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') throw new Error('WAL kapatılamadı')
  conn.prepare('VACUUM INTO ?').run(out)
  chmodSync(out, 0o600)
  const copy = openDatabase(out, { readonly: true })
  try {
    if (!integrityOk(copy)) throw new Error('mevcut veritabanının kopyası integrity_check geçmedi')
  } finally {
    copy.close()
  }
}

async function backupOld(d: RestoreDeps, work: string, l: Locked, warnings: string[]): Promise<string | null> {
  if (l.old.state === 'missing') return null
  try {
    if (l.old.state === 'ok' && l.conn) {
      const plain = join(work, 'pre-restore.db')
      let snap = true
      try {
        snapshotLocked(l.conn, plain)
      } catch (e) {
        if (isFull(e)) throw e // disk doluluğu bozukluk değildir
        snap = false
        rmSync(plain, { force: true })
        l.old = { state: 'unreadable' } // bağlantı WAL kipinde kalmış olabilir: takastan önce kapatılır
      }
      if (snap) return await encryptInto(d, work, plain, preRestoreName(d, 'db.age'))
    }
    const raw = await backupRaw(d, work, l.placeholder)
    warnings.push(`mevcut veritabanı bozuk ya da açılamıyor; ham dosyaları şifrelenip saklandı: ${raw}`)
    return raw
  } catch (e) {
    throw new RestoreError('pre_backup_failed', `mevcut DB yedeklenemedi, geri yükleme iptal: ${errText(e)}`)
  }
}

// --- 4. Dosyalar ---------------------------------------------------------------------------------------------------------

/** Hedef yol yalnız doğrulanmış özetten türetilir. */
const storePath = (dir: string, sha: string): string => {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new RestoreError('archive_invalid', 'geçersiz dosya özeti')
  return join(dir, sha.slice(0, 2), sha)
}

/** Diskteki bayt sağlam mı: düz dosya (`O_NOFOLLOW`), boyut ve özet. `absent` dışındaki her bozukluk `bad`. */
async function diskState(path: string, sha: string, size: number | null): Promise<'good' | 'absent' | 'bad'> {
  let fh
  try {
    fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (e) {
    return sqliteCode(e) === 'ENOENT' ? 'absent' : 'bad'
  }
  try {
    const st = await fh.stat()
    if (!st.isFile() || (size !== null && st.size !== size)) return 'bad'
    const h = createHash('sha256')
    for await (const c of fh.createReadStream({ start: 0, autoClose: false }) as AsyncIterable<Buffer>) h.update(c)
    return h.digest('hex') === sha ? 'good' : 'bad'
  } catch {
    return 'bad'
  } finally {
    await fh.close()
  }
}

async function writeFileEntry(d: RestoreDeps, a: Archive, sha: string, touched: Set<string>): Promise<'written' | 'present'> {
  const dest = storePath(d.filesDir!, sha)
  const name = fileEntryName(sha)
  const state = await diskState(dest, sha, a.zip.entries.get(name)!.usize)
  if (state === 'good') return 'present'
  const dir = dirname(dest)
  mkdirSync(dir, { recursive: true, mode: 0o750 })
  if (!lstatSync(dir).isDirectory()) throw new Error('dosya alt klasörü düz klasör değil')
  const tmp = `${dest}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const h = createHash('sha256')
    const tap = new Transform({
      transform(c: Buffer, _e, cb) {
        h.update(c)
        cb(null, c)
      },
    })
    await pipeline(await a.zip.stream(name), tap, createWriteStream(tmp, { mode: 0o640, flags: 'wx' }))
    if (h.digest('hex') !== sha) throw new Error('dosya özeti yazarken tutmadı')
    fsyncPath(tmp)
    if (state === 'bad') renameSync(dest, `${dest}.bozuk-${d.clock.nowDate().toISOString().replace(/[-:.]/g, '')}-${randomBytes(3).toString('hex')}`)
    renameSync(tmp, dest)
    touched.add(dir)
  } finally {
    rmSync(tmp, { force: true })
  }
  return 'written'
}

async function restoreFiles(d: RestoreDeps, c: Candidate): Promise<RestoreFiles> {
  const out: RestoreFiles = { total: c.listed.size, written: 0, present: 0, missing: 0, missingNames: [] }
  if (!d.filesDir) return { ...out, total: 0 }
  const inArchive = new Set(c.archive?.shas ?? [])
  const touched = new Set<string>()
  const missing: string[] = []
  try {
    for (const [sha, size] of c.listed) {
      if (c.archive && inArchive.has(sha)) out[await writeFileEntry(d, c.archive, sha, touched)]++
      else if (/^[0-9a-f]{64}$/.test(sha) && (await diskState(storePath(d.filesDir, sha), sha, size)) === 'good') out.present++
      else missing.push(sha)
    }
    for (const dir of touched) fsyncPath(dir)
    if (touched.size > 0) fsyncPath(d.filesDir)
  } catch (e) {
    throw new RestoreError(isFull(e) ? 'no_space' : 'files_failed', `dosyalar yazılamadı: ${errText(e)}`)
  }
  out.missing = missing.length
  if (missing.length > 0) {
    const db = openDatabase(c.path, { readonly: true })
    try {
      const adb = new SqliteAsyncDb(db)
      try {
        const hasFiles = (await adb.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'file'")) !== undefined
        for (const s of missing.slice(0, 20)) {
          const row = hasFiles ? ((await adb.get('SELECT name FROM file WHERE sha256 = ? ORDER BY created_at, id LIMIT 1', [s])) as { name: string } | undefined) : undefined
          out.missingNames.push(row?.name ?? s)
        }
      } finally {
        await adb.close()
      }
    } finally {
      db.close()
    }
  }
  return out
}

// --- 5. Yeni veritabanı --------------------------------------------------------------------------------------------------

interface MarkerEntry {
  seq: number
  hash: string
  at: string
  kind: string
  event_id: string
}

interface Prepared {
  chain: ChainResult
  access: AccessSummary
  entry: MarkerEntry | null
  unexplained: AnchorMismatch[]
}

/** Migration, erişim kuralları, `restore` kaydı, bildirim ve çapa satırı aday dosyada yazılır; spool'a dokunulmaz. Dosya WAL'sız kapanır. */
async function prepareCandidate(d: RestoreDeps, c: Candidate, plan: LossPlan, marker: LossPlan['marker'], files: RestoreFiles, sources: AnchorSources, old: OldAccess, verified: boolean): Promise<Prepared> {
  const restoredSeq = c.chain.verifiedSeq
  const lossy = plan.needsAcceptLoss
  const db = openDatabase(c.path)
  let asyncDb: SqliteAsyncDb | undefined
  try {
    migrate(db, { nowIso: () => d.clock.nowIso() })
    const adb = (asyncDb = new SqliteAsyncDb(db, d.logger ? { logger: d.logger } : {}))
    // Spool verilmez: bu aşamada hiçbir çapa dışarı çıkamaz.
    const audit = new AuditService({ db: adb, clock: d.clock, ids: d.ids, ...(d.logger ? { logger: d.logger } : {}) })
    const notes = new NotificationService(adb, d.clock, d.ids)
    const { row, access } = await adb.tx(async () => {
      const access = await applyAccess(adb, old, { verified, clock: d.clock })
      const r = await audit.appendAsync(
        {
          principal: { kind: 'system', job: 'restore' },
          via: 'cli',
          action: 'restore',
          recordType: 'database',
          recordId: 'main',
          summary: `Veritabanı geri yüklendi (seq ${restoredSeq})${lossy ? `; yedek sonrası ${lossText(plan.lost, plan.atLeast)}` : ''}${files.missing > 0 ? `; ${files.missing} dosya eksik` : ''}`,
          payload: { restoredSeq, anchorSeq: plan.logTopSeq, lost: plan.lost, missingFiles: files.missing, access, ...(marker ? markerPayload(marker.base, marker.top, marker.unproven) : {}) },
        },
        { anchor: false },
      )
      // Kayıp bildiriminden önce yazılır: listede en üstte kayıp kalır.
      await notes.notifyAsync(accessNote(access))
      if (lossy) {
        // Yedeğin gönderilmemiş eski çapaları gönderilmiş sayılır. `restore` kaydının çapası `sign` olamaz (adı işaretle çakışır).
        await adb.run('UPDATE audit_anchor SET spooled_at = ? WHERE spooled_at IS NULL', [d.clock.nowIso()])
        await audit.recordAnchorAsync(r, 'daily', d.ids.next('an'))
        await notes.notifyAsync({ event: 'audit_alarm', title: `Geri yükleme: yedek sonrası ${lossText(plan.lost, plan.atLeast, 'denetim kaydı')}${marker ? (marker.unproven ? ' (kanıtsız kabul edildi)' : '') : ' (kabul işareti yazılmadı)'}`, toPath: '/denetim', record: null })
      } else await audit.recordAnchorAsync(r, 'sign')
      if (files.missing > 0) await notes.notifyAsync({ event: 'job_failed', title: `Geri yükleme: ${files.missing} dosyanın içeriği yedekte yok`, toPath: '/ayarlar/sistem', record: null })
      return { row: r, access }
    })
    const chain = verifyChain(db)
    if (!chain.ok) throw new RestoreError('chain_broken', `geri yükleme sonrası zincir bozuk (seq ${chain.brokenAtSeq})`)
    const unexplained = lossy && !marker ? unexplainedAnchors(db, sources) : []
    await adb.close() // `journal_mode`'dan önce: açık okuma WAL'dan çıkışı engeller
    if (db.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') throw new Error('yeni veritabanı WAL kipinden çıkarılamadı')
    return { chain, access, unexplained, entry: marker ? { seq: row.seq, hash: row.hash, at: row.at, kind: markerKind(marker.base, marker.top, marker.unproven), event_id: row.id } : null }
  } finally {
    await asyncDb?.close()
    db.close()
  }
}

function accessNote(a: AccessSummary) {
  const meta = [
    a.passwordState === 'unproven' ? 'yedekteki parola geçerli' : '',
    a.recoveryState === 'invalidated' ? 'kurtarma anahtarı geçersiz' : '',
    a.passkeysUnverified > 0 ? `${a.passkeysUnverified} passkey doğrulanamadı` : '',
    a.webhooksCleared > 0 ? `${a.webhooksCleared} webhook sırrı silindi` : '',
    a.rulesUnverified ? 'onay kuralları doğrulanamadı' : '',
    a.limitsUnverified ? 'sınırlar doğrulanamadı' : '',
  ].filter(Boolean)
  return { event: 'audit_alarm' as const, title: `Geri yükleme: oturumlar kapatıldı, ${a.tokensPaused} token duraklatıldı`, meta: meta.join(' · '), toPath: '/ayarlar/ajanlar', record: null }
}

// --- Akış ----------------------------------------------------------------------------------------------------------------

const NO_FILES: RestoreFiles = { total: 0, written: 0, present: 0, missing: 0, missingNames: [] }

export function restoreBackup(d: RestoreDeps): Promise<RestoreResult> {
  return runInContext({ kind: 'system', name: 'restore' }, () => restore(d))
}

async function restore(d: RestoreDeps): Promise<RestoreResult> {
  // Kesilmiş bir koşunun düz verisi (aday, açılmış yedek) yaşına bakılmadan silinir: bu koşu onaysız bitse ya da hata verse de. Kilidi henüz
  // almamış eşzamanlı geri yüklemenin klasörüne dokunulmaz (`holdWorkDir`).
  cleanupLeftovers(d.backupDir, { now: d.clock.nowDate().getTime(), olderThanMs: 0, prefixes: ['.restore-'] })
  if (!existsSync(d.file)) throw new RestoreError('file_missing', `yedek bulunamadı: ${d.file}`)
  const free = d.freeBytes ?? diskFree
  const step = (s: RestoreStep): void => d.onStep?.(s)
  mkdirSync(d.backupDir, { recursive: true, mode: 0o700 })
  cleanupLeftovers(d.backupDir, { now: d.clock.nowDate().getTime() })
  const work = mkdtempSync(join(d.backupDir, '.restore-'))
  chmodSync(work, 0o700)
  let letGo: () => void
  try {
    letGo = holdWorkDir(work)
  } catch (e) {
    rmSync(work, { recursive: true, force: true })
    throw new RestoreError('prepare_failed', `çalışma klasörü kilitlenemedi: ${errText(e)}`)
  }
  const dataDir = dirname(d.dbPath)
  const incoming = join(dataDir, `.restore-${randomBytes(8).toString('hex')}.db`)
  const warnings: string[] = []
  let lock: Locked | null = null
  let swapped = false
  const release = (): void => {
    const l = lock
    lock = null
    if (!l) return
    // Kilit için yaratılan boş dosya, takas olmadıysa kilit bırakılmadan kaldırılır.
    if (l.placeholder && !swapped) rmSync(d.dbPath, { force: true })
    try {
      if (l.conn && l.old.state === 'unreadable' && !swapped && !l.placeholder && !l.aside) closeKeepingBytes(l.conn, d.dbPath)
      else l.conn?.close()
    } catch (e) {
      d.logger?.warn({ err: errText(e) }, 'eski veritabanı bağlantısı kapatılamadı')
    }
    if (l.placeholder && !l.aside && !swapped) rmSync(`${d.dbPath}-journal`, { force: true })
  }
  try {
    // 1) Yalnız okur: canlı veritabanı, dosya klasörü ve spool'a dokunulmaz.
    const sources: AnchorSources = { anchorsDir: d.anchorsDir, spoolDir: d.spoolDir, nowMs: d.clock.nowDate().getTime() }
    let cand: Candidate
    try {
      cand = await verifyCandidate(d, work, sources, free)
    } catch (e) {
      if (e instanceof ZipError || e instanceof BackupFormatError) throw new RestoreError('archive_invalid', `yedek arşivi geçersiz: ${e.message}`)
      throw e
    }
    step('verified')

    // 2) Kilit takasa dek sürer. Takas öncesi kesilmiş eski aday ancak kilit bizdeyken silinir (eşzamanlı geri yüklemeninki silinmez).
    lock = lockLive(d.dbPath)
    cleanupLeftovers(dataDir, { now: sources.nowMs, olderThanMs: 0, prefixes: ['.restore-'] })
    const ro = openDatabase(cand.path, { readonly: true })
    let plan: LossPlan
    const acceptUnexplained = d.acceptLoss === true && d.acceptUnexplained === true
    try {
      try {
        plan = planLoss(ro, lock.old, cand.check, sources, acceptUnexplained)
      } catch (e) {
        if (lock.old.state !== 'ok') throw e
        // Bütünlük geçti ama denetim tablosu okunamadı: bozuk sayılır.
        lock = { ...lock, old: { state: 'unreadable' } }
        plan = planLoss(ro, lock.old, cand.check, sources, acceptUnexplained)
      }
    } finally {
      ro.close()
    }
    step('locked')
    const base = { restoredSeq: cand.chain.verifiedSeq, anchorSeq: plan.logTopSeq, lost: plan.lost, lostAtLeast: plan.atLeast, needsAcceptUnexplained: plan.needsAcceptUnexplained, unproven: plan.needsAcceptLoss && plan.oldUnproven, notes: plan.notes }
    if ((plan.needsAcceptLoss && d.acceptLoss !== true) || (plan.needsAcceptUnexplained && !acceptUnexplained)) {
      return { ...base, status: 'needs_confirmation', preRestoreBackup: null, chain: cand.chain, marker: null, unexplained: [], files: NO_FILES, access: null, warnings }
    }
    warnings.push(...plan.cautions)

    // Erişim satırları (spec 0024) `backupOld`'dan önce, kilitli bağlantıdan okunur.
    const oldAccess = readOldAccess(lock.conn)

    // 3) Mevcut veritabanının şifreli yedeği. Başarısızsa durur.
    const preRestoreBackup = await backupOld(d, work, lock, warnings)
    step('pre_restore')

    // 4) Yalnız ekleme: eski veritabanının gösterdiği sağlam bayt değişmez.
    const files = await restoreFiles(d, cand)
    step('files')

    // 5) Yeni veritabanı aday dosyada tamamlanır, sonra canlının yanına kopyalanır (`/backups` ayrı hacim olabilir).
    let marker = plan.marker
    if (marker && !d.spoolDir) {
      marker = null
      warnings.push('çapa spool klasörü ayarlı değil: kabul edilmiş kayıp işareti yazılamadı, zincir alarmı sürer')
    }
    let prepared: Prepared
    try {
      // `backupOld` eskiyi `unreadable`'a düşürdüyse kapatan bilgi kalır, "doğrulanmış" düşer.
      prepared = await prepareCandidate(d, cand, plan, marker, files, sources, oldAccess, plan.verified && lock.old.state === 'ok')
      if (existsSync(`${cand.path}-wal`)) throw new Error('yeni veritabanının WAL dosyası kaldı')
      copyFileSync(cand.path, incoming, constants.COPYFILE_EXCL)
      chmodSync(incoming, 0o600)
      fsyncPath(incoming)
    } catch (e) {
      if (e instanceof RestoreError) throw e
      throw new RestoreError(isFull(e) ? 'no_space' : 'prepare_failed', `yeni veritabanı hazırlanamadı: ${errText(e)}`)
    }
    step('prepared')

    // 6) İşaret takastan ÖNCE yazılır: takas olur da işaret olmazsa zincir alarmı açıklanamazdı. Kesilirse işaret etkisizdir.
    if (prepared.entry) {
      try {
        writeMarker(d.spoolDir!, prepared.entry, d.anchorsDir ? { anchorsDir: d.anchorsDir } : {})
      } catch (e) {
        throw new RestoreError('marker_failed', `kabul edilmiş kayıp işareti yazılamadı: ${errText(e)}`)
      }
      step('marker')
    }

    // 7) Takas. Eski WAL/günlük yeni veritabanına uygulanmasın diye önce kaldırılır (sağlam eskide WAL 3. adımda içeri alındı).
    try {
      if (lock.old.state === 'unreadable' && !lock.aside) {
        // Bozuk veritabanının bağlantısı WAL kipinde kalmış olabilir: takastan sonra kapanırsa yeni `-wal`'ı silebilirdi.
        lock.conn?.close()
        lock = { ...lock, conn: null }
      }
      for (const s of ['-wal', '-shm', '-journal']) rmSync(d.dbPath + s, { force: true })
      renameSync(incoming, d.dbPath)
    } catch (e) {
      throw new RestoreError('swap_failed', `veritabanı değiştirilemedi: ${errText(e)}`)
    }
    swapped = true

    // Buradan sonrası hata FIRLATMAZ: veritabanı değişti, çıkış 1 yalan olurdu.
    let durable = false
    try {
      fsyncPath(dataDir)
      durable = true
    } catch (e) {
      warnings.push(`veri klasörü fsync edilemedi (${errText(e)}); çapaları sunucu açılışta yollar`)
    }
    release()
    step('swapped')

    // 8) Çapalar ANCAK klasör fsync'inden sonra gider.
    if (durable && d.spool) {
      try {
        const db = openDatabase(d.dbPath)
        let asyncDb: SqliteAsyncDb | undefined
        try {
          asyncDb = new SqliteAsyncDb(db, d.logger ? { logger: d.logger } : {})
          const audit = new AuditService({ db: asyncDb, clock: d.clock, ids: d.ids, spool: d.spool, ...(d.logger ? { logger: d.logger } : {}) })
          await audit.flushAnchorsAsync()
          const left = ((await asyncDb.get("SELECT COUNT(*) AS c FROM audit_anchor WHERE spooled_at IS NULL AND kind IN ('daily','sign')")) as { c: number }).c
          if (left > 0) warnings.push(`${left} çapa gönderilemedi; sunucu açılışta yeniden dener`)
        } finally {
          await asyncDb?.close()
          db.close()
        }
      } catch (e) {
        warnings.push(`çapalar gönderilemedi (${errText(e)}); sunucu açılışta yeniden dener`)
      }
    }
    return { ...base, status: 'restored', preRestoreBackup, chain: prepared.chain, marker, unexplained: prepared.unexplained, files, access: prepared.access, warnings }
  } finally {
    release()
    rmSync(incoming, { force: true })
    letGo()
    rmSync(work, { recursive: true, force: true })
  }
}
