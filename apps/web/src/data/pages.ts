import { useMemo } from 'react'
import { keepPreviousData, useInfiniteQuery, useQueries } from '@tanstack/react-query'
import { repo, type ListPage, type ListParams, type PageFn, type PlanRecordKey, type Result } from '../repo'
import type { Migrated } from './records'
import { RepoError } from './records'
import { keys } from './keys'

// WP-18: sunucu tarafı süzme/sıralama/sayfalama (yalnız http). Sorgu anahtarı süzgeci içerir; süzgeç değişince önceki sonuç
// (keepPreviousData) yenisi gelene dek ekranda kalır. Sunucu `total` döner: ekran "n / toplam" yazar, "Daha fazla" sonraki sayfayı ister.

export type PagedKey = 'issues' | 'questions' | 'decisions' | 'specs' | 'approvals' | 'expectations' | 'notifications'

const PAGERS: { [K in PagedKey]: PageFn<Migrated[K]> } = {
  issues: (p, c, l) => repo.issues.page(p, c, l),
  questions: (p, c, l) => repo.questions.page(p, c, l),
  decisions: (p, c, l) => repo.decisions.page(p, c, l),
  specs: (p, c, l) => repo.specs.page(p, c, l),
  approvals: (p, c, l) => repo.approvals.page(p, c, l),
  expectations: (p, c, l) => repo.expectations.page(p, c, l),
  notifications: (p, c, l) => repo.notifications.page(p, c, l),
}

export interface PagedList<T> {
  rows: T[]
  /** Sunucunun süzgeçli toplamı (yüklenmeden önce 0). */
  total: number
  status: 'loading' | 'ready' | 'error'
  error?: string
  /** Ağda istek var (ilk yükleme, süzgeç değişimi ya da "daha fazla"). */
  fetching: boolean
  /** Süzgeç değişti; gösterilen satırlar önceki süzgece ait (yeni sonuç bekleniyor). */
  stale: boolean
  hasMore: boolean
  loadMore: () => void
  /** Yalnız bir sonraki sayfa istenirken hata oldu (yüklenen satırlar geçerli). */
  nextPageError: boolean
  /** Hatalı isteği yeniden dener (sonraki sayfa ya da liste). */
  retry: () => void
}

const NONE: never[] = []

/** Boş değerleri atar, anahtarları sıralar: aynı süzgeç hep aynı önbellek anahtarı. */
export function cleanParams(p: Record<string, string | undefined>): ListParams {
  const out: Record<string, string> = {}
  for (const k of Object.keys(p).sort()) {
    const v = p[k]
    if (v !== undefined && v !== '') out[k] = v
  }
  return out
}

async function unwrapPage<T>(p: Promise<Result<ListPage<T>>>): Promise<ListPage<T>> {
  const r = await p
  if (!r.ok) throw new RepoError(r.code, r.reason, r.status)
  return r.data
}

export function useInfinite<T>(queryKey: readonly unknown[], fetchPage: (cursor: string | undefined) => Promise<Result<ListPage<T>>>, enabled: boolean): PagedList<T> {
  const q = useInfiniteQuery({
    queryKey,
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => unwrapPage(fetchPage(pageParam)),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  })
  const rows = useMemo(() => (q.data ? q.data.pages.flatMap((p) => p.items) : (NONE as T[])), [q.data])
  const total = q.data?.pages[0]?.total ?? 0
  return {
    rows,
    total,
    status: q.isPending ? 'loading' : q.isError ? 'error' : 'ready',
    ...(q.error ? { error: q.error.message } : {}),
    fetching: q.isFetching,
    stale: q.isPlaceholderData,
    hasMore: q.hasNextPage,
    loadMore: () => {
      if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage()
    },
    nextPageError: q.isFetchNextPageError,
    retry: () => {
      if (q.isFetchNextPageError) void q.fetchNextPage()
      else void q.refetch()
    },
  }
}

/** Taşınan bir kaydın sunucu sayfaları (süzgeçli, sıralı). `pageSize`: istek başına satır. */
export function useServerList<K extends PagedKey>(key: K, params: Record<string, string | undefined>, opts: { enabled?: boolean; pageSize?: number } = {}): PagedList<Migrated[K]> {
  const clean = cleanParams(params)
  const size = opts.pageSize ?? 100
  return useInfinite<Migrated[K]>([...keys.list(key), 'page', clean, size], (cursor) => PAGERS[key](clean, cursor, size) as Promise<Result<ListPage<Migrated[K]>>>, opts.enabled ?? true)
}

/** Planlama kaydı sayfaları (faz, iş paketi, amaç, ister, risk, teslim, rapor). */
export function usePlanServerList<K extends PlanRecordKey>(key: K, params: Record<string, string | undefined>, opts: { enabled?: boolean; pageSize?: number } = {}) {
  const clean = cleanParams(params)
  const size = opts.pageSize ?? 100
  return useInfinite([...keys.list(`plan:${key}`), 'page', clean, size], (cursor) => repo.planning.page(key, clean, cursor, size), opts.enabled ?? true)
}

/** Pano sütunları gibi "her grup kendi limitiyle": her `group` için ayrı sorgu (tek sayfa, `limit` büyür). */
export interface ColumnPage<T> {
  rows: T[]
  total: number
  loading: boolean
}
export function useServerColumns<K extends PagedKey>(key: K, base: Record<string, string | undefined>, columns: ReadonlyArray<{ id: string; params: Record<string, string> }>, limits: Readonly<Record<string, number>>, enabled = true): Record<string, ColumnPage<Migrated[K]>> {
  const results = useQueries({
    queries: columns.map((c) => {
      const clean = cleanParams({ ...base, ...c.params })
      const limit = limits[c.id] ?? 25
      return {
        queryKey: [...keys.list(key), 'col', c.id, clean, limit],
        enabled,
        queryFn: () => unwrapPage(PAGERS[key](clean, undefined, limit) as Promise<Result<ListPage<Migrated[K]>>>),
        placeholderData: keepPreviousData,
      }
    }),
  })
  const stamp = results.map((r) => r.dataUpdatedAt).join(',')
  const ids = columns.map((c) => c.id).join(',')
  return useMemo(() => {
    const out: Record<string, ColumnPage<Migrated[K]>> = {}
    columns.forEach((c, i) => {
      const r = results[i]
      out[c.id] = { rows: r?.data?.items ?? (NONE as Array<Migrated[K]>), total: r?.data?.total ?? 0, loading: !r || r.isPending }
    })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, ids])
}
