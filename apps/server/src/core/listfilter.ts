import type { OrderKey } from './paging.js'

// Liste uçlarının ortak süzgeç/sıralama parçaları (WP-18): metin arama (`f.q`), tarih aralığı (`from`/`to`) ve `sort`.
// SQL ifadeleri çağıranın sabit tablolarından gelir; kullanıcı girdisi yalnız bağlı parametredir.

export interface ListExtras {
  q?: string | undefined
  from?: string | undefined
  to?: string | undefined
  sort?: ReadonlyArray<{ key: string; dir: 'asc' | 'desc' }> | undefined
}

/** `%` ve `_` kaçışı (`LIKE ... ESCAPE '\'`). */
export const likeEsc = (s: string): string => s.replace(/[\\%_]/g, (m) => `\\${m}`)

const fromIso = (s: string): string => (s.length === 10 ? `${s}T00:00:00.000Z` : s)
const toIso = (s: string): string => (s.length === 10 ? `${s}T23:59:59.999Z` : s)

/** Metin araması + tarih aralığı koşullarını ekler. `search`: LIKE ile aranan sütunlar; `date`: aralık sütunu. */
export function addExtras(sql: string[], params: unknown[], f: ListExtras, o: { search: readonly string[]; date: string }): void {
  if (f.q && o.search.length) {
    const like = `%${likeEsc(f.q)}%`
    sql.push(`(${o.search.map((c) => `lower(${c}) LIKE lower(?) ESCAPE '\\'`).join(' OR ')})`)
    for (let i = 0; i < o.search.length; i++) params.push(like)
  }
  if (f.from) {
    sql.push(`${o.date} >= ?`)
    params.push(fromIso(f.from))
  }
  if (f.to) {
    sql.push(`${o.date} <= ?`)
    params.push(toIso(f.to))
  }
}

/** `sort` -> sıralama anahtarları; boşsa `fallback`. Bilinmeyen anahtar sözleşmede reddedilir (burada yalnız eşleme). */
export function orderOf(sort: ListExtras['sort'], exprs: Readonly<Record<string, string>>, fallback: readonly OrderKey[]): OrderKey[] {
  const keys = (sort ?? []).flatMap((s) => (exprs[s.key] ? [{ expr: exprs[s.key]!, dir: s.dir }] : []))
  return keys.length ? keys : [...fallback]
}

/** İmleç anahtar sayısı: `sort` anahtarlarının tanınanları ya da varsayılan (1). */
export const orderLen = (sort: ListExtras['sort'], exprs: Readonly<Record<string, string>>, fallback = 1): number => {
  const n = (sort ?? []).filter((s) => exprs[s.key]).length
  return n > 0 ? n : fallback
}
