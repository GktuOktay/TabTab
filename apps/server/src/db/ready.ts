import type { Logger } from 'pino'
import type { Clock } from '../clock.js'
import type { CheckResult, ReadyCheck } from '../http/ready.js'
import { openDatabase, type Db } from './connection.js'
import { migrationState } from './migrate.js'

export const QUICK_CHECK_TTL_MS = 10 * 60 * 1000

/**
 * `/readyz` veritabanı kontrolü (§13): ayrı salt okunur bağlantı (`busy_timeout=200`), `SELECT 1`, migration
 * sürümü ve tetikleyiciler, önbellekli `quick_check` (10 dk). `readDb` çağıranın açtığı salt okunur bağlantıdır.
 * `quick_check` her seferinde yeni bir bağlantıda koşar: FTS5 tablosunu yüklemiş eski bağlantı, başka bağlantı
 * yazınca yanlış "checksum mismatch" verir (spec-0022).
 */
export function dbReadyCheck(readDb: Db, clock: Clock, migrationsDir?: string, logger?: Logger): ReadyCheck {
  let quick: { at: number; ok: boolean } | null = null
  return {
    name: 'db',
    async run(): Promise<CheckResult> {
      try {
        readDb.prepare('SELECT 1').get()
        const st = migrationState(readDb, migrationsDir)
        if (!st.upToDate) return { ok: false, detail: `migration_pending (${st.applied}/${st.expected})` }
        if (!st.triggersOk) return { ok: false, detail: 'triggers_missing' }
        const now = clock.now().getTime()
        if (!quick || now - quick.at >= QUICK_CHECK_TTL_MS) {
          const fresh = openDatabase(readDb.name, { readonly: true, busyTimeoutMs: 200 })
          let rows: Array<{ quick_check: string }>
          try {
            rows = fresh.pragma('quick_check') as Array<{ quick_check: string }>
          } finally {
            fresh.close()
          }
          quick = { at: now, ok: rows.length === 1 && rows[0]!.quick_check === 'ok' }
          if (!quick.ok) logger?.warn({ rows: rows.slice(0, 5).map((r) => r.quick_check) }, 'quick_check failed')
        }
        if (!quick.ok) return { ok: false, detail: 'quick_check_failed' }
        return { ok: true, detail: st.version ?? undefined }
      } catch {
        return { ok: false, detail: 'db_error' }
      }
    },
  }
}
