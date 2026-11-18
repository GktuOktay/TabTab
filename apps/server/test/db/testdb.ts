import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type Db } from '../../src/db/connection.js'
import { migrate } from '../../src/db/migrate.js'

/** Geçici dosyalı DB (WAL için gerçek dosya). `cleanup()` kapatır ve siler. */
export function tempDb(opts: { migrated?: boolean } = {}): { db: Db; dir: string; path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-db-'))
  const path = join(dir, 'tabtab.db')
  const db = openDatabase(path)
  if (opts.migrated !== false) migrate(db)
  return {
    db,
    dir,
    path,
    cleanup: () => {
      if (db.open) db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
