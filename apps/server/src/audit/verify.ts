import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { GENESIS_HASH, sealAuditRecord } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { rowToSealed } from './service.js'

// Zincir ve çapa doğrulaması (spec-0001 §13, §20.8-4; A-10 artımlı). Saf işlevler: worker ve CLI aynı kodu çalıştırır.

export interface ChainCheckpoint {
  seq: number
  hash: string
}

export type ChainResult =
  | { ok: true; verifiedSeq: number; verifiedHash: string; count: number }
  | { ok: false; brokenAtSeq: number; reason: 'prev_hash' | 'hash' | 'gap' | 'checkpoint_changed' | 'unsupported_hash_v'; verifiedSeq: number; verifiedHash: string; count: number }

const BATCH = 1000

/**
 * `from` kontrol noktasından (yoksa baştan) zinciri doğrular. Kontrol noktası satırı hâlâ aynı hash'e sahip olmalı
 * (geçmiş satır sessizce değiştirilmişse `checkpoint_changed`). Çözülmüş satır sırası: `seq` artan, boşluksuz.
 */
export function verifyChain(db: Db, from?: ChainCheckpoint): ChainResult {
  let prevHash = GENESIS_HASH
  let prevSeq = 0
  if (from && from.seq > 0) {
    const cp = db.prepare('SELECT hash FROM audit_event WHERE seq = ?').get(from.seq) as { hash: string } | undefined
    if (!cp || cp.hash !== from.hash) {
      return { ok: false, brokenAtSeq: from.seq, reason: 'checkpoint_changed', verifiedSeq: 0, verifiedHash: GENESIS_HASH, count: 0 }
    }
    prevHash = from.hash
    prevSeq = from.seq
  }
  const stmt = db.prepare('SELECT * FROM audit_event WHERE seq > ? ORDER BY seq LIMIT ?')
  let count = 0
  for (;;) {
    const rows = stmt.all(prevSeq, BATCH) as Array<Parameters<typeof rowToSealed>[0]>
    if (rows.length === 0) break
    for (const raw of rows) {
      const fail = (reason: Extract<ChainResult, { ok: false }>['reason']): ChainResult => ({ ok: false, brokenAtSeq: raw.seq, reason, verifiedSeq: prevSeq, verifiedHash: prevHash, count })
      if (raw.hash_v !== 1) return fail('unsupported_hash_v')
      if (raw.seq !== prevSeq + 1) return fail('gap')
      if (raw.prev_hash !== prevHash) return fail('prev_hash')
      const row = rowToSealed(raw)
      if (sealAuditRecord(row, row.prevHash).hash !== row.hash) return fail('hash')
      prevHash = raw.hash
      prevSeq = raw.seq
      count++
    }
  }
  return { ok: true, verifiedSeq: prevSeq, verifiedHash: prevHash, count }
}

export interface AnchorLine {
  seq: number
  hash: string
  at: string
  kind: string
  eventId: string
  regression: boolean
  file: string
}

/** `anchors/*.log` satırları: `seq hash at kind event_id received_at [REGRESSION]` (§20.8-2). Bozuk satırlar atlanır ve sayılır. */
export function readAnchorLog(dir: string): { lines: AnchorLine[]; malformed: number } {
  const lines: AnchorLine[] = []
  let malformed = 0
  if (!existsSync(dir)) return { lines, malformed }
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.log')).sort()) {
    for (const raw of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!raw.trim()) continue
      const p = raw.trim().split(/\s+/)
      const seq = Number(p[0])
      if (p.length < 5 || !Number.isInteger(seq) || !/^[0-9a-f]{64}$/.test(p[1]!)) {
        malformed++
        continue
      }
      lines.push({ seq, hash: p[1]!, at: p[2]!, kind: p[3]!, eventId: p[4]!, regression: p.includes('REGRESSION'), file: f })
    }
  }
  return { lines, malformed }
}

export interface AnchorMismatch {
  seq: number
  kind: 'hash_mismatch' | 'missing_row' | 'ahead_of_db' | 'regression_marker'
  file: string
}

export interface AnchorCheck {
  ok: boolean
  checked: number
  lastAnchorSeq: number | null
  lastAnchorAt: string | null
  malformed: number
  mismatches: AnchorMismatch[]
}

/**
 * Her çapa `(seq, hash)` çifti DB ile eşleşmeli ve DB'deki son `seq` son çapa `seq`'inden küçük olmamalı (§20.8-4).
 * Çapa seq'i DB'nin ilerisindeyse kayıt silinmiş/geri yüklenmiştir (KA-16).
 */
export function verifyAnchors(db: Db, anchorsDir: string): AnchorCheck {
  const { lines, malformed } = readAnchorLog(anchorsDir)
  const maxSeq = (db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
  const sel = db.prepare('SELECT hash FROM audit_event WHERE seq = ?')
  const mismatches: AnchorMismatch[] = []
  for (const l of lines) {
    if (l.regression) mismatches.push({ seq: l.seq, kind: 'regression_marker', file: l.file })
    if (l.seq > maxSeq) {
      mismatches.push({ seq: l.seq, kind: 'ahead_of_db', file: l.file })
      continue
    }
    const row = sel.get(l.seq) as { hash: string } | undefined
    if (!row) mismatches.push({ seq: l.seq, kind: 'missing_row', file: l.file })
    else if (row.hash !== l.hash) mismatches.push({ seq: l.seq, kind: 'hash_mismatch', file: l.file })
  }
  const last = lines.reduce<AnchorLine | null>((a, l) => (a === null || l.seq >= a.seq ? l : a), null)
  const lastByTime = lines.reduce<string | null>((a, l) => (a === null || l.at > a ? l.at : a), null)
  return { ok: mismatches.length === 0, checked: lines.length, lastAnchorSeq: last?.seq ?? null, lastAnchorAt: lastByTime, malformed, mismatches }
}
