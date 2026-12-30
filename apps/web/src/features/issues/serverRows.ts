import { csv, dateBounds, sortParam, type Params } from '../../data/serverFilter'
import type { FilterState, SortState } from '../../ui'
import type { Ctx } from './model'

// WP-18: İşler sayfası süzgeci -> GET /issues sorgusu. Eski istemci süzgeci (`applyFilter`/`issueSpec`) ile aynı anlam:
// aynı facet'te VEYA, facet'ler arasında VE; atanan/etiket/cycle/modülde `none` = yok.

const STATUSES: readonly string[] = ['backlog', 'todo', 'doing', 'review', 'done', 'blocked', 'canceled']
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none']
/** Arayüz sıralama anahtarı -> sunucu anahtarı. */
const SORT = { updated: 'updated', created: 'created', due: 'due', priority: 'priority', name: 'name' }

export const ISSUE_SERVER_SORT = Object.keys(SORT)

export interface IssueQueryInput {
  filter: FilterState
  sort: SortState
  ctx: Pick<Ctx, 'states'>
  /** Seçili proje kimlikleri (boş = tüm projeler). */
  scope: readonly string[]
  showSub: boolean
  me?: string
  now?: Date
}

/** `null` = süzgeçler birbiriyle çelişiyor (hiçbir kayıt eşlenmez): istek atılmaz. */
export function issueParams(i: IssueQueryInput): Params | null {
  const { filter: f, ctx } = i
  const fac = (k: string) => f.facets[k] ?? []
  // Durum: `status` (kısa ad) ve `group` (durum grubu) birlikte VE.
  let statuses: string[] | undefined = fac('status').filter((s) => STATUSES.includes(s))
  if (fac('status').length === 0) statuses = undefined
  const groups = fac('group')
  if (groups.length) {
    const inGroups: string[] = [...new Set(ctx.states.filter((s) => groups.includes(s.group)).map((s) => s.slug))]
    statuses = statuses ? statuses.filter((s) => inGroups.includes(s)) : inGroups
  }
  if (statuses && statuses.length === 0) return null
  // `mine` çipi atananı CEO'ya daraltır.
  let assignee = fac('assignee')
  if (f.quick.includes('mine')) {
    const me = i.me ?? 'ceo'
    assignee = assignee.length ? assignee.filter((a) => a === me) : [me]
    if (assignee.length === 0) return null
  }
  const conds = f.conditions.filter((c) => c.value.trim() && (c.field === 'title' || c.field === 'key')).map((c) => ({ f: c.field, o: c.op, v: c.value.trim() }))
  const projects = fac('project').length ? fac('project') : [...i.scope]
  const { from, to } = dateBounds(f, i.now)
  return {
    project: csv(projects),
    'f.q': f.q.trim() || undefined,
    'f.status': statuses?.join(','),
    'f.priority': csv(fac('priority'), PRIORITIES),
    'f.assignee': assignee.length ? assignee.join(',') : undefined,
    'f.label': csv(fac('label')),
    'f.cycle': csv(fac('cycle')),
    'f.module': csv(fac('module')),
    'f.overdue': f.quick.includes('overdue') ? 'true' : undefined,
    'f.locked': fac('locked').includes('true') ? 'true' : undefined,
    'f.root': i.showSub ? undefined : 'true',
    'f.cond': conds.length ? JSON.stringify(conds) : undefined,
    from,
    to,
    sort: sortParam(i.sort, SORT, ['priority']),
  }
}
