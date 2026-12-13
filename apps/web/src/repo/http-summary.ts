import type { z } from 'zod'
import { CyclesSummary, DeliveryContext, ModulesSummary, Neighbors, PlanSummary, ProjectOverview, ProjectsSummary, RefsResolved } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { succeed, type Result, type SummaryRepo } from './types'

// WP-18 özet uçları: yanıtlar api-contract şemasıyla doğrulanır. Tüm kayıtlar çekilmez; sayılar sunucuda SQL ile toplanır.
const enc = encodeURIComponent
/** Sunucu: en çok 100 kimlik ve birleşik `ids` değeri en çok 4.000 karakter (RefsQuery). */
const REFS_MAX_IDS = 100
const REFS_MAX_CHARS = 4000
const REFS_PARALLEL = 4
type RefsItems = z.infer<typeof RefsResolved>['items']
function chunkRefs(ids: string[]): string[][] {
  const groups: string[][] = []
  let cur: string[] = []
  let len = 0
  for (const id of ids) {
    const add = id.length + (cur.length ? 1 : 0)
    if (cur.length >= REFS_MAX_IDS || (cur.length && len + add > REFS_MAX_CHARS)) {
      groups.push(cur)
      cur = []
      len = 0
    }
    len += id.length + (cur.length ? 1 : 0)
    cur.push(id)
  }
  if (cur.length) groups.push(cur)
  return groups
}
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
      const uniq = [...new Set(ids)]
      if (uniq.length === 0) return succeed([])
      const groups = chunkRefs(uniq)
      const results: Array<Result<RefsItems>> = new Array<Result<RefsItems>>(groups.length)
      let next = 0
      const worker = async (): Promise<void> => {
        while (next < groups.length) {
          const i = next++
          results[i] = await c.request('GET', `/refs?ids=${enc(groups[i]!.join(','))}`, { schema: RefsResolved }).then((r) => (r.ok ? succeed(r.data.items) : r))
        }
      }
      await Promise.all(Array.from({ length: Math.min(REFS_PARALLEL, groups.length) }, worker))
      const out: RefsItems = []
      for (const r of results) {
        if (!r.ok) return r
        out.push(...r.data)
      }
      return succeed(out)
    },
    deliveryContext: (id) => c.request('GET', `/deliveries/${enc(id)}/context`, { schema: DeliveryContext }),
  }
}
