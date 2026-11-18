import type { Clock } from '../clock.js'
import type { CheckResult, ReadyCheck } from '../http/ready.js'
import type { Db } from './connection.js'
import { migrationState } from './migrate.js'

export const QUICK_CHECK_TTL_MS = 10 * 60 * 1000

/**
 * `/readyz` veritabanı kontrolü (§13): ayrı salt okunur bağlantı (`busy_timeout=200`), `SELECT 1`, migration
 * sürümü ve tetikleyiciler, önbellekli `quick_check` (10 dk). `readDb` çağıranın açtığı salt okunur bağlantıdır.
 */
export function dbReadyCheck(readDb: Db, clock: Clock, migrationsDir?: string): ReadyCheck {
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
          const rows = readDb.pragma('quick_check') as Array<{ quick_check: string }>
          quick = { at: now, ok: rows.length === 1 && rows[0]!.quick_check === 'ok' }
        }
        if (!quick.ok) return { ok: false, detail: 'quick_check_failed' }
        return { ok: true, detail: st.version ?? undefined }
      } catch {
        return { ok: false, detail: 'db_error' }
      }
    },
  }
}
