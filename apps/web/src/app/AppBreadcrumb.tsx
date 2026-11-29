import { useLocation, useSearchParams } from 'react-router-dom'
import { Breadcrumb, type BreadcrumbItem } from '../ui'
import { usePlanRecords, useDecision, useIssue, useProject, useQuestion, useSpec } from '../data'
import { useScope, useScopedTo } from '../mocks/scope'
import { guideTitle } from '../features/help/guideMeta'

/** Bölüm adları (adres parçası → görünen ad). */
export const SECTION_LABEL: Record<string, string> = {
  isler: 'İşler',
  plan: 'Plan',
  ajanlar: 'Ajanlar',
  sorular: 'Sorular',
  kararlar: 'Kararlar',
  specler: "Spec'ler",
  belgeler: 'Belgeler',
  mimari: 'Mimari',
  raporlar: 'Raporlar',
  isterler: 'İsterler',
  teslimler: 'Teslimler',
  riskler: 'Riskler',
  projeler: 'Projeler',
  onaylar: 'Onaylar',
  bildirimler: 'Bildirimler',
  ayarlar: 'Ayarlar',
  yardim: 'Yardım',
  ara: 'Arama',
}
/** Kayıt kimliği olmayan alt sayfalar (bölüm → alt yol → etiket); kayıt çözümü yapılmaz. */
const SUB_LABELS: Record<string, Record<string, string>> = {
  isler: { cycle: "Cycle'lar", moduller: 'Modüller' },
  kararlar: { zaman: 'Zaman çizelgesi' },
  ajanlar: { karne: 'Karne' },
  raporlar: { haftalik: 'Haftalık özet' },
  ayarlar: { guvenlik: 'Güvenlik' },
}
const PROJECT_TAB: Record<string, string> = { amac: 'Amaç', ayarlar: 'Ayarlar' }

/** Adres + kapsam (`?p=`) → sayfa yolu öğeleri. Saf işlev; adı çözülemeyen kayıt için kimlik gösterilir. */
export function crumbItems(opts: {
  segments: string[]
  tab: string | null
  scoped: (path: string) => string
  /** Tek projeye kapsamlıysa projesi. */
  scopeProject?: { id: string; title: string }
  /** Adresteki /projeler/:id projesinin adı. */
  routeProject?: string
  recordKey?: string
}): BreadcrumbItem[] {
  const { segments, tab, scoped, scopeProject, routeProject, recordKey } = opts
  const [section, second] = segments
  if (!section) return [{ label: 'Pano' }]
  if (section === '_kit') return [{ label: 'Bileşen kitabı' }]
  const label = SECTION_LABEL[section]
  if (!label) return []

  if (section === 'projeler') {
    if (!second) return [{ label }]
    const name = routeProject ?? second
    const t = tab ? PROJECT_TAB[tab] : undefined
    return t ? [{ label, to: '/projeler' }, { label: name, to: `/projeler/${second}` }, { label: t }] : [{ label, to: '/projeler' }, { label: name }]
  }

  const prefix: BreadcrumbItem[] = section !== 'ayarlar' && scopeProject ? [{ label: 'Projeler', to: '/projeler' }, { label: scopeProject.title, to: `/projeler/${scopeProject.id}` }] : []
  const home = scoped(`/${section}`)
  if (section === 'yardim') return second ? [{ label, to: '/yardim' }, { label: guideTitle(second) ?? second }] : [{ label }]
  if (!second) return [...prefix, { label }]
  const sub = SUB_LABELS[section]?.[second]
  if (sub) return [...prefix, { label, to: home }, { label: sub }]
  return [...prefix, { label, to: home }, { label: recordKey ?? second }]
}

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
