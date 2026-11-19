import { useMemo } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { repo, type DeliveryContextInfo, type ListParams, type NeighborInfo, type PlanRowInfo, type ProjectOverviewInfo, type ProjectStatInfo, type RefInfo, type Result, type WindowStatInfo } from '../repo'
import { RepoError } from './records'
import type { Read } from './types'

// WP-18 özet kancaları (yalnız http; mock modunda sayfalar eski yerel hesabı kullanır). Anahtar `['dashboard', ...]` öneki:
// canlı olaylar ve eylemler Pano ile birlikte bunları da geçersiz kılar. Tüm kayıtlar çekilmez: sunucu SQL toplamı döner.

function useSum<T>(key: readonly unknown[], fn: () => Promise<Result<T>>, empty: T, enabled = true, keep = false): Read<T> {
  const q = useQuery({
    queryKey: ['dashboard', ...key],
    enabled,
    placeholderData: keep ? keepPreviousData : undefined,
    queryFn: async () => {
      const r = await fn()
      if (!r.ok) throw new RepoError(r.code, r.reason, r.status)
      return r.data
    },
  })
  if (q.isPending) return { data: q.data ?? empty, status: enabled ? 'loading' : 'ready' }
  if (q.isError) return { data: q.data ?? empty, status: 'error', error: q.error?.message }
  return { data: q.data, status: 'ready' }
}

const NO_STATS: ProjectStatInfo[] = []
const NO_ROWS: PlanRowInfo[] = []
const NO_WINDOWS: WindowStatInfo[] = []
const NO_REFS: RefInfo[] = []

/** Proje kartı sayaçları (`GET /projects/summary`). */
export const useProjectsSummary = (scope: string[] = [], enabled = true): Read<ProjectStatInfo[]> => useSum(['sum', 'projects', scope.join(',')], () => repo.summary.projects(scope), NO_STATS, enabled)

/** Proje özeti sayaçları (`GET /projects/{id}/overview`). */
export const useProjectOverview = (projectId: string): Read<ProjectOverviewInfo | undefined> => useSum<ProjectOverviewInfo | undefined>(['sum', 'overview', projectId], () => repo.summary.overview(projectId), undefined, !!projectId)

/** Cycle başına iş sayıları (id -> sayılar). */
export function useCycleStats(scope: string[], enabled = true): Read<Map<string, WindowStatInfo>> {
  const r = useSum(['sum', 'cycles', scope.join(',')], () => repo.summary.cycles(scope), NO_WINDOWS, enabled)
  return useMemo(() => ({ ...r, data: new Map(r.data.map((w) => [w.id, w])) }), [r])
}

/** Modül başına iş sayıları (id -> sayılar). */
export function useModuleStats(scope: string[], enabled = true): Read<Map<string, WindowStatInfo>> {
  const r = useSum(['sum', 'modules', scope.join(',')], () => repo.summary.modules(scope), NO_WINDOWS, enabled)
  return useMemo(() => ({ ...r, data: new Map(r.data.map((w) => [w.id, w])) }), [r])
}

/** Plan yol haritası ve liste satırları (`GET /plan/summary`). */
export const usePlanRows = (scope: string[], enabled = true): Read<PlanRowInfo[]> => useSum(['sum', 'plan', scope.join(',')], () => repo.summary.plan(scope), NO_ROWS, enabled)

/** Detaydaki önceki/sonraki: liste ile aynı süzgeç/sıralama parametreleri (`GET /{type}/{id}/neighbors`). */
export function useNeighbors(type: 'questions' | 'decisions', id: string | undefined, params: ListParams, enabled = true): Read<NeighborInfo | undefined> {
  return useSum<NeighborInfo | undefined>(['sum', 'neighbors', type, id ?? '', params], () => repo.summary.neighbors(type, id as string, params), undefined, enabled && !!id, true)
}

/** Kayıt bağlarını (kimlik/anahtar) ad, tür ve projeye çözer (`GET /refs`). */
export function useRefs(ids: readonly string[], enabled = true): Read<RefInfo[]> {
  const uniq = useMemo(() => [...new Set(ids.filter(Boolean))].sort(), [ids])
  return useSum(['sum', 'refs', uniq.join(',')], () => repo.summary.refs(uniq), NO_REFS, enabled && uniq.length > 0, true)
}

/** Teslim ayrıntısı (bağlı işler, sürüm notu için isterler, kanıt ekleri). */
export const useDeliveryContext = (id: string | null): Read<DeliveryContextInfo | undefined> => useSum<DeliveryContextInfo | undefined>(['sum', 'delivery', id ?? ''], () => repo.summary.deliveryContext(id as string), undefined, !!id)
