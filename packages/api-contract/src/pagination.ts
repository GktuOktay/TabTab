import { z, LIMITS, ULID_PATTERN } from './common.js'

/** İmleç alanı: sıralama anahtarı değerleri (dizgi, sayı, null) ve en sonda id. */
export type CursorKey = string | number | null

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function utf8Encode(s: string): number[] {
  const out: number[] = []
  for (const ch of s) {
    const c = ch.codePointAt(0) as number
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return out
}

function utf8Decode(bytes: number[]): string | null {
  let s = ''
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i]!
    const n = b < 0x80 ? 0 : b >> 5 === 6 ? 1 : b >> 4 === 14 ? 2 : b >> 3 === 30 ? 3 : -1
    if (n < 0 || i + n > bytes.length - 1) return null
    let cp = n === 0 ? b : b & (0x3f >> n)
    for (let k = 1; k <= n; k++) {
      const cb = bytes[i + k]!
      if (cb >> 6 !== 2) return null
      cp = (cp << 6) | (cb & 63)
    }
    s += String.fromCodePoint(cp)
    i += n + 1
  }
  return s
}

export function base64urlEncode(s: string): string {
  const bytes = utf8Encode(s)
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]!
    if (i + 2 < bytes.length) out += B64[n & 63]!
  }
  return out
}

export function base64urlDecode(s: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null
  const bytes: number[] = []
  for (let i = 0; i < s.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (i + k < s.length ? B64.indexOf(s[i + k]!) : 0))
    const n = (v[0]! << 18) | (v[1]! << 12) | (v[2]! << 6) | v[3]!
    bytes.push((n >> 16) & 255)
    if (i + 2 < s.length) bytes.push((n >> 8) & 255)
    if (i + 3 < s.length) bytes.push(n & 255)
  }
  return utf8Decode(bytes)
}

/** İmleç = base64url(JSON `[sıralama değerleri…, id]`) (§8.1). */
export function encodeCursor(values: readonly CursorKey[], id: string): string {
  return base64urlEncode(JSON.stringify([...values, id]))
}

export type CursorDecoded = { ok: true; values: CursorKey[]; id: string } | { ok: false }

/** Biçim dışı imleç -> `{ok:false}` (API `400 bad_cursor`). HMAC yok, yalnız biçim doğrulanır. */
export function decodeCursor(cursor: string): CursorDecoded {
  const text = base64urlDecode(cursor)
  if (text === null) return { ok: false }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false }
  }
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 8) return { ok: false }
  const id = parsed[parsed.length - 1]
  if (typeof id !== 'string' || !ULID_PATTERN.test(id)) return { ok: false }
  const values = parsed.slice(0, -1)
  if (!values.every((v) => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)))) return { ok: false }
  return { ok: true, values: values as CursorKey[], id }
}

export const Cursor = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine((c) => decodeCursor(c).ok, { message: 'bad_cursor' })
  .openapi({ description: 'Opak sayfalama imleci (base64url).' })

export const Limit = z.coerce.number().int().min(1).max(LIMITS.pageMax).default(LIMITS.pageDefault)

/** `?cursor=&limit=` */
export const PageQuery = z.strictObject({ cursor: Cursor.optional(), limit: Limit })

/** Yanıt sayfası: `{items,nextCursor,total}`. `total` görünürlük süzülmüş sayıdır. */
export function pageOf<T extends z.ZodType>(item: T) {
  return z.strictObject({ items: z.array(item), nextCursor: Cursor.nullable(), total: z.number().int().min(0) })
}

/* ---------- ?p ?s ?f. sorguları ---------- */

/** Virgüllü liste: `a,b` -> ['a','b']. */
export const CsvList = z
  .string()
  .min(1)
  .max(500)
  .transform((v) => v.split(',').map((x) => x.trim()).filter((x) => x.length > 0))

/** `project=SR,IA` (kod ya da id). Kısa ad: p. */
export const PROJECT_FILTER_MAX_CHARS = 6000
export const PROJECT_FILTER_MAX_ENTRIES = 200
/** Çok projeli seçim (web `?p=`) için CsvList'ten geniş: metin en çok 6.000 karakter, kırpılmış en çok 200 girdi. */
export const ProjectFilter = z
  .string()
  .min(1)
  .max(PROJECT_FILTER_MAX_CHARS)
  .transform((v) => v.split(',').map((x) => x.trim()).filter((x) => x.length > 0))
  .pipe(z.array(z.string()).max(PROJECT_FILTER_MAX_ENTRIES))
  .openapi({ description: 'Proje kodu ya da id, virgüllü (en çok 200 girdi, 6.000 karakter).' })

/** `sort=updated:desc,priority:asc` */
export function sortOf<const K extends readonly [string, ...string[]]>(keys: K) {
  const dir = z.enum(['asc', 'desc'])
  return z
    .string()
    .max(200)
    .transform((v, ctx) => {
      const out: Array<{ key: K[number]; dir: z.infer<typeof dir> }> = []
      for (const part of v.split(',')) {
        const [key, d = 'asc', ...rest] = part.split(':')
        if (rest.length > 0 || !(keys as readonly string[]).includes(key ?? '') || !dir.safeParse(d).success) {
          ctx.addIssue({ code: 'custom', message: `sort: ${part}` })
          return z.NEVER
        }
        out.push({ key: key as K[number], dir: d as 'asc' | 'desc' })
      }
      return out
    })
    .openapi({ description: `sort=<alan>:<asc|desc>,… ; alanlar: ${keys.join(', ')}`, type: 'string' })
}

/** Tarih aralığı ucu: `YYYY-MM-DD` (gün başı/sonu, UTC) ya da `YYYY-MM-DDTHH:MM[:SS[.mmm]]Z`. */
export const DateBound = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z)?$/)
  .openapi({ description: 'YYYY-MM-DD ya da UTC ISO anı (uçlar dahil).' })

/** Liste uçlarının ortak ek süzgeçleri (WP-18): metin arama ve tarih aralığı. */
export const ListSearch = { 'f.q': z.string().trim().min(1).max(200).optional(), from: DateBound.optional(), to: DateBound.optional() }
