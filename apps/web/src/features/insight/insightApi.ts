import { AgentScorecardList, DecisionTimeline, type z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import type { Result } from '../../repo/types'

// WP-19: karar zaman çizelgesi (F-74) ve ajan karnesi (F-106) için ince REST istemcisi. Yalnız http modunda çağrılır;
// mock modunda sayfalar aynı görünümü veri katmanındaki kayıtlardan türetir (`insightLib`).

export type TimelineT = z.infer<typeof DecisionTimeline>
export type TimelineItemT = TimelineT['items'][number]
export type ScorecardListT = z.infer<typeof AgentScorecardList>
export type ScorecardT = ScorecardListT['items'][number]
export interface TimelineQuery {
  project?: string | undefined
  from?: string | undefined
  to?: string | undefined
}

export interface InsightApi {
  timeline(q: TimelineQuery): Promise<Result<TimelineT>>
  scorecards(days: number): Promise<Result<ScorecardListT>>
}

export function createInsightApi(client: HttpClient): InsightApi {
  return {
    timeline(q) {
      const p = new URLSearchParams()
      if (q.project) p.set('project', q.project)
      if (q.from) p.set('from', q.from)
      if (q.to) p.set('to', q.to)
      const qs = p.toString()
      return client.request('GET', `/decisions/timeline${qs ? `?${qs}` : ''}`, { schema: DecisionTimeline })
    },
    scorecards: (days) => client.request('GET', `/agents/scorecards?days=${days}`, { schema: AgentScorecardList }),
  }
}

let shared: InsightApi | undefined
/** Uygulama tekili (CSRF mağazası ana istemciyle ortak). */
export const insightApi = (): InsightApi => (shared ??= createInsightApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))
