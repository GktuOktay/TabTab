import type { Clock } from '../clock.js'
import type { Db } from '../db/connection.js'
import type { CheckResult, ReadyCheck } from '../http/ready.js'
import { readAnchorLog } from './verify.js'

// `/readyz` denetim kontrolleri (§13, KA-16). `auditChain`: son doğrulama işinin sonucu (`broken` ise 503);
// `anchor`: son host çapasının yaşı. `auditTail` yalnız loopback isteğinde döner (localData).

/** Son çapa bundan eskiyse (saatlik çapa + taşıyıcı gecikmesi payı) kontrol başarısız. */
export const ANCHOR_MAX_AGE_MS = 3 * 60 * 60 * 1000

export function auditChainReadyCheck(readDb: Db): ReadyCheck {
  return {
    name: 'auditChain',
    async run(): Promise<CheckResult> {
      try {
        const tail = readDb.prepare('SELECT seq, hash FROM audit_event ORDER BY seq DESC LIMIT 1').get() as { seq: number; hash: string } | undefined
        const last = readDb
          .prepare("SELECT result FROM job_run WHERE job IN ('audit-verify-incremental','audit-verify-full') AND result IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1")
          .get() as { result: 'ok' | 'failed' } | undefined
        const state = last === undefined ? 'unknown' : last.result === 'ok' ? 'ok' : 'broken'
        return { ok: state !== 'broken', detail: state, localData: { auditTail: tail ?? null } }
      } catch {
        return { ok: false, detail: 'error' }
      }
    },
  }
}

export function anchorReadyCheck(anchorsDir: string, clock: Clock): ReadyCheck {
  return {
    name: 'anchor',
    async run(): Promise<CheckResult> {
      try {
        const { lines } = readAnchorLog(anchorsDir)
        if (lines.length === 0) return { ok: true, detail: 'none' }
        const last = lines.reduce((m, l) => (l.at > m ? l.at : m), '')
        const age = clock.now().getTime() - Date.parse(last)
        return age > ANCHOR_MAX_AGE_MS ? { ok: false, detail: 'stale' } : { ok: true, detail: 'fresh', localData: { anchorAgeSeconds: Math.max(Math.round(age / 1000), 0) } }
      } catch {
        return { ok: false, detail: 'error' }
      }
    },
  }
}
