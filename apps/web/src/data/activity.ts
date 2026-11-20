import { useMemo } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { repo, type ActivityInfo } from '../repo'
import { RepoError } from './records'
import { keys } from './keys'

// `GET /issues/{id}/activity`: denetim günlüğü + yorumlar tek akışta (yalnız http). Yazma sonrası sorgular geçersiz kılınır
// (actions.ts), canlı olaylar da aynı anahtarı yeniler. "Daha fazla" sonraki imleç sayfasını ister.

export interface ActivityFeed {
  items: ActivityInfo[]
  total: number
  status: 'loading' | 'ready' | 'error'
  error?: string
  hasMore: boolean
  loadMore: () => void
}

const NONE: ActivityInfo[] = []
const PAGE = 30

export function useIssueActivity(issueId: string, enabled = true): ActivityFeed {
  const on = enabled && !!issueId
  const q = useInfiniteQuery({
    queryKey: [...keys.detail('issues', issueId), 'activity'],
    enabled: on,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const r = await repo.issues.activity(issueId, pageParam, PAGE)
      if (!r.ok) throw new RepoError(r.code, r.reason, r.status)
      return r.data
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
  const items = useMemo(() => (q.data ? q.data.pages.flatMap((p) => p.items) : NONE), [q.data])
  return {
    items,
    total: q.data?.pages[0]?.total ?? 0,
    status: q.isPending ? (on ? 'loading' : 'ready') : q.isError ? 'error' : 'ready',
    ...(q.error ? { error: q.error.message } : {}),
    hasMore: q.hasNextPage,
    loadMore: () => {
      if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage()
    },
  }
}
