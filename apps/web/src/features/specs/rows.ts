import { useMemo } from 'react'
import type { Approval, ApprovalType, Spec } from '@tabtab/domain'
import { useCustomerView } from '../../data'
import { useServerList } from '../../data/pages'
import { csv, dateBounds, sortParam, type Params } from '../../data/serverFilter'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { DATA_SOURCE, type SpecView } from '../../repo'
import { applyFilter, sortRows, type FilterSpec, type FilterState, type SortState } from '../../ui'
import { approvalAccessors, specAccessors } from './scoped'
import { awaitsTabtab } from './signHelpers'

// WP-18: Spec'ler ve Onaylar listeleri. mock: tüm kayıtlar istemcide süzülür/sıralanır (davranış değişmez);
// http: süzgeç, sıralama ve toplam sunucuda, satırlar sayfa sayfa gelir.

export interface ListRows<T> {
  rows: T[]
  total: number
  /** Süzgeçsiz tüm kayıtlar (yalnız mock; facet sayaçları için). */
  all?: T[]
  status: 'loading' | 'ready' | 'error'
  error?: string
  fetching: boolean
  hasMore: boolean
  loadMore: () => void
}

export const SPEC_FILTER: FilterSpec<Spec> = {
  search: (s) => `${s.key} ${s.title}`,
  facets: { durum: (s) => s.status, lane: (s) => String(s.lane), project: (s) => s.projectId },
  date: (s) => s.updatedAt,
  quick: { imza: (s) => awaitsTabtab(s), bulgu: (s) => s.findings.some((f) => f.open) },
}
export const APPROVAL_FILTER: FilterSpec<Approval> = {
  search: (a) => `${a.key} ${a.title} ${a.action} ${a.requestedBy}`,
  facets: { project: (a) => a.projectId },
  date: (a) => a.createdAt,
}

export const SPEC_SERVER_SORT = ['name', 'updated', 'created']
export const APPROVAL_SERVER_SORT = ['name', 'updated', 'created']
const SORT = { updated: 'updated', created: 'created', name: 'name', key: 'key' }
const SPEC_STATUSES = ['draft', 'review', 'awaiting_signature', 'signed', 'changes_requested', 'rejected']

export function specParams(f: FilterState, sort: SortState, scope: readonly string[], now?: Date, customerView = false): Params | null {
  let st = (f.facets.durum ?? []).filter((s) => SPEC_STATUSES.includes(s))
  if ((f.facets.durum ?? []).length && !st.length) return null
  if (f.quick.includes('imza')) {
    st = st.length ? st.filter((s) => s === 'awaiting_signature') : ['awaiting_signature']
    if (!st.length) return null
  }
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  const { from, to } = dateBounds(f, now)
  return {
    project: csv(projects),
    'f.q': f.q.trim() || undefined,
    'f.status': csv(st),
    'f.lane': csv(f.facets.lane, ['0', '1', '2', '3']),
    // Yalnız CEO oturumu süzebilir; müşteri oturumunda alan gönderilmez.
    signatureSource: f.quick.includes('imza') && !customerView ? 'tabtab' : undefined,
    'f.openFindings': f.quick.includes('bulgu') ? 'true' : undefined,
    from,
    to,
    sort: sortParam(sort, SORT),
  }
}

export interface ApprovalQuery {
  filter: FilterState
  sort: SortState
  mode: 'pending' | 'decided'
  type: 'all' | ApprovalType
}
export function approvalParams(i: ApprovalQuery, scope: readonly string[], now?: Date): Params {
  const projects = i.filter.facets.project?.length ? i.filter.facets.project : [...scope]
  const { from, to } = dateBounds(i.filter, now)
  return {
    project: csv(projects),
    'f.q': i.filter.q.trim() || undefined,
    'f.status': i.mode === 'pending' ? 'pending' : 'approved,rejected',
    'f.type': i.type === 'all' ? undefined : i.type,
    from,
    to,
    sort: sortParam(i.sort, SORT),
  }
}

function useMockSpecRows(f: FilterState, sort: SortState): ListRows<SpecView> {
  const all = useScopedRecords('specs') as SpecView[]
  const rows = useMemo(() => sortRows(applyFilter(all, f, SPEC_FILTER as FilterSpec<SpecView>), sort, specAccessors as never), [all, f, sort])
  return { rows, total: rows.length, all, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
}
function useHttpSpecRows(f: FilterState, sort: SortState): ListRows<SpecView> {
  const { scope } = useScope()
  const customerView = useCustomerView()
  const params = useMemo(() => specParams(f, sort, scope, undefined, customerView), [f, sort, scope, customerView])
  const l = useServerList('specs', params ?? {}, { enabled: params !== null })
  if (params === null) return { rows: [], total: 0, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
  return { rows: l.rows, total: l.total, status: l.status, ...(l.error ? { error: l.error } : {}), fetching: l.fetching, hasMore: l.hasMore, loadMore: l.loadMore }
}
export const useSpecRows: (f: FilterState, sort: SortState) => ListRows<SpecView> = DATA_SOURCE === 'http' ? useHttpSpecRows : useMockSpecRows

export interface ApprovalRows extends ListRows<Approval> {
  /** Bekleyen onay sayısı (sekme etiketi). */
  pending: number
}
function useMockApprovalRows(q: ApprovalQuery): ApprovalRows {
  const approvals = useScopedRecords('approvals') as Approval[]
  const rows = useMemo(
    () =>
      sortRows(
        applyFilter(
          approvals.filter((a) => (q.mode === 'pending' ? a.status === 'pending' : a.status !== 'pending')).filter((a) => q.type === 'all' || a.type === q.type),
          q.filter,
          APPROVAL_FILTER,
        ),
        q.sort,
        approvalAccessors,
      ),
    [approvals, q.mode, q.type, q.filter, q.sort],
  )
  return { rows, total: rows.length, all: approvals, pending: approvals.filter((a) => a.status === 'pending').length, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
}
function useHttpApprovalRows(q: ApprovalQuery): ApprovalRows {
  const { scope } = useScope()
  const params = useMemo(() => approvalParams(q, scope), [q, scope])
  const l = useServerList('approvals', params, { pageSize: 50 })
  // Karara bağlananlar sekmesindeyken bekleyen sayısı için ayrı (yalnız toplam) sorgu.
  const pendingParams = useMemo(() => approvalParams({ filter: { ...q.filter, q: '', days: null, from: '', to: '' }, sort: q.sort, mode: 'pending', type: 'all' }, scope), [q.filter, q.sort, scope])
  const p = useServerList('approvals', pendingParams, { pageSize: 1, enabled: q.mode !== 'pending' })
  return { rows: l.rows, total: l.total, pending: q.mode === 'pending' ? l.total : p.total, status: l.status, ...(l.error ? { error: l.error } : {}), fetching: l.fetching, hasMore: l.hasMore, loadMore: l.loadMore }
}
export const useApprovalRows: (q: ApprovalQuery) => ApprovalRows = DATA_SOURCE === 'http' ? useHttpApprovalRows : useMockApprovalRows
