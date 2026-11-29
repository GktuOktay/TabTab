import { useLocation, useSearchParams } from 'react-router-dom'
import { Breadcrumb } from '../ui'
import { usePlanRecords, useDecision, useIssue, useProject, useQuestion, useSpec } from '../data'
import { useScope, useScopedTo } from '../mocks/scope'
import { crumbItems, SUB_LABELS } from './AppBreadcrumb.lib'

/** Her sayfanın üstündeki sayfa yolu (üst çubuğun altında). Proje kapsamını (`?p=`) bağlantılarda korur. */
export function AppBreadcrumb() {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const scoped = useScopedTo()
  const { single, projects } = useScope()
  const segments = pathname.split('/').filter(Boolean)
  const [section, second] = segments
  const projectId = section === 'projeler' ? second : undefined
  const routeProject = useProject(projectId)
  const hasId = !!second && !(second in (SUB_LABELS[section ?? ''] ?? {}))
  const idOf = hasId ? second : undefined
  const issue = useIssue(section === 'isler' ? idOf : undefined).data
  const question = useQuestion(section === 'sorular' ? idOf : undefined).data
  const decision = useDecision(section === 'kararlar' ? idOf : undefined).data
  const spec = useSpec(section === 'specler' ? idOf : undefined).data
  const docs = usePlanRecords('docs', section === 'belgeler' && !!idOf) // yalnız belge sayfasında (her sayfada belge listesi çekilmez)
  const recordKey =
    section === 'isler' ? issue?.key
    : section === 'sorular' ? question?.key
    : section === 'kararlar' ? decision?.key
    : section === 'specler' ? spec?.key
    : section === 'belgeler' ? docs.find((d) => d.id === idOf)?.title
    : undefined
  const scopeProject = single ? projects.find((p) => p.id === single) : undefined
  const items = crumbItems({ segments, tab: params.get('t'), scoped, scopeProject: scopeProject && { id: scopeProject.id, title: scopeProject.title }, routeProject: routeProject?.title, recordKey })
  return <Breadcrumb items={items} />
}
