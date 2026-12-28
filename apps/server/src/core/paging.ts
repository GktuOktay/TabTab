import { decodeCursor, encodeCursor, LIMITS, type CursorKey } from '@tabtab/api-contract'
import { AppError } from '../http/problem.js'
import type { AsyncDb } from '../db/async.js'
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
function keysetWhere(keys: readonly OrderKey[], idExpr: string, values: CursorKey[], id: string, before = false): SqlPart {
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
      eq.push(`${k.expr} ${(k.dir === 'asc') !== before ? '>' : '<'} ?`)
      p.push(values[i] as string | number)
    } else {
      eq.push(`${idExpr} ${before ? '<' : '>'} ?`)
      p.push(id)
    }
    ors.push(`(${eq.join(' AND ')})`)
    params.push(...p)
  }
  return { sql: `(${ors.join(' OR ')})`, params: params as string[] }
}

/** `map` satır başına ek okuma yapabilsin diye söz de dönebilir. */
export type AsyncPageSpec<T> = Omit<PageSpec<T>, 'db' | 'map'> & { db: AsyncDb; map: (rows: Array<Record<string, unknown>>) => T[] | Promise<T[]> }

type Row = Record<string, unknown>

function pageQuery<T>(spec: PageSpec<T> | AsyncPageSpec<T>): { limit: number; sql: string; params: unknown[]; countSql: string } {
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
  return {
    limit,
    sql: `${head}, ${sel} ${tail} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`,
    params: [...params, limit + 1],
    countSql: `SELECT COUNT(*) AS c ${tail} WHERE ${spec.where.sql}`,
  }
}

function pageCut(rows: Row[], limit: number, keys: readonly OrderKey[]): { slice: Row[]; more: boolean; nextCursor: string | null } {
  const more = rows.length > limit
  const slice = more ? rows.slice(0, limit) : rows
  const last = slice.at(-1)
  const nextCursor = more && last ? encodeCursor(keys.map((_, i) => last[`_s${i}`] as CursorKey), last._id as string) : null
  return { slice, more, nextCursor }
}

export function runPage<T>(spec: PageSpec<T>): Page<T> {
  const q = pageQuery(spec)
  const { slice, more, nextCursor } = pageCut(spec.db.prepare(q.sql).all(...q.params) as Row[], q.limit, spec.keys)
  // İmleçsiz ve tek sayfaya sığan liste: toplam = dönen satır sayısı (aynı sonuç, ikinci tarama yok). Aksi hâlde tek COUNT.
  const total = spec.cursor === undefined && !more ? slice.length : (spec.db.prepare(q.countSql).get(...spec.where.params) as { c: number }).c
  return { items: spec.map(slice), nextCursor, total }
}

/** Satırlar ve toplam aynı anlık görüntüden okunsun diye tek okuma işlemi. */
export async function runPageAsync<T>(spec: AsyncPageSpec<T>): Promise<Page<T>> {
  const q = pageQuery(spec)
  return spec.db.readTx(async () => {
    const { slice, more, nextCursor } = pageCut((await spec.db.all(q.sql, q.params)) as Row[], q.limit, spec.keys)
    const total = spec.cursor === undefined && !more ? slice.length : ((await spec.db.get(q.countSql, spec.where.params)) as { c: number }).c
    return { items: await spec.map(slice), nextCursor, total }
  })
}

export interface NeighborSpec {
  db: Db
  /** `FROM <tablolar>` ile başlayan kuyruk (örn. `FROM question q`). */
  from: string
  idExpr: string
  where: SqlPart
  keys: readonly OrderKey[]
}

export interface NeighborIds {
  /** 1 tabanlı sıra; kayıt süzgeçte yoksa 0. */
  index: number
  total: number
  prevId: string | null
  nextId: string | null
}

function neighborQueries(spec: Omit<NeighborSpec, 'db'>, id: string) {
  const sel = spec.keys.map((k, i) => `(${k.expr}) AS _s${i}`).join(', ')
  const count = { sql: `SELECT COUNT(*) AS c ${spec.from} WHERE ${spec.where.sql}`, params: [...spec.where.params] }
  const self = { sql: `SELECT ${sel ? `${sel}, ` : ''}${spec.idExpr} AS _id ${spec.from} WHERE ${spec.where.sql} AND ${spec.idExpr} = ?`, params: [...spec.where.params, id] }
  const around = (row: Record<string, unknown>) => {
    const values = spec.keys.map((_, i) => row[`_s${i}`] as CursorKey)
    const asc = spec.keys.map((k) => `${k.expr} ${k.dir.toUpperCase()}`).concat(`${spec.idExpr} ASC`)
    const desc = spec.keys.map((k) => `${k.expr} ${k.dir === 'asc' ? 'DESC' : 'ASC'}`).concat(`${spec.idExpr} DESC`)
    const after = keysetWhere(spec.keys, spec.idExpr, values, id)
    const before = keysetWhere(spec.keys, spec.idExpr, values, id, true)
    const pick = (ks: SqlPart, order: string[]) => ({ sql: `SELECT ${spec.idExpr} AS _id ${spec.from} WHERE ${spec.where.sql} AND ${ks.sql} ORDER BY ${order.join(', ')} LIMIT 1`, params: [...spec.where.params, ...ks.params] })
    // Toplam ve sıra tek taramada (önceden iki ayrı COUNT): `r` = imleçten önceki satırlar.
    const rank = { sql: `SELECT COUNT(*) AS c, COALESCE(SUM(CASE WHEN ${before.sql} THEN 1 ELSE 0 END), 0) AS r ${spec.from} WHERE ${spec.where.sql}`, params: [...before.params, ...spec.where.params] }
    return { rank, prev: pick(before, desc), next: pick(after, asc) }
  }
  return { count, self, around }
}

const idOf = (row: unknown): string | null => (row as { _id: string } | undefined)?._id ?? null

/**
 * Bir kaydın sıralı süzgeçli listedeki komşuları (liste ile aynı anahtarlar): önceki/sonraki kimlik, sıra ve toplam.
 * Tüm liste çekilmez: hedefin anahtar değerleri okunur, öncekiler COUNT ile sayılır, komşular keyset koşuluyla LIMIT 1 alınır.
 */
export function neighborIds(spec: NeighborSpec, id: string): NeighborIds {
  const q = neighborQueries(spec, id)
  const get = (s: { sql: string; params: unknown[] }): unknown => spec.db.prepare(s.sql).get(...s.params)
  const self = get(q.self) as Record<string, unknown> | undefined
  if (!self) return { index: 0, total: (get(q.count) as { c: number }).c, prevId: null, nextId: null }
  const n = q.around(self)
  const prevId = idOf(get(n.prev))
  const nextId = idOf(get(n.next))
  const { c, r } = get(n.rank) as { c: number; r: number }
  return { index: r + 1, total: c, prevId, nextId }
}

export async function neighborIdsAsync(spec: Omit<NeighborSpec, 'db'> & { db: AsyncDb }, id: string): Promise<NeighborIds> {
  const q = neighborQueries(spec, id)
  const get = (s: { sql: string; params: unknown[] }): Promise<unknown> => spec.db.get(s.sql, s.params)
  return spec.db.readTx(async () => {
    const self = (await get(q.self)) as Record<string, unknown> | undefined
    if (!self) return { index: 0, total: ((await get(q.count)) as { c: number }).c, prevId: null, nextId: null }
    const n = q.around(self)
    const prevId = idOf(await get(n.prev))
    const nextId = idOf(await get(n.next))
    const { c, r } = (await get(n.rank)) as { c: number; r: number }
    return { index: r + 1, total: c, prevId, nextId }
  })
}
