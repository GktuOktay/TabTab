import type { FilterState, SortState } from '../ui'

// WP-18: arayüz süzgeci (`FilterState`) ve sıralaması -> sunucu sorgu parametreleri. Saf işlevler (birim sınanır).

export type Params = Record<string, string | undefined>

const DAY = 86_400_000

/** Son N gün + tarih aralığı -> UTC ISO uçları (yerel gün sınırlarından). İkisi de varsa dar olan kazanır. */
export function dateBounds(f: Pick<FilterState, 'days' | 'from' | 'to'>, now: Date = new Date()): { from?: string; to?: string } {
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const candidates: number[] = []
  if (f.days) candidates.push(startToday - (f.days - 1) * DAY)
  if (f.from) candidates.push(new Date(`${f.from}T00:00:00`).getTime())
  const out: { from?: string; to?: string } = {}
  const from = candidates.length ? Math.max(...candidates) : null
  if (from !== null && Number.isFinite(from)) out.from = new Date(from).toISOString()
  if (f.to) {
    const t = new Date(`${f.to}T23:59:59.999`).getTime()
    if (Number.isFinite(t)) out.to = new Date(t).toISOString()
  }
  return out
}

/** Facet değerleri -> virgüllü liste; `allowed` verilirse yalnız onlar (sözleşme enumları için). */
export function csv(values: readonly string[] | undefined, allowed?: readonly string[]): string | undefined {
  const v = (values ?? []).filter((x) => x && (!allowed || allowed.includes(x)))
  return v.length ? v.join(',') : undefined
}

/**
 * `sort=<alan>:<yön>`. `map`: arayüz anahtarı -> sunucu anahtarı (yoksa sıralama gönderilmez = sunucu varsayılanı),
 * `flip`: yönü tersine çevrilecek anahtarlar (öncelikte arayüz "azalan = en acil üstte" der, sunucu en acili 0 sayar).
 */
export function sortParam(sort: SortState | null, map: Readonly<Record<string, string>>, flip: readonly string[] = []): string | undefined {
  if (!sort) return undefined
  const key = map[sort.key]
  if (!key) return undefined
  const dir = flip.includes(sort.key) ? (sort.dir === 'asc' ? 'desc' : 'asc') : sort.dir
  return `${key}:${dir}`
}

/** Sunucunun sıralayabildiği sütunlar dışındakilerin başlık sıralamasını kapatır (yanıltıcı yerel sıralama olmasın). */
export function onlySortable<T extends { key: string; sortValue?: unknown }>(columns: T[], allowed: readonly string[]): T[] {
  return columns.map((c) => (c.sortValue && !allowed.includes(c.key) ? { ...c, sortValue: undefined } : c))
}
