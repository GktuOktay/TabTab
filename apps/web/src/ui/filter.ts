import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'

export type ConditionOp = 'contains' | 'notContains' | 'equals' | 'notEquals'

export const CONDITION_OPS: Array<{ value: ConditionOp; label: string }> = [
  { value: 'contains', label: 'içerir' },
  { value: 'notContains', label: 'içermez' },
  { value: 'equals', label: 'eşittir' },
  { value: 'notEquals', label: 'değildir' },
]

export interface Condition {
  field: string
  op: ConditionOp
  value: string
}

export interface FilterState {
  /** Liste içi arama metni. */
  q: string
  /** Çoklu seçim süzgeçleri: anahtar -> seçili değerler. Aynı süzgeçte VEYA, süzgeçler arasında VE. */
  facets: Record<string, string[]>
  /** Son N gün (1 = bugün). null = sınırsız. */
  days: number | null
  /** Tarih aralığı (YYYY-MM-DD), boş = sınırsız. */
  from: string
  to: string
  /** Açık hızlı çipler (ör. "mine"). */
  quick: string[]
  /** Gelişmiş koşullar (hepsi sağlanmalı). */
  conditions: Condition[]
}

export function emptyFilter(): FilterState {
  return { q: '', facets: {}, days: null, from: '', to: '', quick: [], conditions: [] }
}

export function isFilterActive(f: FilterState): boolean {
  return Boolean(
    f.q.trim() ||
      Object.values(f.facets).some((v) => v.length) ||
      f.days ||
      f.from ||
      f.to ||
      f.quick.length ||
      f.conditions.some((c) => c.value.trim()),
  )
}

/** Satırlardan süzgeç değerlerini nasıl okuyacağımızı tarif eder. */
export interface FilterSpec<T> {
  search?: (row: T) => string
  facets?: Record<string, (row: T) => string | string[]>
  /** ISO tarih/zaman. */
  date?: (row: T) => string
  /** Gelişmiş koşul alanları. */
  fields?: Record<string, (row: T) => string>
  quick?: Record<string, (row: T) => boolean>
}

const lc = (s: string) => s.toLocaleLowerCase('tr')
const DAY = 86_400_000

export function applyFilter<T>(rows: readonly T[], f: FilterState, spec: FilterSpec<T>, now: Date = new Date()): T[] {
  const q = lc(f.q.trim())
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const fromMs = f.from ? new Date(`${f.from}T00:00:00`).getTime() : null
  const toMs = f.to ? new Date(`${f.to}T23:59:59.999`).getTime() : null
  return rows.filter((row) => {
    if (q && spec.search && !lc(spec.search(row)).includes(q)) return false
    for (const [key, selected] of Object.entries(f.facets)) {
      if (!selected.length) continue
      const get = spec.facets?.[key]
      if (!get) continue
      const raw = get(row)
      const vals = Array.isArray(raw) ? raw : [raw]
      if (!vals.some((v) => selected.includes(v))) return false
    }
    if (spec.date && (f.days || fromMs !== null || toMs !== null)) {
      const t = new Date(spec.date(row)).getTime()
      if (f.days && t < startToday - (f.days - 1) * DAY) return false
      if (fromMs !== null && t < fromMs) return false
      if (toMs !== null && t > toMs) return false
    }
    for (const k of f.quick) {
      const test = spec.quick?.[k]
      if (test && !test(row)) return false
    }
    for (const c of f.conditions) {
      const v = c.value.trim()
      if (!v) continue
      const get = spec.fields?.[c.field]
      if (!get) continue
      const x = lc(get(row))
      const y = lc(v)
      if (c.op === 'contains' && !x.includes(y)) return false
      if (c.op === 'notContains' && x.includes(y)) return false
      if (c.op === 'equals' && x !== y) return false
      if (c.op === 'notEquals' && x === y) return false
    }
    return true
  })
}

/* ---------- URL (F-0i) ---------- */

export function filterToParams(f: FilterState, into: URLSearchParams = new URLSearchParams()): URLSearchParams {
  const keys = ['q', 'd', 'from', 'to', 'qk', 'c']
  for (const k of [...into.keys()]) if (keys.includes(k) || k.startsWith('f.')) into.delete(k)
  if (f.q) into.set('q', f.q)
  for (const [k, v] of Object.entries(f.facets)) if (v.length) into.set(`f.${k}`, v.join(','))
  if (f.days) into.set('d', String(f.days))
  if (f.from) into.set('from', f.from)
  if (f.to) into.set('to', f.to)
  if (f.quick.length) into.set('qk', f.quick.join(','))
  for (const c of f.conditions) if (c.value.trim()) into.append('c', [c.field, c.op, c.value].join('~'))
  return into
}

export function filterFromParams(p: URLSearchParams): FilterState {
  const f = emptyFilter()
  f.q = p.get('q') ?? ''
  for (const [k, v] of p.entries()) if (k.startsWith('f.') && v) f.facets[k.slice(2)] = v.split(',')
  const d = Number(p.get('d'))
  f.days = Number.isFinite(d) && d > 0 ? d : null
  f.from = p.get('from') ?? ''
  f.to = p.get('to') ?? ''
  f.quick = (p.get('qk') ?? '').split(',').filter(Boolean)
  const ops = CONDITION_OPS.map((o) => o.value)
  f.conditions = p.getAll('c').flatMap((s) => {
    const [field, op, ...rest] = s.split('~')
    const value = rest.join('~')
    return field && value && ops.includes(op as ConditionOp) ? [{ field, op: op as ConditionOp, value }] : []
  })
  return f
}

/** Süzgeç durumunu adres çubuğunda (query) tutar: bağlantı paylaşılınca aynı görünüm açılır. Diğer parametreler (sayfa, sıralama) korunur. */
export function useUrlFilter(): [FilterState, (next: FilterState) => void] {
  const [params, setParams] = useSearchParams()
  const state = useMemo(() => filterFromParams(params), [params])
  const set = useCallback(
    (next: FilterState) => {
      setParams((prev) => {
        const p = filterToParams(next, new URLSearchParams(prev))
        p.delete('page')
        return p
      }, { replace: true })
    },
    [setParams],
  )
  return [state, set]
}
