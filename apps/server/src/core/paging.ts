import { decodeCursor, encodeCursor, LIMITS, type CursorKey } from '@tabtab/api-contract'
import { AppError } from '../http/problem.js'
import type { Db } from '../db/connection.js'
import type { SqlPart } from './scope.js'

// İmleç sayfalama (§8.1, C-44): `?cursor=&limit=` → `{items,nextCursor,total}`. İmleç = base64url(JSON `[sıralama
// ifadesi değerleri…, id]`); HMAC yok, biçim doğrulanır (biçim dışı `400 bad_cursor`). Sıralama anahtarları NULL
// üretmeyen SQL ifadeleridir (COALESCE); son anahtar her zaman `id ASC`. `total` süzgeçli sorgunun COUNT'udur.

export interface OrderKey {
  /** Güvenilir SQL ifadesi (sabit; kullanıcı girdisi değil). */
  expr: string
  dir: 'asc' | 'desc'
}

export interface PageSpec<T> {
  db: Db
  /** `SELECT <sütunlar> FROM <tablolar>`; sıralama ifadeleri `_s0..` olarak eklenir. */
  select: string
  /** Sıralama/süzme için kayıt kimliği sütunu (örn. `i.id`). */
  idExpr: string
  where: SqlPart
  keys: readonly OrderKey[]
  cursor?: string | undefined
  limit?: number | undefined
  map: (rows: Array<Record<string, unknown>>) => T[]
}

export interface Page<T> {
  items: T[]
  nextCursor: string | null
  total: number
}

const badCursor = (): AppError => new AppError(400, 'bad_cursor', 'Bad cursor', 'The cursor is malformed.')

/** Zod'dan önce çağrılır: biçim dışı imleç `400 bad_cursor` (422 değil). */
export function assertCursorShape(raw: unknown, keyCount?: number): void {
  if (raw === undefined) return
  if (typeof raw !== 'string') throw badCursor()
  const d = decodeCursor(raw)
  if (!d.ok) throw badCursor()
  if (keyCount !== undefined && d.values.length !== keyCount) throw badCursor()
}

/** Karma yönlü keyset koşulu: (k1,k2,…,id) > imleç. */
function keysetWhere(keys: readonly OrderKey[], idExpr: string, values: CursorKey[], id: string): SqlPart {
  const ors: string[] = []
  const params: Array<string | number> = []
  for (let i = 0; i <= keys.length; i++) {
    const eq: string[] = []
    const p: Array<string | number> = []
    for (let j = 0; j < i; j++) {
      eq.push(`${keys[j]!.expr} = ?`)
      p.push(values[j] as string | number)
    }
    if (i < keys.length) {
      const k = keys[i]!
      eq.push(`${k.expr} ${k.dir === 'asc' ? '>' : '<'} ?`)
      p.push(values[i] as string | number)
    } else {
      eq.push(`${idExpr} > ?`)
      p.push(id)
    }
    ors.push(`(${eq.join(' AND ')})`)
    params.push(...p)
  }
  return { sql: `(${ors.join(' OR ')})`, params: params as string[] }
}

export function runPage<T>(spec: PageSpec<T>): Page<T> {
  const limit = Math.min(Math.max(spec.limit ?? LIMITS.pageDefault, 1), LIMITS.pageMax)
  const where: string[] = [spec.where.sql]
  const params: unknown[] = [...spec.where.params]
  if (spec.cursor !== undefined) {
    const d = decodeCursor(spec.cursor)
    if (!d.ok || d.values.length !== spec.keys.length) throw badCursor()
    const ks = keysetWhere(spec.keys, spec.idExpr, d.values, d.id)
    where.push(ks.sql)
    params.push(...ks.params)
  }
  const sel = [...spec.keys.map((k, i) => `(${k.expr}) AS _s${i}`), `${spec.idExpr} AS _id`].join(', ')
  const order = [...spec.keys.map((k) => `${k.expr} ${k.dir.toUpperCase()}`), `${spec.idExpr} ASC`].join(', ')
  const fromIdx = spec.select.search(/\bFROM\b/i)
  const head = spec.select.slice(0, fromIdx)
  const tail = spec.select.slice(fromIdx)
  const rows = spec.db.prepare(`${head}, ${sel} ${tail} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`).all(...params, limit + 1) as Array<Record<string, unknown>>
  const more = rows.length > limit
  const slice = more ? rows.slice(0, limit) : rows
  const last = slice.at(-1)
  const nextCursor = more && last ? encodeCursor(spec.keys.map((_, i) => last[`_s${i}`] as CursorKey), last._id as string) : null
  const total = (spec.db.prepare(`SELECT COUNT(*) AS c ${tail} WHERE ${spec.where.sql}`).get(...spec.where.params) as { c: number }).c
  return { items: spec.map(slice), nextCursor, total }
}
