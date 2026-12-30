import { openDatabase } from '../db/connection.js'
import { verifyAnchors, verifyChain, type AnchorCheck, type ChainCheckpoint, type ChainResult } from '../audit/verify.js'

// Worker içinde çalışan ağır işler (spec-0001 §13, A-10). Her iş KENDİ DB bağlantısını açar; olay döngüsü bloke olmaz.
// Saf işlevler: hem worker hem testler doğrudan çağırabilir.

export type JobName = 'audit-verify' | 'wal-checkpoint' | 'cleanup' | 'backup-snapshot'

export interface WorkerRequest {
  job: JobName
  dbPath: string
  args: Record<string, unknown>
}

export interface VerifyJobResult {
  chain: ChainResult
  anchors: AnchorCheck | null
}

export function auditVerifyJob(dbPath: string, args: { checkpoint?: ChainCheckpoint; anchorsDir?: string; spoolDir?: string; nowMs?: number }): VerifyJobResult {
  const db = openDatabase(dbPath, { readonly: true, busyTimeoutMs: 5000 })
  try {
    const chain = verifyChain(db, args.checkpoint)
    const anchors = args.anchorsDir ? verifyAnchors(db, args.anchorsDir, { ...(args.spoolDir ? { spoolDir: args.spoolDir } : {}), ...(args.nowMs !== undefined ? { nowMs: args.nowMs } : {}) }) : null
    return { chain, anchors }
  } finally {
    db.close()
  }
}

export interface CheckpointResult {
  busy: number
  log: number
  checkpointed: number
}

export function walCheckpointJob(dbPath: string): CheckpointResult {
  const db = openDatabase(dbPath)
  try {
    const [r] = db.pragma('wal_checkpoint(TRUNCATE)') as CheckpointResult[]
    return r!
  } finally {
    db.close()
  }
}

export interface CleanupResult {
  idempotencyKeys: number
  sessions: number
  challenges: number
  /** SSE olay günlüğü, 7 gün (spec-0002 K-45). */
  events: number
  /** Ajan günlük sayaçları, 90 gün (spec-0041 REQ-14). */
  usageDays: number
}

const DAY_MS = 24 * 60 * 60 * 1000
/** Ajan tekrar anahtarının ömrü: 14 günlük kuyruk sınırı + 1 gün saat payı (spec-0044 REQ-1). */
const AGENT_KEY_DAYS = 15
/** Bundan büyük ajan yanıtı 24 saatten sonra saklanmaz; anahtar kalır, tekrar `409` alır. */
const AGENT_REPLY_MAX = 8192

/** `idempotency_key` 24 sa (ajanınki 15 gün), süresi geçmiş `session` ve `webauthn_challenge` (§13), 90 günden eski ajan sayacı. Denetim tablosuna dokunmaz. */
export function cleanupJob(dbPath: string, args: { nowIso: string }): CleanupResult {
  const db = openDatabase(dbPath)
  try {
    const cutoff = new Date(Date.parse(args.nowIso) - DAY_MS).toISOString()
    return db.transaction((): CleanupResult => {
      const agentCutoff = new Date(Date.parse(args.nowIso) - AGENT_KEY_DAYS * DAY_MS).toISOString()
      const idem = db.prepare("DELETE FROM idempotency_key WHERE created_at < ? AND (principal_key NOT LIKE 'agent:%' OR created_at < ?)").run(cutoff, agentCutoff).changes
      db.prepare("UPDATE idempotency_key SET response_json = NULL WHERE principal_key LIKE 'agent:%' AND created_at < ? AND length(response_json) > ?").run(cutoff, AGENT_REPLY_MAX)
      const sess = db.prepare('DELETE FROM session WHERE expires_at < ? OR revoked_at IS NOT NULL AND revoked_at < ?').run(args.nowIso, cutoff).changes
      const ch = db.prepare('DELETE FROM webauthn_challenge WHERE expires_at < ?').run(args.nowIso).changes
      const ev = db.prepare('DELETE FROM event_log WHERE created_at < ?').run(new Date(Date.parse(args.nowIso) - 7 * DAY_MS).toISOString()).changes
      // `day` UTC `YYYY-AA-GG` metnidir; tam 90 gün önceki gün kalır.
      const use = db.prepare('DELETE FROM agent_usage_day WHERE day < ?').run(new Date(Date.parse(args.nowIso) - 90 * DAY_MS).toISOString().slice(0, 10)).changes
      return { idempotencyKeys: idem, sessions: sess, challenges: ch, events: ev, usageDays: use }
    }).immediate()
  } finally {
    db.close()
  }
}

export interface SnapshotResult {
  outPath: string
  integrity: 'ok' | string
}

/** `VACUUM INTO` anlık görüntü + `integrity_check`. Çıktı düz DB'dir; şifreleme ve silme yedek servisindedir. */
export function backupSnapshotJob(dbPath: string, args: { outPath: string }): SnapshotResult {
  const src = openDatabase(dbPath, { readonly: true, busyTimeoutMs: 5000 })
  try {
    src.prepare('VACUUM INTO ?').run(args.outPath)
  } finally {
    src.close()
  }
  const copy = openDatabase(args.outPath, { readonly: true })
  try {
    const rows = copy.pragma('integrity_check') as Array<{ integrity_check: string }>
    return { outPath: args.outPath, integrity: rows.length === 1 && rows[0]!.integrity_check === 'ok' ? 'ok' : rows.map((r) => r.integrity_check).join('; ') }
  } finally {
    copy.close()
  }
}

export function runHandler(req: WorkerRequest): unknown {
  switch (req.job) {
    case 'audit-verify':
      return auditVerifyJob(req.dbPath, req.args as { checkpoint?: ChainCheckpoint; anchorsDir?: string; spoolDir?: string; nowMs?: number })
    case 'wal-checkpoint':
      return walCheckpointJob(req.dbPath)
    case 'cleanup':
      return cleanupJob(req.dbPath, req.args as { nowIso: string })
    case 'backup-snapshot':
      return backupSnapshotJob(req.dbPath, req.args as { outPath: string })
  }
}
