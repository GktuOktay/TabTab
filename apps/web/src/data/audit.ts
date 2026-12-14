import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { applyAuditParams } from '../repo/auditParams'
import { DATA_SOURCE, repo } from '../repo'
import type { AcceptedLoss } from '../repo/types'
import type { AuditEvent } from '@tabtab/domain'
import { useStore } from '../mocks/store'
import { cleanParams, useInfinite, type PagedList } from './pages'
import { unwrap } from './records'
import { keys } from './keys'

/** Denetim kaydı: sunucu sayfaları (http) ya da yerel süzgeç (mock). Sayfa boyutu sunucu varsayılanıdır. */
export const AUDIT_PAGE_SIZE = 100
export type AuditParams = Record<string, string | undefined>

function useHttpAuditRows(params: AuditParams): PagedList<AuditEvent> {
  const clean = cleanParams(params)
  return useInfinite<AuditEvent>([...keys.list('audit'), 'page', clean, AUDIT_PAGE_SIZE], (cursor) => repo.audit.page(clean, cursor, AUDIT_PAGE_SIZE), true)
}

const noop = () => undefined
function useMockAuditRows(params: AuditParams): PagedList<AuditEvent> {
  const all = useStore((s) => s.audit)
  const clean = cleanParams(params)
  const sig = JSON.stringify(clean)
  const [shown, setShown] = useState({ sig, n: AUDIT_PAGE_SIZE })
  const n = shown.sig === sig ? shown.n : AUDIT_PAGE_SIZE
  const filtered = useMemo(() => applyAuditParams(all, JSON.parse(sig) as Record<string, string>), [all, sig])
  return {
    rows: useMemo(() => filtered.slice(0, n), [filtered, n]),
    total: filtered.length,
    status: 'ready',
    fetching: false,
    stale: false,
    hasMore: n < filtered.length,
    loadMore: () => setShown({ sig, n: n + AUDIT_PAGE_SIZE }),
    nextPageError: false,
    retry: noop,
  }
}
export const useAuditRows: (params: AuditParams) => PagedList<AuditEvent> = DATA_SOURCE === 'http' ? useHttpAuditRows : useMockAuditRows

export interface AuditFacetData {
  actors: string[]
  actions: string[]
  /** Seçenekler okunamadı; liste etkilenmez. */
  failed: boolean
}
const NONE: string[] = []
function useHttpAuditFacets(): AuditFacetData {
  const q = useQuery({ queryKey: [...keys.list('audit'), 'facets'], queryFn: () => unwrap(repo.audit.facets()), staleTime: 60_000, refetchOnWindowFocus: false, refetchInterval: false, retry: false })
  return { actors: q.data?.actors ?? NONE, actions: q.data?.actions ?? NONE, failed: q.isError }
}
function useMockAuditFacets(): AuditFacetData {
  const all = useStore((s) => s.audit)
  return useMemo(() => {
    const uniq = (f: (e: AuditEvent) => string) => [...new Set(all.map(f))].sort((a, b) => a.localeCompare(b, 'tr'))
    return { actors: uniq((e) => e.actor), actions: uniq((e) => e.action), failed: false }
  }, [all])
}
export const useAuditFacets: () => AuditFacetData = DATA_SOURCE === 'http' ? useHttpAuditFacets : useMockAuditFacets

export type AuditVerifyState = { status: 'pending' } | { status: 'ok'; checked: number; losses: AcceptedLoss[] } | { status: 'broken'; checked: number; brokenAtSeq?: number; losses: AcceptedLoss[] } | { status: 'unavailable'; retry: () => void }
const PENDING: AuditVerifyState = { status: 'pending' }
/**
 * Zincir doğrulaması (`GET /audit/verify`, tam zincir taraması): süzgeç değişince, pencere odağında, olayla ya da aralıkla yeniden çalışmaz;
 * yalnız sekme açılışında (10 dk tazelik) ve "yeniden dene" ile.
 */
function useHttpAuditVerify(): AuditVerifyState {
  const q = useQuery({ queryKey: keys.auditVerify, queryFn: () => unwrap(repo.audit.verify()), staleTime: 600_000, refetchOnWindowFocus: false, refetchInterval: false, retry: false })
  if (q.isPending) return PENDING
  if (q.isError) return { status: 'unavailable', retry: () => void q.refetch() }
  const d = q.data
  return d.ok ? { status: 'ok', checked: d.checked, losses: d.acceptedLosses } : { status: 'broken', checked: d.checked, losses: d.acceptedLosses, ...(d.brokenAtSeq ? { brokenAtSeq: d.brokenAtSeq } : {}) }
}
function useMockAuditVerify(): AuditVerifyState {
  const n = useStore((s) => s.audit.length)
  return useMemo(() => ({ status: 'ok', checked: n, losses: [] }), [n])
}
export const useAuditVerify: () => AuditVerifyState = DATA_SOURCE === 'http' ? useHttpAuditVerify : useMockAuditVerify
