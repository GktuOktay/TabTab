import type { FilterState } from '../ui'
import { usePlanServerList } from './pages'
import { dateBounds, type Params } from './serverFilter'
import type { PlanRecordKey } from '../repo'

// WP-18: planlama listesi sayfaları (risk, rapor, ister, teslim) için ortak parçalar. http: süzgeç/sıralama/toplam sunucuda
// (`usePlanServerList` -> `repo.planning.page`), satırlar sayfa sayfa gelir; mock: sayfa kendi istemci süzgecini kullanır.

export interface PlanListRows<T> {
  rows: T[]
  /** Süzgeçli toplam (http: sunucu; mock: satır sayısı). */
  total: number
  /** Süzgeçsiz tüm kayıtlar (yalnız mock; sayaçlar için). */
  all?: T[]
  status: 'loading' | 'ready' | 'error'
  error?: string
  fetching: boolean
  hasMore: boolean
  loadMore: () => void
}

export const EMPTY_PLAN_ROWS: PlanListRows<never> = { rows: [], total: 0, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }

/** Planlama uçlarının tarih süzgeci YYYY-MM-DD'dir (`created_at` günü). */
export function planDates(f: Pick<FilterState, 'days' | 'from' | 'to'>, now?: Date): { from?: string; to?: string } {
  const b = dateBounds(f, now)
  return { ...(b.from ? { from: b.from.slice(0, 10) } : {}), ...(b.to ? { to: b.to.slice(0, 10) } : {}) }
}

/** Sunucu sayfaları; `params === null` süzgeç hiçbir kayıtla eşleşemez (boş sonuç, istek yok). */
export function useHttpPlanRows<K extends PlanRecordKey>(key: K, params: Params | null): PlanListRows<ReturnType<typeof usePlanServerList<K>>['rows'][number]> {
  const l = usePlanServerList(key, params ?? {}, { enabled: params !== null })
  if (params === null) return EMPTY_PLAN_ROWS
  return { rows: l.rows, total: l.total, status: l.status, ...(l.error ? { error: l.error } : {}), fetching: l.fetching, hasMore: l.hasMore, loadMore: l.loadMore }
}
