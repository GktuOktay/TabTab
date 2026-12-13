import { CyclesSummary, DeliveryContext, ModulesSummary, Neighbors, PlanSummary, ProjectOverview, ProjectsSummary, RefsResolved } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { succeed, type SummaryRepo } from './types'

// WP-18 özet uçları: yanıtlar api-contract şemasıyla doğrulanır. Tüm kayıtlar çekilmez; sayılar sunucuda SQL ile toplanır.
const enc = encodeURIComponent
const scoped = (projects?: string[]) => (projects && projects.length ? `?project=${enc(projects.join(','))}` : '')

export function makeSummary(c: HttpClient): SummaryRepo {
  return {
    async projects(projects) {
      const r = await c.request('GET', `/projects/summary${scoped(projects)}`, { schema: ProjectsSummary })
      return r.ok ? succeed(r.data.items.map((i) => ({ ...i, archived: 'archived' in i && i.archived === true ? true : undefined }))) : r
    },
    overview: (id) => c.request('GET', `/projects/${enc(id)}/overview`, { schema: ProjectOverview }),
    async cycles(projects) {
      const r = await c.request('GET', `/cycles/summary${scoped(projects)}`, { schema: CyclesSummary })
      return r.ok ? succeed(r.data.items) : r
    },
    async modules(projects) {
      const r = await c.request('GET', `/modules/summary${scoped(projects)}`, { schema: ModulesSummary })
      return r.ok ? succeed(r.data.items) : r
    },
    async plan(projects) {
      const r = await c.request('GET', `/plan/summary${scoped(projects)}`, { schema: PlanSummary })
      return r.ok ? succeed(r.data.rows) : r
    },
    neighbors(type, id, params) {
      const qs = new URLSearchParams()
      for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v)
      const q = qs.toString()
      return c.request('GET', `/${type}/${enc(id)}/neighbors${q ? `?${q}` : ''}`, { schema: Neighbors })
    },
    async refs(ids) {
      if (ids.length === 0) return succeed([])
      const r = await c.request('GET', `/refs?ids=${enc(ids.slice(0, 100).join(','))}`, { schema: RefsResolved })
      return r.ok ? succeed(r.data.items) : r
    },
    deliveryContext: (id) => c.request('GET', `/deliveries/${enc(id)}/context`, { schema: DeliveryContext }),
  }
}
