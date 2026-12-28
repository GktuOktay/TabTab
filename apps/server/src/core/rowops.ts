import type { AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { AppError } from '../http/problem.js'

// Ortak satır işlemleri (yalnız repo dosyaları kullanır): beyaz listeli tablo, satır sürümü artar (`version + 1`).

type Val = string | number | null
const TABLES = new Set(['question', 'decision', 'spec', 'approval', 'expectation', 'issue', 'phase', 'project', 'work_package', 'goal', 'requirement', 'risk', 'delivery', 'report', 'document', 'diagram', 'agent_schedule', 'plan_item'])

function bumpQuery(table: string, id: string, fields: Record<string, Val>, nowIso: string, expected: number | null): { sql: string; params: Record<string, Val> } {
  if (!TABLES.has(table)) throw new Error('bad table name')
  const cols = Object.keys(fields)
  if (cols.some((c) => !/^[a-z_]+$/.test(c))) throw new Error('bad column name')
  const set = [...cols.map((c) => `"${c}" = @${c}`), 'version = version + 1', 'updated_at = @_now'].join(', ')
  const params: Record<string, Val> = { ...fields, _id: id, _now: nowIso }
  if (expected === null) return { sql: `UPDATE ${table} SET ${set} WHERE id = @_id`, params }
  return { sql: `UPDATE ${table} SET ${set} WHERE id = @_id AND version = @_expected`, params: { ...params, _expected: expected } }
}

/** `expected` verilmişse satır sürümü de tutmalıdır (spec-0031 Y2). */
function assertBumped(changes: number, expected: number | null): void {
  if (expected !== null && changes === 0) throw new AppError(409, 'version_conflict', 'Version conflict', 'The record was changed by another write; reload and retry.')
}

export function bumpRow(db: Db, table: string, id: string, fields: Record<string, Val>, nowIso: string, expected: number | null = null): void {
  const q = bumpQuery(table, id, fields, nowIso, expected)
  assertBumped(db.prepare(q.sql).run(q.params).changes, expected)
}

/** `expected: null` yalnız sürüm koşulu gerçekten gerekmeyen yazmada. */
export async function bumpRowAsync(db: AsyncDb, table: string, id: string, fields: Record<string, Val>, nowIso: string, expected: number | null): Promise<void> {
  const q = bumpQuery(table, id, fields, nowIso, expected)
  assertBumped((await db.run(q.sql, q.params)).changes, expected)
}

const RAISE_COUNTER = 'INSERT INTO project_counter (project_id, kind, next) VALUES (?, ?, ?) ON CONFLICT (project_id, kind) DO UPDATE SET next = CASE WHEN excluded.next > project_counter.next THEN excluded.next ELSE project_counter.next END'
const TAKE_COUNTER = 'UPDATE project_counter SET next = next + 1 WHERE project_id = ? AND kind = ? RETURNING next - 1 AS n'

/** Sayaç satırı yoksa açar ve `next` değerini en az `floor` yapar; numara almaz. */
export function raiseCounter(db: Db, projectId: string, kind: string, floor = 1): void {
  db.prepare(RAISE_COUNTER).run(projectId, kind, floor)
}

export async function raiseCounterAsync(db: AsyncDb, projectId: string, kind: string, floor = 1): Promise<void> {
  await db.run(RAISE_COUNTER, [projectId, kind, floor])
}

/** Kayıt numarası almanın tek yolu (spec 0030 R-8); çağıranın işleminde. */
export function nextCounter(db: Db, projectId: string, kind: string, floor = 1): number {
  raiseCounter(db, projectId, kind, floor)
  return (db.prepare(TAKE_COUNTER).get(projectId, kind) as { n: number }).n
}

/** Çağıranın işleminde; işlem dışında `write_outside_tx` verir. */
export async function nextCounterAsync(db: AsyncDb, projectId: string, kind: string, floor = 1): Promise<number> {
  await raiseCounterAsync(db, projectId, kind, floor)
  return ((await db.get(TAKE_COUNTER, [projectId, kind])) as { n: number }).n
}

export const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(',')
