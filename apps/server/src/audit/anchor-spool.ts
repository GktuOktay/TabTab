import { closeSync, fsyncSync, lstatSync, openSync, writeSync, constants } from 'node:fs'
import { join } from 'node:path'
import { parseMarkerKind, readAnchorLog } from './verify.js'

// Çapa spool'u (spec-0001 §20.8-1). Konteyner `/anchor-spool` içine yalnız YENİ dosya ekler (`O_EXCL`); okuyamaz,
// listeleyemez, değiştiremez (host'ta root:staff 0733 sticky). Root taşıyıcı dosyaları `anchors/` günlüğüne ekler.

export type AnchorKind = 'daily' | 'sign'

export interface AnchorEntry {
  seq: number
  hash: string
  at: string
  kind: AnchorKind
  event_id: string
}

export interface AnchorSpool {
  write(entry: AnchorEntry): void
}

/** `write` izin listesi (spec 0021): yalnız `daily`/`sign`, ULID kimlik (toplayıcının ad deseni), biçimli alanlar. İşaret türü BURADAN çıkmaz. */
export const SPOOL_WRITE_KINDS: ReadonlySet<string> = new Set(['daily', 'sign'])
const ULID_ID = /^[0-9A-Z]{26}$/
const SPOOL_AT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/

export class SpoolEntryError extends Error {
  readonly code = 'ANCHOR_ENTRY_INVALID'
}

function assertEntryShape(e: { seq: number; hash: string; at: string; kind: string; event_id: string }): void {
  if (!Number.isInteger(e.seq) || e.seq < 0 || e.seq > 999_999_999_999 || !/^[0-9a-f]{64}$/.test(e.hash) || !SPOOL_AT.test(e.at) || !ULID_ID.test(e.event_id)) {
    throw new SpoolEntryError('spool girdisi izin listesi dışı (kimlik/alan)')
  }
}

function writeNew(dir: string, entry: { seq: number; hash: string; at: string; kind: string; event_id: string }): string {
  // Ad `<seq>-<event_id>.json`: event_id ULID'dir, çakışmaz; çakışırsa O_EXCL hata verir (üzerine yazılmaz).
  const file = join(dir, `${entry.seq}-${entry.event_id}.json`)
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644)
  try {
    writeSync(fd, JSON.stringify({ seq: entry.seq, hash: entry.hash, at: entry.at, kind: entry.kind, event_id: entry.event_id }))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  return file
}

/**
 * Kabul edilmiş kayıp işareti (yalnız CLI, `restore` kaydından türetilmiş): doğrudan son adıyla `O_EXCL` + `fsync` (rename yok).
 * Yazımdan sonra dosya yoksa (toplayıcı almış/reddetmiş olabilir) satır `anchorsDir` günlüğünde aranır; yoksa `marker_lost` fırlatır
 * (çağıran çıkış 1, takas yok). Dönüş: işaretin görüldüğü yer.
 */
export function writeMarker(spoolDir: string, entry: { seq: number; hash: string; at: string; kind: string; event_id: string }, opts: { anchorsDir?: string } = {}): 'spool' | 'log' {
  assertEntryShape(entry)
  if (parseMarkerKind(entry.kind) === null) throw new SpoolEntryError('işaret türü biçimi bozuk')
  const file = writeNew(spoolDir, entry)
  try {
    if (lstatSync(file).isFile()) return 'spool'
  } catch {
    /* toplanmış olabilir: günlüğe bak */
  }
  if (opts.anchorsDir && readAnchorLog(opts.anchorsDir).lines.some((l) => l.seq === entry.seq && l.hash === entry.hash && l.eventId === entry.event_id && l.kind === entry.kind)) return 'log'
  throw Object.assign(new Error('marker_lost: işaret ne spool\'da ne günlükte'), { code: 'marker_lost' })
}

export class FileAnchorSpool implements AnchorSpool {
  constructor(private readonly dir: string) {}

  write(entry: AnchorEntry): void {
    if (!SPOOL_WRITE_KINDS.has(entry.kind)) throw new SpoolEntryError('spool türü izin listesi dışı')
    assertEntryShape(entry)
    writeNew(this.dir, entry)
  }
}

/** Test ve spool'suz geliştirme ortamı için bellek içi hedef. */
export class MemoryAnchorSpool implements AnchorSpool {
  readonly entries: AnchorEntry[] = []
  failNext = false
  write(entry: AnchorEntry): void {
    if (this.failNext) {
      this.failNext = false
      throw new Error('spool unavailable')
    }
    this.entries.push(entry)
  }
}
