import { createHash } from 'node:crypto'
import { ulidIdGen } from '../ids.js'
import { asyncOf } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { loadMigrationBundle } from '../db/migrate.js'

// `.tabtab` paketi biçimi (spec-0008 §2). Zip: `manifest.json`, `records/<tablo>.jsonl`, `audit/events.jsonl`, `files/<sha256>`.

export const BUNDLE_FORMAT = 'tabtab-bundle'
/** Paket biçim sürümü (zarf + satır kodlaması). Yeni sürüm = reddedilir; eski sürüm = `upgradeRows` zinciri. */
export const BUNDLE_FORMAT_VERSION = 1

export interface ManifestProject {
  id: string
  code: string
  title: string
}

export interface Manifest {
  format: typeof BUNDLE_FORMAT
  formatVersion: number
  appVersion: string
  /** Kaynağın son migration numarası (idx) ve etiketi: şema düzeyi. */
  schemaLevel: number
  schemaTag: string
  createdAt: string
  sourceInstanceId: string
  scope: 'projects' | 'all'
  projects: ManifestProject[]
  /** Tablo başına satır sayısı. */
  counts: Record<string, number>
  files: { count: number; bytes: number; missing: string[] }
  audit: { events: number }
  /** Girdi yolu → sha256/boyut (manifest hariç tümü). */
  entries: Record<string, { sha256: string; size: number }>
}

export class TransferError extends Error {
  constructor(
    readonly code:
      | 'not_a_bundle'
      | 'bad_manifest'
      | 'newer_format'
      | 'newer_schema'
      | 'sha_mismatch'
      | 'missing_entry'
      | 'unexpected_entry'
      | 'passphrase_required'
      | 'wrong_passphrase'
      | 'too_large'
      | 'merge_confirmation_required'
      | 'code_taken'
      | 'project_archived'
      | 'invalid_mapping'
      | 'id_collision'
      | 'forbidden_file'
      | 'integrity'
      | 'not_found'
      | 'expired'
      | 'busy',
    message: string,
  ) {
    super(message)
    this.name = 'TransferError'
  }
}

export const ENTRY_NAME = /^(manifest\.json|records\/[a-z_]+\.jsonl|audit\/events\.jsonl|files\/[0-9a-f]{64})$/

export const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')

/** Yerel şema düzeyi: son migration'ın numarası ve etiketi. */
export function localSchema(): { level: number; tag: string } {
  const last = loadMigrationBundle().entries.at(-1)
  return { level: last?.idx ?? 0, tag: last?.tag ?? '' }
}

/** Örnek kimliği (`system_flag.instance_id`): ilk kullanımda üretilir, değişmez. */
export async function instanceId(rawDb: Db, nowIso: () => string): Promise<string> {
  const db = asyncOf(rawDb)
  const row = await db.get("SELECT value FROM system_flag WHERE key = 'instance_id'") as { value: string } | undefined
  if (row) return row.value
  const id = ulidIdGen(() => Date.now()).next('in')
  // Dışa aktarma yanıttan sonra da sürer: bu yazma sıradan çıkarılmaz.
  await db.tx(async () => void (await db.run("INSERT INTO system_flag (key, value, updated_at) VALUES ('instance_id', ?, ?) ON CONFLICT (key) DO NOTHING", [id, nowIso()])), { cls: 'guvenlik' })
  return (await db.get("SELECT value FROM system_flag WHERE key = 'instance_id'") as { value: string }).value
}

/** Blob değerleri satırlarda `{ "$b64": "..." }` olarak taşınır. */
export const encodeValue = (v: unknown): unknown => (Buffer.isBuffer(v) ? { $b64: v.toString('base64') } : v)
export function decodeValue(v: unknown): unknown {
  if (v !== null && typeof v === 'object' && '$b64' in (v as object) && typeof (v as { $b64: unknown }).$b64 === 'string') return Buffer.from((v as { $b64: string }).$b64, 'base64')
  return v
}

/**
 * Eski paket yükseltici zinciri: `schemaLevel` küçük paketlerin satırları yerel şemaya kod içinde getirilir. Her adım yalnız
 * kendi `to` düzeyine kadar olan farkı kapatır. Eksik sütunlar (örn. `signature.imported`) zaten sütun varsayılanına düşer;
 * burası yeniden adlandırma/dönüştürme gibi gerçek dönüşümler içindir. Şu an dönüşüm gerektiren değişiklik yok (3100 yalnız sütun ekler).
 */
export interface SchemaUpgrader {
  /** Bu düzeyin ALTINDAKİ paketlere uygulanır. */
  below: number
  upgrade(table: string, row: Record<string, unknown>): Record<string, unknown>
}
export const SCHEMA_UPGRADERS: SchemaUpgrader[] = []

export function upgradeRow(table: string, row: Record<string, unknown>, bundleLevel: number, upgraders: readonly SchemaUpgrader[] = SCHEMA_UPGRADERS): Record<string, unknown> {
  let r = row
  for (const u of upgraders) if (bundleLevel < u.below) r = u.upgrade(table, r)
  return r
}
