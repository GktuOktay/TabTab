import { useQuery } from '@tanstack/react-query'
import { repo, type DashSummary } from '../repo'
import { RepoError } from './records'
import type { Read } from './types'

const EMPTY: DashSummary = { counts: { openQuestions: 0, pendingApprovals: 0, openExpectations: 0, unreadNotifications: 0, overdue: 0, blocked: 0 }, questions: [], approvals: [], expectations: [], notifications: [], delivered: [], projects: [] }

/**
 * Pano özeti (yalnız http): tek istek (`GET /dashboard/summary`). Sorgu anahtarı `['dashboard', ...]`: canlı olaylar ve eylemler
 * `dashboard` önekini geçersiz kılar. `scope`: seçili proje id'leri (boş = tüm projeler).
 */
export function useDashSummary(scope: string[]): Read<DashSummary> {
  const q = useQuery({
    queryKey: ['dashboard', 'summary', scope.join(',')],
    queryFn: async () => {
      const r = await repo.dashboard.summary(scope)
      if (!r.ok) throw new RepoError(r.code, r.reason, r.status)
      return r.data
    },
  })
  if (q.isPending) return { data: q.data ?? EMPTY, status: 'loading' }
  if (q.isError) return { data: q.data ?? EMPTY, status: 'error', error: q.error?.message }
  return { data: q.data, status: 'ready' }
}
