import { csv, sortParam, type Params } from '../../data/serverFilter'
import { planDates } from '../../data/planRows'
import type { FilterState, SortState } from '../../ui'

export const STATUS = { open: 'Açık', mitigating: 'Önlem sürüyor', accepted: 'Kabul edildi', closed: 'Kapandı' } as const
export const LEVEL_PARAM: Record<string, string> = { Yüksek: 'high', Orta: 'medium', Düşük: 'low' }

export function riskParams(f: FilterState, sort: SortState | null, scope: readonly string[]): Params | null {
  const st = (f.facets.status ?? []).filter((s) => s in STATUS)
  const lv = (f.facets.level ?? []).filter((s) => s in LEVEL_PARAM)
  if (((f.facets.status ?? []).length && !st.length) || ((f.facets.level ?? []).length && !lv.length)) return null
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  return { project: csv(projects), 'f.q': f.q.trim() || undefined, 'f.status': csv(st), 'f.level': csv(lv.map((l) => LEVEL_PARAM[l]!)), ...planDates(f), sort: sortParam(sort, { updated: 'updated', created: 'created', name: 'title', priority: 'priority', k: 'key' }) }
}
