import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { SortState } from './DataTable'

/** Standart sıralama anahtarları. DataTable sütunlarına da aynı anahtarları verin. */
export type SortKey = 'updated' | 'created' | 'due' | 'priority' | 'name'

export interface SortOption {
  key: string
  label: string
}

export const SORT_OPTIONS: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'Oluşturma' },
  { key: 'due', label: 'Bitiş tarihi' },
  { key: 'priority', label: 'Öncelik' },
  { key: 'name', label: 'Ad' },
]

/** Varsayılan: Güncellenme ↓ (en yeni üstte). */
export const DEFAULT_SORT: SortState = { key: 'updated', dir: 'desc' }

/** Öncelik sırası (yüksek = acil). `priority` anahtarında kullanın: azalan = en acil üstte. */
export const PRIORITY_RANK: Record<string, number> = { urgent: 4, high: 3, medium: 2, low: 1, none: 0 }

export const SORT_PARAM = 's'

export function formatSort(s: SortState): string {
  return `${s.key}:${s.dir}`
}

export function parseSort(raw: string | null, fallback: SortState = DEFAULT_SORT, keys: string[] = SORT_OPTIONS.map((o) => o.key)): SortState {
  if (!raw) return fallback
  const [key, dir] = raw.split(':')
  if (!keys.includes(key) || (dir !== 'asc' && dir !== 'desc')) return fallback
  return { key, dir }
}

/** Sıralamayı adreste (`?s=updated:desc`) tutar. Varsayılan sıralama adrese yazılmaz; diğer parametreler ve sayfa korunur (sayfa sıfırlanır). */
export function useUrlSort(fallback: SortState = DEFAULT_SORT, keys?: string[]): [SortState, (next: SortState | null) => void] {
  const [params, setParams] = useSearchParams()
  const raw = params.get(SORT_PARAM)
  const keyList = keys?.join(',')
  const state = useMemo(() => parseSort(raw, fallback, keyList ? keyList.split(',') : undefined), [raw, fallback.key, fallback.dir, keyList]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback(
    (next: SortState | null) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev)
          if (!next || formatSort(next) === formatSort(fallback)) p.delete(SORT_PARAM)
          else p.set(SORT_PARAM, formatSort(next))
          p.delete('page')
          return p
        },
        { replace: true },
      )
    },
    [setParams, fallback.key, fallback.dir], // eslint-disable-line react-hooks/exhaustive-deps
  )
  return [state, set]
}

export type SortAccessors<T> = Record<string, (row: T) => string | number | null | undefined>

/** Satırları sıralar. Değeri boş (null/undefined/'') olanlar yön ne olursa olsun sonda kalır. Kararlıdır; bilinmeyen anahtarda sırayı değiştirmez. */
export function sortRows<T>(rows: readonly T[], sort: SortState, accessors: SortAccessors<T>): T[] {
  const get = accessors[sort.key]
  if (!get) return [...rows]
  const sign = sort.dir === 'asc' ? 1 : -1
  const empty = (v: unknown) => v === null || v === undefined || v === ''
  return rows
    .map((row, i) => ({ row, i, v: get(row) }))
    .sort((a, b) => {
      if (empty(a.v) || empty(b.v)) return empty(a.v) && empty(b.v) ? a.i - b.i : empty(a.v) ? 1 : -1
      const r = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), 'tr', { numeric: true })
      return r * sign || a.i - b.i
    })
    .map((x) => x.row)
}
