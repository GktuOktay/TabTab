import { useCallback, useMemo, useState } from 'react'
import type { Issue } from '@tabtab/domain'
import { useScopedRecords, useScope } from '../../mocks/scope'
import { useServerColumns, useServerList } from '../../data/pages'
import { DATA_SOURCE } from '../../repo'
import { applyFilter, sortRows, type FilterState, type SortState } from '../../ui'
import type { Ctx, DisplayLike } from './model'
import { issueSpec, sortAccessors, subCounts } from './model'
import { issueParams } from './serverRows'

// İşler sayfasının satırları. mock: store'daki tüm işler istemcide süzülür/sıralanır (davranış değişmez).
// http (WP-18): süzgeç/sıralama/toplam sunucuda; liste sayfa sayfa ("Daha fazla"), pano sütunları kendi limitiyle.

export interface IssueRows {
  rows: Issue[]
  total: number
  /** Süzgeçsiz toplam (yalnız mock; http'de sunucu süzgeçsiz sayıyı vermez). */
  unfiltered?: number
  subs: Map<string, [number, number]>
  status: 'loading' | 'ready' | 'error'
  error?: string
  fetching: boolean
  hasMore: boolean
  loadMore: () => void
  /** Kanban sütunları (durum grubu + http): sütun kimliği (durum kısa adı) -> sunucudaki toplam, "daha fazla". */
  columns?: { totals: Record<string, number>; more: (id: string) => void }
}

interface Input {
  filter: FilterState
  sort: SortState
  ctx: Ctx
  display: DisplayLike
}

const PAGE = 100
const COLUMN_STEP = 25

function useMockIssueRows({ filter, sort, ctx, display }: Input): IssueRows {
  const all = useScopedRecords('issues') as Issue[]
  const spec = useMemo(() => issueSpec(ctx), [ctx])
  const rows = useMemo(() => {
    let r = applyFilter(all, filter, spec)
    if (!display.showSub) r = r.filter((i) => !i.parentId)
    return sortRows(r, sort, sortAccessors)
  }, [all, filter, spec, display.showSub, sort])
  const subs = useMemo(() => subCounts(all), [all])
  return { rows, total: rows.length, unfiltered: all.length, subs, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
}

function useHttpIssueRows({ filter, sort, ctx, display }: Input): IssueRows {
  const scope = useScope()
  const params = useMemo(() => {
    const p = issueParams({ filter, sort, ctx, scope: scope.scope, showSub: display.showSub })
    // Kanban: sütun içi sıra elle (sort_key) olur.
    return p && display.layout === 'kanban' ? { ...p, sort: 'manual:asc' } : p
  }, [filter, sort, ctx, scope.scope, display.showSub, display.layout])
  const boardByState = display.layout === 'kanban' && display.group === 'state'
  const list = useServerList('issues', params ?? {}, { enabled: params !== null && !boardByState, pageSize: PAGE })

  const slugs = useMemo(() => [...new Set([...ctx.states].sort((a, b) => a.order - b.order).map((s) => s.slug))], [ctx.states])
  const [limits, setLimits] = useState<Record<string, number>>({})
  const colDefs = useMemo(() => slugs.map((id) => ({ id, params: { 'f.status': id } })), [slugs])
  // Durum süzgeci seçiliyse yalnız seçili sütunların sorgusu anlamlı; sunucu ikisini keser (VE), çelişenler 0 döner.
  const colBase = useMemo(() => {
    if (!params) return {}
    const { 'f.status': st, ...rest } = params
    void st
    return rest
  }, [params])
  const cols = useServerColumns('issues', colBase, colDefs, limits, params !== null && boardByState)
  const selected = filter.facets.status?.length ? filter.facets.status : null

  const colRows = useMemo(() => {
    const seen = new Set<string>()
    const out: Issue[] = []
    for (const id of slugs) {
      if (selected && !selected.includes(id)) continue
      for (const i of cols[id]?.rows ?? []) {
        if (seen.has(i.id)) continue
        seen.add(i.id)
        out.push(i)
      }
    }
    return out
  }, [cols, slugs, selected])
  const totals = useMemo(() => Object.fromEntries(slugs.map((id) => [id, selected && !selected.includes(id) ? 0 : (cols[id]?.total ?? 0)])), [cols, slugs, selected])
  const more = useCallback((id: string) => setLimits((l) => ({ ...l, [id]: (l[id] ?? COLUMN_STEP) + COLUMN_STEP })), [])

  const rows = boardByState ? colRows : list.rows
  const subs = useMemo(() => subCounts(rows), [rows])
  if (params === null) return { rows: [], total: 0, subs, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
  if (boardByState) {
    const loading = slugs.some((id) => cols[id]?.loading)
    return { rows, total: Object.values(totals).reduce((a, b) => a + b, 0), subs, status: loading ? 'loading' : 'ready', fetching: loading, hasMore: false, loadMore: () => undefined, columns: { totals, more } }
  }
  return { rows, total: list.total, subs, status: list.status, ...(list.error ? { error: list.error } : {}), fetching: list.fetching, hasMore: list.hasMore, loadMore: list.loadMore }
}

export const useIssueRows: (i: Input) => IssueRows = DATA_SOURCE === 'http' ? useHttpIssueRows : useMockIssueRows
