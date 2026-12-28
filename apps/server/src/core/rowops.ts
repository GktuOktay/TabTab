import type { Db } from '../db/connection.js'

// Ortak satır işlemleri (yalnız repo dosyaları kullanır): beyaz listeli tablo, satır sürümü artar (`version + 1`).

type Val = string | number | null
const TABLES = new Set(['question', 'decision', 'spec', 'approval', 'expectation', 'issue', 'phase', 'project', 'work_package', 'goal', 'requirement', 'risk', 'delivery', 'report'])

export function bumpRow(db: Db, table: string, id: string, fields: Record<string, Val>, nowIso: string): void {
  if (!TABLES.has(table)) throw new Error('bad table name')
  const cols = Object.keys(fields)
  if (cols.some((c) => !/^[a-z_]+$/.test(c))) throw new Error('bad column name')
  const set = [...cols.map((c) => `"${c}" = @${c}`), 'version = version + 1', 'updated_at = @_now'].join(', ')
  db.prepare(`UPDATE ${table} SET ${set} WHERE id = @_id`).run({ ...fields, _id: id, _now: nowIso })
}

/** Sayaç satırı yoksa açar ve `next` değerini en az `floor` yapar; numara almaz. */
export function raiseCounter(db: Db, projectId: string, kind: string, floor = 1): void {
  db.prepare('INSERT INTO project_counter (project_id, kind, next) VALUES (?, ?, ?) ON CONFLICT (project_id, kind) DO UPDATE SET next = CASE WHEN excluded.next > project_counter.next THEN excluded.next ELSE project_counter.next END').run(projectId, kind, floor)
}

/** Kayıt numarası almanın tek yolu (spec 0030 R-8); çağıranın işleminde. */
export function nextCounter(db: Db, projectId: string, kind: string, floor = 1): number {
  raiseCounter(db, projectId, kind, floor)
  return (db.prepare('UPDATE project_counter SET next = next + 1 WHERE project_id = ? AND kind = ? RETURNING next - 1 AS n').get(projectId, kind) as { n: number }).n
}

export const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(',')
