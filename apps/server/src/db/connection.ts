import Database from 'better-sqlite3'

export type Db = Database.Database

export interface OpenOptions {
  /** Salt okunur bağlantı (readyz, işler). */
  readonly?: boolean
  busyTimeoutMs?: number
}

/**
 * SQLite bağlantısı (spec-0001 §6 PRAGMA, KC-9): WAL, `synchronous=FULL` (A-9), `foreign_keys=ON`,
 * `busy_timeout`, `wal_autocheckpoint=1000`, `journal_size_limit=64MB`.
 * Yazıcı tek bağlantıdır; worker ve readyz kendi bağlantılarını açar.
 */
export function openDatabase(path: string, opts: OpenOptions = {}): Db {
  const readonly = opts.readonly === true
  const db = new Database(path, { readonly, fileMustExist: readonly })
  db.pragma(`busy_timeout = ${opts.busyTimeoutMs ?? 5000}`)
  if (!readonly) {
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = FULL')
    db.pragma('wal_autocheckpoint = 1000')
    db.pragma('journal_size_limit = 67108864')
  }
  // Salt okunur bağlantıda `readonly:true` yazmayı zaten engeller (`query_only` ayrıca konmaz: `VACUUM INTO` yedeği için gerekli).
  db.pragma('foreign_keys = ON')
  return db
}

export function pragmaValue(db: Db, name: string): unknown {
  return db.pragma(name, { simple: true })
}
