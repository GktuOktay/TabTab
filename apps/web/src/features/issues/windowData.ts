import { useMemo } from 'react'
import type { Issue } from '@tabtab/domain'
import { useCycleStats, useModuleStats } from '../../data/summary'
import { useServerList } from '../../data/pages'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { DATA_SOURCE } from '../../repo'
import { moduleIdsOf, type Ctx } from './model'

// Cycle ve Modül sayfalarının verisi. mock: kapsamdaki tüm işlerden istemcide hesaplanır; http: sunucu toplamı
// (`/cycles/summary`, `/modules/summary`) ve açılan pencerenin işleri `f.cycle`/`f.module` sunucu sayfasıyla gelir (WP-18).

export type WindowKind = 'cycle' | 'module'
export interface WindowStat {
  total: number
  done: number
  groups: Record<string, number>
}
const ZERO: WindowStat = { total: 0, done: 0, groups: {} }

export interface WindowData {
  /** Pencere başına iş sayıları (yoksa sıfır). */
  stat: (id: string) => WindowStat
  /** Açık pencerenin işleri (http: sunucu sayfası; mock: tümü). */
  issues: Issue[]
  /** Açık pencerenin işleri yüklenirken. */
  loading: boolean
  hasMore: boolean
  loadMore: () => void
}

function useMockWindow(kind: WindowKind, ctx: Ctx, openId: string | null): WindowData {
  const all = useScopedRecords('issues') as Issue[]
  return useMemo(() => {
    const of = (id: string) => all.filter((i) => (kind === 'cycle' ? i.cycleId === id : moduleIdsOf(i).includes(id)))
    return {
      stat: (id) => {
        const mine = of(id)
        const groups: Record<string, number> = {}
        for (const i of mine) {
          const g = ctx.states.find((s) => s.id === i.stateId)?.group ?? 'backlog'
          groups[g] = (groups[g] ?? 0) + 1
        }
        return { total: mine.length, done: mine.filter((i) => i.status === 'done').length, groups }
      },
      issues: openId ? of(openId) : [],
      loading: false,
      hasMore: false,
      loadMore: () => undefined,
    }
  }, [all, kind, ctx.states, openId])
}

function useHttpWindow(kind: WindowKind, ctx: Ctx, openId: string | null): WindowData {
  const { scope } = useScope()
  const cy = useCycleStats(scope, kind === 'cycle')
  const mo = useModuleStats(scope, kind === 'module')
  const stats = kind === 'cycle' ? cy.data : mo.data
  const open = openId ? (kind === 'cycle' ? ctx.cycles : ctx.modules).find((w) => w.id === openId) : undefined
  const list = useServerList('issues', { project: open?.projectId, [kind === 'cycle' ? 'f.cycle' : 'f.module']: openId ?? undefined, sort: 'sequence:asc' }, { enabled: !!open, pageSize: 200 })
  return useMemo(
    () => ({
      stat: (id) => {
        const w = stats.get(id)
        return w ? { total: w.total, done: w.done, groups: { ...w.groups } } : ZERO
      },
      issues: open ? list.rows : [],
      loading: !!open && list.status === 'loading',
      hasMore: list.hasMore,
      loadMore: list.loadMore,
    }),
    [stats, open, list.rows, list.status, list.hasMore, list.loadMore],
  )
}

export const useWindowData: (kind: WindowKind, ctx: Ctx, openId: string | null) => WindowData = DATA_SOURCE === 'http' ? useHttpWindow : useMockWindow
