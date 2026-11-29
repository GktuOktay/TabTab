import { planDates } from '../../data/planRows'
import { csv, sortParam, type Params } from '../../data/serverFilter'
import type { FilterState, SortState } from '../../ui'
import { REQUIREMENT_STATUS } from './labels'

export function requirementParams(f: FilterState, sort: SortState | null, scope: readonly string[]): Params | null {
  const st = (f.facets.status ?? []).filter((s) => s in REQUIREMENT_STATUS)
  if ((f.facets.status ?? []).length && !st.length) return null
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  return { project: csv(projects), 'f.q': f.q.trim() || undefined, 'f.status': csv(st), ...planDates(f), sort: sortParam(sort, { updated: 'updated', created: 'created', name: 'title', key: 'key' }) }
}
