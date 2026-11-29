import type { Delivery } from '@tabtab/domain'
import { csv, sortParam, type Params } from '../../data/serverFilter'
import type { FilterState, SortState } from '../../ui'

export const STATUS: Record<Delivery['status'], string> = { planned: 'Planlandı', in_review: 'İncelemede', delivered: 'Teslim edildi', failed: 'Başarısız' }
export const CI: Record<Delivery['ci'], string> = { passed: 'Geçti', failed: 'Kaldı', running: 'Çalışıyor', none: 'Yok' }
export function deliveryParams(f: FilterState, sort: SortState | null, scope: readonly string[], customerView: boolean): Params | null {
  const st = (f.facets.durum ?? []).filter((s) => s in STATUS)
  const ci = customerView ? [] : (f.facets.ci ?? []).filter((s) => s in CI)
  if (((f.facets.durum ?? []).length && !st.length) || (!customerView && (f.facets.ci ?? []).length && !ci.length)) return null
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  return { project: csv(projects), 'f.q': f.q.trim() || undefined, 'f.status': csv(st), 'f.ci': csv(ci), sort: sortParam(sort, { due: 'updated', created: 'created', name: 'title' }) }
}
