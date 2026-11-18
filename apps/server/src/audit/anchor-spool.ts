import { closeSync, fsyncSync, openSync, writeSync, constants } from 'node:fs'
import { join } from 'node:path'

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

export class FileAnchorSpool implements AnchorSpool {
  constructor(private readonly dir: string) {}

  write(entry: AnchorEntry): void {
    // Ad `<seq>-<event_id>.json`: event_id ULID'dir, çakışmaz; çakışırsa O_EXCL hata verir (üzerine yazılmaz).
    const file = join(this.dir, `${entry.seq}-${entry.event_id}.json`)
    const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644)
    try {
      writeSync(fd, JSON.stringify({ seq: entry.seq, hash: entry.hash, at: entry.at, kind: entry.kind, event_id: entry.event_id }))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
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
