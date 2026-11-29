import { planDates } from '../../data/planRows'
import { csv, sortParam, type Params } from '../../data/serverFilter'
import type { FilterState, SortState } from '../../ui'

export function reportParams(f: FilterState, sort: SortState | null, scope: readonly string[], unreadOnly: boolean, digestOnly = false): Params {
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  return { project: csv(projects), 'f.q': f.q.trim() || undefined, 'f.author': csv(f.facets.yazar), 'f.status': unreadOnly ? 'unread' : undefined, 'f.kind': digestOnly ? 'haftalik_ozet' : undefined, ...planDates(f), sort: sortParam(sort, { updated: 'updated', created: 'created', name: 'title' }) }
}
