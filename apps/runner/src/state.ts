import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

// Kalıcı imleç: yalnız İŞLENMİŞ olayların sınırı. Çökme sonrası bekleyen olaylar yeniden alınır (olay kimlikleri tekilleştirir).

export interface StateStore {
  load(): string | undefined
  save(ackedCursor: string): void
}

export class FileState implements StateStore {
  constructor(private readonly path: string) {}

  load(): string | undefined {
    try {
      const v = (JSON.parse(readFileSync(this.path, 'utf8')) as { ackedCursor?: unknown }).ackedCursor
      return typeof v === 'string' ? v : undefined
    } catch {
      return undefined
    }
  }

  save(ackedCursor: string): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, JSON.stringify({ ackedCursor }), { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, this.path)
  }
}

export class MemoryState implements StateStore {
  constructor(public value?: string) {}
  load(): string | undefined {
    return this.value
  }
  save(c: string): void {
    this.value = c
  }
}
