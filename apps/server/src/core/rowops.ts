import type { Db } from '../db/connection.js'

// Ortak satır işlemleri (yalnız repo dosyaları kullanır): beyaz listeli tablo, satır sürümü artar (`version + 1`).

type Val = string | number | null
const TABLES = new Set(['question', 'decision', 'spec', 'approval', 'expectation', 'issue', 'phase', 'project', 'work_package', 'goal', 'requirement', 'risk', 'delivery', 'report'])

export function bumpRow(db: Db, table: string, id: string, fields: Record<string, Val>, nowIso: string): void {
  if (!TABLES.has(table)) throw new Error('bad table name')
  const cols = Object.keys(fields)
  if (cols.some((c) => !/^[a-z_]+$/.test(c))) throw new Error('bad column name')
  const set = [...cols.map((c) => `\`${c}\` = @${c}`), 'version = version + 1', 'updated_at = @_now'].join(', ')
  db.prepare(`UPDATE ${table} SET ${set} WHERE id = @_id`).run({ ...fields, _id: id, _now: nowIso })
}

export const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(',')
