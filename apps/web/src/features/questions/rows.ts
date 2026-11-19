import { useMemo } from 'react'
import type { Decision, Question } from '@tabtab/domain'
import { useServerList } from '../../data/pages'
import { csv, dateBounds, sortParam, type Params } from '../../data/serverFilter'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { DATA_SOURCE } from '../../repo'
import { applyFilter, sortRows, useUrlFilter, useUrlSort, type FilterState, type SortState } from '../../ui'
import { DECISION_SPEC, QUESTION_SPEC, SORT_KEYS, recordAccessors, useMockRecordNav, type RecordNav } from './hooks'
import { useNeighbors } from '../../data/summary'

// WP-18: Sorular ve Kararlar listeleri. mock: tüm kayıtlar istemcide süzülür/sıralanır (davranış değişmez);
// http: süzgeç, sıralama ve toplam sunucuda, satırlar sayfa sayfa gelir.

export interface ListRows<T> {
  rows: T[]
  /** Süzgeçli toplam (http: sunucu; mock: satır sayısı). */
  total: number
  /** Süzgeçsiz tüm kayıtlar (yalnız mock; facet sayaçları için). http'de yok. */
  all?: T[]
  status: 'loading' | 'ready' | 'error'
  error?: string
  fetching: boolean
  hasMore: boolean
  loadMore: () => void
}

/** Arayüz sıralama anahtarı -> sunucu anahtarı (sunucunun sıralayamadıkları gönderilmez). */
export const RECORD_SERVER_SORT = ['updated', 'created', 'name', 'key']
const SORT = { updated: 'updated', created: 'created', name: 'name', key: 'key' }

const QUESTION_STATUS_PARAM: Record<string, string> = { decided: 'converted' }
const QUESTION_STATUSES = ['open', 'clarification_requested', 'answered', 'decided', 'withdrawn']

export function questionParams(f: FilterState, sort: SortState, scope: readonly string[], now?: Date): Params | null {
  let statuses = (f.facets.status ?? []).filter((s) => QUESTION_STATUSES.includes(s))
  if ((f.facets.status ?? []).length && !statuses.length) return null
  // `mine` çipi: yalnız cevap bekleyenler.
  if (f.quick.includes('mine')) {
    statuses = statuses.length ? statuses.filter((s) => s === 'open') : ['open']
    if (!statuses.length) return null
  }
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  const { from, to } = dateBounds(f, now)
  return {
    project: csv(projects),
    'f.q': f.q.trim() || undefined,
    'f.status': statuses.length ? statuses.map((s) => QUESTION_STATUS_PARAM[s] ?? s).join(',') : undefined,
    // Fazsız soru: arayüz boş kimlik kullanır, sunucu `none`.
    'f.phase': csv((f.facets.phase ?? []).map((p) => p || 'none')),
    'f.asker': csv(f.facets.asker),
    from,
    to,
    sort: sortParam(sort, SORT),
  }
}

export function decisionParams(f: FilterState, sort: SortState, scope: readonly string[], now?: Date): Params | null {
  const st = (f.facets.status ?? []).filter((s) => ['proposed', 'accepted', 'superseded'].includes(s))
  if ((f.facets.status ?? []).length && !st.length) return null
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  const { from, to } = dateBounds(f, now)
  return { project: csv(projects), 'f.q': f.q.trim() || undefined, 'f.status': csv(st), from, to, sort: sortParam(sort, SORT) }
}

const EMPTY_ROWS = { rows: [], total: 0, status: 'ready' as const, fetching: false, hasMore: false, loadMore: () => undefined }

function useMockQuestionRows(f: FilterState): ListRows<Question> {
  const all = useScopedRecords('questions') as Question[]
  const rows = useMemo(() => applyFilter(all, f, QUESTION_SPEC), [all, f])
  return { rows, total: rows.length, all, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
}
function useHttpQuestionRows(f: FilterState, sort: SortState): ListRows<Question> {
  const { scope } = useScope()
  const params = useMemo(() => questionParams(f, sort, scope), [f, sort, scope])
  const l = useServerList('questions', params ?? {}, { enabled: params !== null })
  if (params === null) return EMPTY_ROWS
  return { rows: l.rows, total: l.total, status: l.status, ...(l.error ? { error: l.error } : {}), fetching: l.fetching, hasMore: l.hasMore, loadMore: l.loadMore }
}
export const useQuestionRows: (f: FilterState, sort: SortState) => ListRows<Question> = DATA_SOURCE === 'http' ? useHttpQuestionRows : useMockQuestionRows

function useMockDecisionRows(f: FilterState, sort: SortState): ListRows<Decision> {
  const all = useScopedRecords('decisions') as Decision[]
  const rows = useMemo(() => sortRows(applyFilter(all, f, DECISION_SPEC), sort, recordAccessors<Decision>()), [all, f, sort])
  return { rows, total: rows.length, all, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
}
function useHttpDecisionRows(f: FilterState, sort: SortState): ListRows<Decision> {
  const { scope } = useScope()
  const params = useMemo(() => decisionParams(f, sort, scope), [f, sort, scope])
  const l = useServerList('decisions', params ?? {}, { enabled: params !== null })
  if (params === null) return EMPTY_ROWS
  return { rows: l.rows, total: l.total, status: l.status, ...(l.error ? { error: l.error } : {}), fetching: l.fetching, hasMore: l.hasMore, loadMore: l.loadMore }
}
export const useDecisionRows: (f: FilterState, sort: SortState) => ListRows<Decision> = DATA_SOURCE === 'http' ? useHttpDecisionRows : useMockDecisionRows

/* ---------- detayda önceki/sonraki ---------- */

type Nav = { id: string }
const noNav: RecordNav<Nav> = { prev: null, next: null, index: -1, total: 0 }

/**
 * http: komşular sunucudan (`GET /{tür}/{id}/neighbors`), liste ile aynı süzgeç/sıralama parametreleriyle; tüm kayıtlar çekilmez.
 * Sunucu sırası 1 tabanlıdır (0 = süzgeçte değil); ekran 0 tabanlı `index` bekler (-1 = gizle).
 */
function useHttpRecordNav(type: 'questions' | 'decisions', id: string | undefined): RecordNav<Nav> {
  const { scope } = useScope()
  const [filter] = useUrlFilter()
  const [sort] = useUrlSort(undefined, SORT_KEYS)
  const params = useMemo(() => (type === 'questions' ? questionParams(filter, sort, scope) : decisionParams(filter, sort, scope)), [type, filter, sort, scope])
  const n = useNeighbors(type, id, (params ?? {}) as Record<string, string>, params !== null).data
  return useMemo(() => (n ? { prev: n.prev, next: n.next, index: n.index - 1, total: n.total } : noNav), [n])
}
export const useRecordNav = (DATA_SOURCE === 'http' ? useHttpRecordNav : useMockRecordNav) as {
  (type: 'questions', id: string | undefined): RecordNav<Nav>
  (type: 'decisions', id: string | undefined): RecordNav<Nav>
}
