import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Db } from './connection.js'
import { lintMigrations } from './migration-lint.js'

// Migration sarmalayıcısı (spec-0001 §14.1, KC-4, A-4). drizzle-kit geliştirmede SQL üretir (aynı klasör ve
// `meta/_journal.json` biçimi); üretimde bu sarmalayıcı uygular, çünkü drizzle migrator'ı kendi işleminde çalışır ve
// `foreign_keys=OFF` ile tetikleyici yeniden uygulamasını işlem dışına/içine doğru sıralayamaz.

/** Derlenmiş (dist/db) ve kaynak (src/db) konumundan aynı `apps/server/migrations` klasörüne ulaşır. */
export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url))

export class MigrationError extends Error {
  constructor(
    readonly code: 'lint' | 'tampered' | 'foreign_key_check' | 'trigger_count' | 'failed' | 'in_transaction',
    message: string,
  ) {
    super(message)
    this.name = 'MigrationError'
  }
}

export interface MigrationEntry {
  idx: number
  tag: string
  sql: string
  hash: string
}

export interface MigrationBundle {
  entries: MigrationEntry[]
  triggersSql: string
  expectedTriggers: string[]
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

export function loadMigrationBundle(dir: string = DEFAULT_MIGRATIONS_DIR): MigrationBundle {
  const journal = JSON.parse(readFileSync(join(dir, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> }
  const entries = journal.entries
    .slice()
    .sort((a, b) => a.idx - b.idx)
    .map((e) => {
      const sql = readFileSync(join(dir, `${e.tag}.sql`), 'utf8')
      return { idx: e.idx, tag: e.tag, sql, hash: sha256(sql) }
    })
  const triggersSql = readFileSync(join(dir, 'triggers.sql'), 'utf8')
  const expectedTriggers = [...stripSqlComments(triggersSql).matchAll(/create\s+trigger\s+(?:if\s+not\s+exists\s+)?([\w]+)/gi)].map((m) => m[1]!)
  return { entries, triggersSql, expectedTriggers }
}

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
}

export interface MigrationResult {
  applied: string[]
  version: string | null
  triggers: string[]
}

const q = (name: string): string => `"${name.replace(/"/g, '""')}"`

export interface MigrateOptions {
  dir?: string
  nowIso?: () => string
}

/**
 * Sıra (§14.1): (1) `foreign_keys=OFF` işlem dışında, (2) `BEGIN IMMEDIATE`, (3) tüm tetikleyiciler düşürülür,
 * (4) bekleyen migration SQL, (5) `triggers.sql`, (6) `foreign_key_check` boş, (7) tetikleyici adları beklenenle eşit,
 * (8) `COMMIT`, (9) `foreign_keys=ON`. Hata olursa `ROLLBACK`; çağıran süreci başlatmaz.
 */
export function migrate(db: Db, opts: MigrateOptions = {}): MigrationResult {
  const bundle = loadMigrationBundle(opts.dir)
  const violations = lintMigrations(bundle.entries.map((e) => ({ name: e.tag, sql: e.sql })))
  if (violations.length) {
    throw new MigrationError('lint', `Migration linteri reddetti: ${violations.map((v) => `${v.file}: ${v.message}`).join('; ')}`)
  }
  if (db.inTransaction) throw new MigrationError('in_transaction', 'Migration açık bir işlem içinde çalıştırılamaz')
  const nowIso = opts.nowIso ?? ((): string => new Date().toISOString())

  db.pragma('foreign_keys = OFF')
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('CREATE TABLE IF NOT EXISTS schema_migration (idx INTEGER PRIMARY KEY, tag TEXT NOT NULL, hash TEXT NOT NULL, applied_at TEXT NOT NULL)')
      const done = db.prepare('SELECT idx, tag, hash FROM schema_migration ORDER BY idx').all() as Array<{ idx: number; tag: string; hash: string }>
      done.forEach((d, i) => {
        const e = bundle.entries[i]
        if (!e || e.tag !== d.tag || e.hash !== d.hash) throw new MigrationError('tampered', `Uygulanmış migration değişmiş ya da eksik: ${d.tag}`)
      })
      const pending = bundle.entries.slice(done.length)

      for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as Array<{ name: string }>) {
        db.exec(`DROP TRIGGER IF EXISTS ${q(t.name)}`)
      }
      const ins = db.prepare('INSERT INTO schema_migration (idx, tag, hash, applied_at) VALUES (?, ?, ?, ?)')
      for (const e of pending) {
        db.exec(e.sql)
        ins.run(e.idx, e.tag, e.hash, nowIso())
      }
      db.exec(bundle.triggersSql)

      const fk = db.pragma('foreign_key_check') as unknown[]
      if (fk.length) throw new MigrationError('foreign_key_check', `foreign_key_check ${fk.length} ihlal buldu`)
      const actual = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name)
      const expected = [...bundle.expectedTriggers].sort()
      if (actual.length !== expected.length || actual.some((n, i) => n !== expected[i])) {
        throw new MigrationError('trigger_count', `Tetikleyici listesi beklenenle eşit değil (beklenen ${expected.length}: ${expected.join(',')}; bulunan ${actual.length}: ${actual.join(',')})`)
      }
      db.exec('COMMIT')
      return { applied: pending.map((p) => p.tag), version: bundle.entries.at(-1)?.tag ?? null, triggers: actual }
    } catch (e) {
      if (db.inTransaction) db.exec('ROLLBACK')
      if (e instanceof MigrationError) throw e
      throw new MigrationError('failed', `Migration başarısız: ${(e as Error).message}`)
    }
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

export interface MigrationState {
  applied: number
  expected: number
  version: string | null
  upToDate: boolean
  triggersOk: boolean
}

/** Salt okunur durum (readyz): tüm migration'lar uygulanmış ve tetikleyiciler yerinde mi. */
export function migrationState(db: Db, dir?: string): MigrationState {
  const bundle = loadMigrationBundle(dir)
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migration'").get() !== undefined
  const rows = hasTable ? (db.prepare('SELECT tag, hash FROM schema_migration ORDER BY idx').all() as Array<{ tag: string; hash: string }>) : []
  const matches = rows.length > 0 && rows.every((r, i) => bundle.entries[i]?.tag === r.tag && bundle.entries[i]?.hash === r.hash)
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all() as Array<{ name: string }>).map((r) => r.name).sort()
  const expected = [...bundle.expectedTriggers].sort()
  return {
    applied: rows.length,
    expected: bundle.entries.length,
    version: rows.at(-1)?.tag ?? null,
    upToDate: matches && rows.length === bundle.entries.length,
    triggersOk: names.length === expected.length && names.every((n, i) => n === expected[i]),
  }
}
