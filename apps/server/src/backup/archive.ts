import { createHash } from 'node:crypto'
import { closeSync, constants, createReadStream, createWriteStream, fsyncSync, lstatSync, openSync, readdirSync, rmSync, statSync, statfsSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { createGzip } from 'node:zlib'
import Database from 'better-sqlite3'
import { openDatabase } from '../db/connection.js'
import { MAX_CENTRAL_DIR_BYTES, MAX_ZIP_ENTRIES, ZipError, ZipWriter } from '../transfer/zip.js'

// Tam yedek arşivi (spec 0021): `daily-YYYYMMDD.full.age` = age( zip( manifest.json, database.db.gz, files/<sha256>… ) ).
// `age -d` + `unzip` ile TabTab'sız da açılır. Bu modül yazma tarafını ve geri yüklemenin (restore.ts) paylaştığı sabitleri,
// ad ayrıştırıcıyı ve katı manifest ayrıştırıcıyı taşır. Dosya ya da proje adı hiçbir yere yazılmaz.

const MiB = 1024 * 1024
export const ARCHIVE_LIMITS = {
  maxFiles: 65_000,
  /** Arşiv < 4 GiB (zip64 yok). */
  maxArchiveBytes: 4 * 1024 * MiB - 1,
  maxFileBytes: 64 * MiB,
  maxManifestBytes: 16 * MiB,
  maxCentralDirBytes: MAX_CENTRAL_DIR_BYTES,
  /** Boş alan >= 3 × (veritabanı + dosyalar) + 256 MiB. */
  spaceFactor: 3,
  reserveBytes: 256 * MiB,
  /** `.tmp-*` / `.restore-*` kalıntısı bu yaştan sonra silinir. */
  leftoverMs: 6 * 3600 * 1000,
} as const

export const MANIFEST_FORMAT = 'tabtab-backup'
export const MANIFEST_VERSION = 1
export const ENTRY_MANIFEST = 'manifest.json'
export const ENTRY_DB = 'database.db.gz'
export const FILE_ENTRY_PREFIX = 'files/'
export const LEFTOVER_PREFIXES = ['.tmp-', '.restore-'] as const

export type BackupKind = 'full' | 'partial' | 'db'
export type BackupTier = 'daily' | 'weekly' | 'monthly'
export type MissingReason = 'missing' | 'corrupt' | 'unreadable'
/** Arşiv kurulamadığında `.db.age`'ye düşme nedeni. */
export type ArchiveFailure = 'no_space' | 'too_large' | 'files_failed'

export interface MissingFile {
  sha256: string
  reason: MissingReason
}

export interface BackupManifest {
  format: typeof MANIFEST_FORMAT
  formatVersion: typeof MANIFEST_VERSION
  createdAt: string
  appVersion: string
  db: { size: number; sha256: string }
  files: { count: number; bytes: number; missing: MissingFile[] }
}

export class BackupFormatError extends Error {
  constructor(
    readonly code: 'manifest_invalid',
    message: string,
  ) {
    super(message)
    this.name = 'BackupFormatError'
  }
}

export class ArchiveError extends Error {
  constructor(
    readonly code: ArchiveFailure,
    message: string,
  ) {
    super(message)
    this.name = 'ArchiveError'
  }
}

const SHA = /^[0-9a-f]{64}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

export const fileEntryName = (sha: string): string => `${FILE_ENTRY_PREFIX}${sha}`
/** `files/<sha256>` ise özet, değilse null. */
export const shaOfEntryName = (name: string): string | null => (name.startsWith(FILE_ENTRY_PREFIX) && SHA.test(name.slice(FILE_ENTRY_PREFIX.length)) ? name.slice(FILE_ENTRY_PREFIX.length) : null)

const bad = (msg: string): never => {
  throw new BackupFormatError('manifest_invalid', `manifest geçersiz: ${msg}`)
}
const exactKeys = (o: object, keys: string[], where: string): void => {
  const k = Object.keys(o).sort()
  if (k.length !== keys.length || k.some((x, i) => x !== [...keys].sort()[i])) bad(`${where} alanları beklenenden farklı`)
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

/** Katı şema: bilinmeyen/eksik alan, yanlış tür, 16 MiB üstü ve tekrarlı eksik özet reddedilir. */
export function parseManifest(buf: Buffer): BackupManifest {
  if (buf.length > ARCHIVE_LIMITS.maxManifestBytes) return bad('çok büyük')
  let j: unknown
  try {
    j = JSON.parse(buf.toString('utf8'))
  } catch {
    return bad('JSON değil')
  }
  if (!isObj(j)) return bad('nesne değil')
  exactKeys(j, ['format', 'formatVersion', 'createdAt', 'appVersion', 'db', 'files'], 'üst düzey')
  if (j.format !== MANIFEST_FORMAT) return bad('format')
  if (j.formatVersion !== MANIFEST_VERSION) return bad('formatVersion')
  if (typeof j.createdAt !== 'string' || !ISO.test(j.createdAt)) return bad('createdAt')
  if (typeof j.appVersion !== 'string' || j.appVersion.length === 0 || j.appVersion.length > 64) return bad('appVersion')
  const db = j.db
  if (!isObj(db)) return bad('db')
  exactKeys(db, ['size', 'sha256'], 'db')
  if (!isCount(db.size) || typeof db.sha256 !== 'string' || !SHA.test(db.sha256)) return bad('db değerleri')
  const files = j.files
  if (!isObj(files)) return bad('files')
  exactKeys(files, ['count', 'bytes', 'missing'], 'files')
  if (!isCount(files.count) || !isCount(files.bytes) || files.count > ARCHIVE_LIMITS.maxFiles || !Array.isArray(files.missing)) return bad('files değerleri')
  const seen = new Set<string>()
  const missing: MissingFile[] = []
  for (const m of files.missing as unknown[]) {
    if (!isObj(m)) return bad('missing öğesi')
    exactKeys(m, ['sha256', 'reason'], 'missing öğesi')
    if (typeof m.sha256 !== 'string' || !SHA.test(m.sha256) || (m.reason !== 'missing' && m.reason !== 'corrupt' && m.reason !== 'unreadable') || seen.has(m.sha256)) return bad('missing öğesi değerleri')
    seen.add(m.sha256)
    missing.push({ sha256: m.sha256, reason: m.reason })
  }
  if (missing.length > ARCHIVE_LIMITS.maxFiles) return bad('çok fazla eksik')
  return { format: MANIFEST_FORMAT, formatVersion: MANIFEST_VERSION, createdAt: j.createdAt, appVersion: j.appVersion, db: { size: db.size, sha256: db.sha256 }, files: { count: files.count, bytes: files.bytes, missing } }
}

// --- Dosya adları ---------------------------------------------------------------------------------------------------

export const backupFileName = (tier: BackupTier, day: string, kind: BackupKind): string => (kind === 'db' ? `${tier}-${day}.db.age` : `${tier}-${day}.${kind}.age`)

const NAME = /^(daily|weekly|monthly)-(\d{8})\.(full|partial|db)\.age$/

/** `daily|weekly|monthly-YYYYMMDD.{full|partial|db}.age` ayrıştırır; `pre-*` ve başka adlar null. */
export function parseBackupName(name: string): { tier: BackupTier; day: string; kind: BackupKind } | null {
  const m = NAME.exec(name)
  if (!m) return null
  return { tier: m[1] as BackupTier, day: m[2]!, kind: m[3] as BackupKind }
}

// --- Disk yardımcıları ----------------------------------------------------------------------------------------------

export function fsyncPath(path: string): void {
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Klasörün boş (kullanılabilir) baytı. */
export function freeBytes(dir: string): number {
  const s = statfsSync(dir)
  return Number(s.bavail) * Number(s.bsize)
}

export const requiredFreeBytes = (dbBytes: number, filesBytes: number): number => ARCHIVE_LIMITS.spaceFactor * (dbBytes + filesBytes) + ARCHIVE_LIMITS.reserveBytes

const OWNER_FILE = 'sahip.lock'
/**
 * Çalışma klasörünün sahibi yaşadığı sürece tuttuğu kilit: süreç ölünce (SIGKILL dahil) çekirdek bırakır; PID'den farklı olarak aynı hacmi
 * kullanan başka konteynerden de görülür. Dönen işlev kilidi bırakır.
 */
export function holdWorkDir(dir: string): () => void {
  const c = new Database(join(dir, OWNER_FILE), { timeout: 0 })
  try {
    c.exec('BEGIN EXCLUSIVE')
  } catch (e) {
    c.close()
    throw e
  }
  return () => void c.close()
}
/** Klasörü yaşayan bir süreç mi tutuyor; kilit dosyası yoksa ya da bozuksa hayır. */
function workDirHeld(dir: string): boolean {
  const p = join(dir, OWNER_FILE)
  let c: Database.Database | null = null
  try {
    if (!lstatSync(p).isFile()) return false
    c = new Database(p, { timeout: 0, fileMustExist: true })
    c.exec('BEGIN EXCLUSIVE')
    return false
  } catch (e) {
    return /^SQLITE_(BUSY|LOCKED)/.test(String((e as { code?: unknown }).code ?? ''))
  } finally {
    c?.close()
  }
}

/**
 * Klasördeki ara kalıntıları siler (varsayılan: `.tmp-*`, `.restore-*`; 6 saatten eski). `olderThanMs: 0` yaşa bakmadan siler:
 * kesilmiş geri yüklemenin düz verisi için (restore.ts ve sunucu açılışı çağırır). Sahibi yaşayan klasör (`holdWorkDir`) hiç silinmez. Silinen adları döner; hata yutulur (en iyi çaba).
 */
export function cleanupLeftovers(dir: string, o: { now: number; olderThanMs?: number; prefixes?: readonly string[] }): string[] {
  const olderThanMs = o.olderThanMs ?? ARCHIVE_LIMITS.leftoverMs
  const prefixes = o.prefixes ?? LEFTOVER_PREFIXES
  const removed: string[] = []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return removed
  }
  for (const n of names) {
    if (!prefixes.some((p) => n.startsWith(p))) continue
    const p = join(dir, n)
    try {
      if (olderThanMs > 0 && o.now - statSync(p).mtimeMs < olderThanMs) continue
      if (workDirHeld(p)) continue
      rmSync(p, { recursive: true, force: true })
      removed.push(n)
    } catch {
      /* en iyi çaba */
    }
  }
  return removed
}

/** Düz veritabanını gzip'ler; açılmış boyut ve sha256 döner (manifest için). */
export async function gzipWithDigest(plainPath: string, gzPath: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash('sha256')
  let size = 0
  const tap = new Transform({
    transform(chunk: Buffer, _e, cb) {
      hash.update(chunk)
      size += chunk.length
      cb(null, chunk)
    },
  })
  await pipeline(createReadStream(plainPath), tap, createGzip({ level: 9 }), createWriteStream(gzPath, { mode: 0o600 }))
  return { size, sha256: hash.digest('hex') }
}

// --- Dosya listesi ve doğrulama -------------------------------------------------------------------------------------

interface Listed {
  sha: string
  size: number | null
}

/** Görüntüdeki `file.sha256` ∪ `project.logo_sha`; `file` tablosu olmayan eski şemada boş. */
export function listFileShas(snapshotPath: string): Listed[] {
  const db = openDatabase(snapshotPath, { readonly: true })
  try {
    const has = (t: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) !== undefined
    if (!has('file')) return []
    const out = new Map<string, number | null>()
    for (const r of db.prepare('SELECT sha256 AS sha, size FROM file ORDER BY created_at, id').all() as Array<{ sha: string; size: number }>) if (!out.has(r.sha)) out.set(r.sha, r.size)
    const cols = db.prepare("SELECT 1 FROM pragma_table_info('project') WHERE name = 'logo_sha'").get() !== undefined
    if (cols) for (const r of db.prepare('SELECT DISTINCT logo_sha AS sha FROM project WHERE logo_sha IS NOT NULL').all() as Array<{ sha: string }>) if (!out.has(r.sha)) out.set(r.sha, null)
    return [...out].map(([sha, size]) => ({ sha, size }))
  } finally {
    db.close()
  }
}

const filePath = (dir: string, sha: string): string => join(dir, sha.slice(0, 2), sha)

class Rejected extends Error {
  constructor(readonly reason: MissingReason) {
    super(reason)
  }
}

/** Baytı `O_NOFOLLOW` ile (FIFO'da beklemeden, `O_NONBLOCK`) açar; düz dosya, boyut ve sınır denetimi. */
async function openChecked(dir: string, l: Listed) {
  if (!SHA.test(l.sha)) throw new Rejected('corrupt')
  let fh
  try {
    fh = await open(filePath(dir, l.sha), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (e) {
    throw new Rejected((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable')
  }
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.size > ARCHIVE_LIMITS.maxFileBytes) throw new Rejected('unreadable')
    if (l.size !== null && st.size !== l.size) throw new Rejected('corrupt')
    return { fh, size: st.size }
  } catch (e) {
    await fh.close()
    throw e
  }
}

async function verifyOne(dir: string, l: Listed): Promise<{ size: number } | MissingFile> {
  try {
    const { fh, size } = await openChecked(dir, l)
    try {
      const h = createHash('sha256')
      let seen = 0
      for await (const c of fh.createReadStream({ start: 0, autoClose: false, highWaterMark: 64 * 1024 }) as AsyncIterable<Buffer>) {
        seen += c.length
        h.update(c)
      }
      if (seen !== size || h.digest('hex') !== l.sha) return { sha256: l.sha, reason: 'corrupt' }
      return { size }
    } finally {
      await fh.close()
    }
  } catch (e) {
    if (e instanceof Rejected) return { sha256: l.sha, reason: e.reason }
    return { sha256: l.sha, reason: 'unreadable' }
  }
}

export interface BuildArchiveOptions {
  /** `VACUUM INTO` görüntüsü (düz); liste buradan okunur. */
  snapshotPath: string
  dbGzPath: string
  db: { size: number; sha256: string }
  zipPath: string
  /** Dosya deposu kökü (`<sha[0:2]>/<sha>`). */
  filesDir: string
  appVersion: string
  createdAt: string
  /** Arşivin yazılacağı yerin boş baytı. */
  freeBytes: () => number
}

export interface BuildArchiveResult {
  kind: 'full' | 'partial'
  manifest: BackupManifest
}

/**
 * Sıra (CB-1): liste → bayt doğrulama → boş alan → zip. Bellekte aynı anda en çok bir dosya parçası (64 KiB) bulunur.
 * Arşiv kurulamazsa `ArchiveError` (`no_space` | `too_large` | `files_failed`) atar; çağıran aynı görüntüden `.db.age` yapar.
 */
export async function buildArchive(o: BuildArchiveOptions): Promise<BuildArchiveResult> {
  const listed = listFileShas(o.snapshotPath)
  if (listed.length > ARCHIVE_LIMITS.maxFiles) throw new ArchiveError('too_large', `${listed.length} dosya var; arşiv en çok ${ARCHIVE_LIMITS.maxFiles} dosya alır`)
  const missing = new Map<string, MissingReason>()
  const good = new Map<string, number>()
  for (const l of listed) {
    const v = await verifyOne(o.filesDir, l)
    if ('reason' in v) missing.set(v.sha256, v.reason)
    else good.set(l.sha, v.size)
  }
  const dbGzBytes = statSync(o.dbGzPath).size
  for (let attempt = 0; attempt < 5; attempt++) {
    const filesBytes = [...good.values()].reduce((a, b) => a + b, 0)
    if (dbGzBytes + filesBytes + 512 * (good.size + 2) >= ARCHIVE_LIMITS.maxArchiveBytes) throw new ArchiveError('too_large', 'arşiv 4 GiB sınırını aşar')
    const need = requiredFreeBytes(o.db.size, filesBytes)
    if (o.freeBytes() < need) throw new ArchiveError('no_space', `boş alan yetersiz (en az ${need} bayt gerekir)`)
    const manifest: BackupManifest = {
      format: MANIFEST_FORMAT,
      formatVersion: MANIFEST_VERSION,
      createdAt: o.createdAt,
      appVersion: o.appVersion,
      db: o.db,
      files: { count: good.size, bytes: filesBytes, missing: [...missing].map(([sha256, reason]) => ({ sha256, reason })) },
    }
    const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8')
    if (manifestBuf.length > ARCHIVE_LIMITS.maxManifestBytes) throw new ArchiveError('too_large', 'manifest 16 MiB sınırını aşar')
    if (good.size + 2 > MAX_ZIP_ENTRIES) throw new ArchiveError('too_large', 'arşiv girdi sınırını aşar')
    const zip = new ZipWriter(o.zipPath)
    let changed: string | null = null
    try {
      await zip.addBuffer(ENTRY_MANIFEST, manifestBuf)
      await zip.addStream(ENTRY_DB, createReadStream(o.dbGzPath))
      for (const [sha, size] of good) {
        let r: { sha256: string; size: number }
        try {
          const { fh } = await openChecked(o.filesDir, { sha, size })
          r = await zip.addStream(fileEntryName(sha), fh.createReadStream({ start: 0, autoClose: true, highWaterMark: 64 * 1024 }))
        } catch (e) {
          if (e instanceof Rejected) {
            // Yazım sırasında bozuldu: girdi zip'e yarım girmiş olabilir; listeyi güncelleyip baştan kur.
            changed = sha
            missing.set(sha, e.reason)
            good.delete(sha)
            break
          }
          throw e
        }
        if (r.sha256 !== sha || r.size !== size) {
          changed = sha
          missing.set(sha, 'corrupt')
          good.delete(sha)
          break
        }
      }
      if (changed === null) {
        await zip.close()
        return { kind: missing.size === 0 ? 'full' : 'partial', manifest }
      }
    } catch (e) {
      zip.abort()
      if (e instanceof ZipError && e.code === 'zip_too_large') throw new ArchiveError('too_large', e.message)
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOSPC' || code === 'EDQUOT') throw new ArchiveError('no_space', 'arşiv yazılırken disk doldu')
      throw new ArchiveError('files_failed', `arşiv kurulamadı: ${(e as Error).message}`)
    }
    zip.abort()
  }
  throw new ArchiveError('files_failed', 'dosyalar yedek sırasında sürekli değişti')
}

// --- Bildirim metni -------------------------------------------------------------------------------------------------

const REASON_TEXT: Record<ArchiveFailure, string> = {
  no_space: 'yetersiz boş alan',
  too_large: 'arşiv sınırı aşıldı',
  files_failed: 'dosyalar yedeklenemedi',
}

export interface IncompleteInfo {
  kind: BackupKind
  missing: readonly MissingFile[]
  reason: ArchiveFailure | null
}

/** Bildirim başlığı ve CLI/ayrıntı satırları (en çok 20 özet); `kind: full` ise null. */
export function describeIncomplete(r: IncompleteInfo): { title: string; lines: string[] } {
  const lines = r.missing.slice(0, 20).map((m) => `${m.sha256} ${m.reason}`)
  if (r.kind === 'db') return { title: `Yedekte dosyalar yok: ${REASON_TEXT[r.reason ?? 'files_failed']}`, lines }
  return { title: `Yedek eksik: ${r.missing.length} dosya yedeğe giremedi`, lines }
}
