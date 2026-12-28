// Motorlar arasında tek metin yazılamayan altı şey (spec 0030 R-2, Ek C). Parametreler kodda yazılı sabit adlardır; kullanıcı metni almaz.

import type { AsyncDb } from './async.js'

/** JSON dizisi parametresi `IN` listesi olur: öğe sayısı kadar `?` gerekmez. */
export const inList = (param: string): string => `(SELECT value FROM json_each(${param}))`

/** JSON alanı okuma motora göre yazılır. */
export const jsonField = (column: string, path: string): string => `json_extract(${column}, '${path}')`

/** `LIKE` değil: aranan metindeki `%` ve `_` düz karakterdir, harf büyüklüğü ayrımlıdır. */
export const contains = (text: string, needle: string): string => `instr(${text}, ${needle}) > 0`

/** Ekleme sırasını veren sütun motora özgüdür. */
export const insertOrder = (alias: string): string => `${alias}.rowid`

export interface ConstraintError {
  kind: 'unique' | 'pk' | 'fk' | 'check' | 'notnull'
  /** Yalnız gösterim içindir; kod buna bakıp karar vermez. */
  target: string | null
}

const KINDS: Record<string, ConstraintError['kind']> = {
  SQLITE_CONSTRAINT_UNIQUE: 'unique',
  SQLITE_CONSTRAINT_PRIMARYKEY: 'pk',
  SQLITE_CONSTRAINT_FOREIGNKEY: 'fk',
  SQLITE_CONSTRAINT_CHECK: 'check',
  SQLITE_CONSTRAINT_NOTNULL: 'notnull',
}

/** Hata kodu ve metni yalnız burada okunur (REQ-4). */
export function constraintError(err: unknown): ConstraintError | null {
  const e = err as { code?: string; message?: string } | null | undefined
  const kind = KINDS[e?.code ?? '']
  if (!kind) return null
  return { kind, target: /constraint failed: (.+)$/.exec(e?.message ?? '')?.[1] ?? null }
}

/** `RAISE(ABORT, 'kod')` ile gelen tetikleyici reddinin kodu (§6.3); tetikleyici hatası değilse null. */
export function triggerAbortCode(err: unknown): string | null {
  const e = err as { code?: string; message?: string } | null | undefined
  if (e?.code !== 'SQLITE_CONSTRAINT_TRIGGER' || typeof e.message !== 'string') return null
  return /^[a-z][a-z0-9_]*$/.test(e.message) ? e.message : null
}

/** Yabancı anahtar ihlalleri; boş dizi: ihlal yok. */
export const foreignKeyViolations = (db: AsyncDb): Promise<unknown[]> => db.all('SELECT * FROM pragma_foreign_key_check')

/** Tablonun sütunları; `pk` birincil anahtardaki sıra (0: anahtarda değil). */
export const tableColumns = async (db: AsyncDb, table: string): Promise<{ name: string; pk: number }[]> => (await db.all('SELECT name, pk FROM pragma_table_info(?)', [table])) as { name: string; pk: number }[]
