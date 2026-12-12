import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Archive } from 'lucide-react'
import { DataTable, EmptyState, FilterBar, Lozenge, PageHeader, RelativeTime, Segmented, SortMenu, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type FacetDef, type FilterSpec } from '../../ui'
import { useScope } from '../../mocks/scope'
import type { Project } from '@tabtab/domain'
import { PROJECT_STATUS, PROJECT_TONE, useProjectStats, type ProjectStats } from './mocks'
import { isArchivedProject, useProjects, useProjectsWithArchived } from '../../data'
import { t } from './copy'
import { ProjectDot } from './parts'
import { ProjectCard } from './ProjectInfo'
import './dashboard.css'
import { PageGuideButton } from '../tour/PageGuideButton'

type Row = Project & { sum: ProjectStats }
/** Özeti olmayan arşivli satır: sayılar bilinmiyor (0 değil); sıralamada boş değer sona gider. */
const unknown = (r: Row) => !!r.sum.missing && isArchivedProject(r)
const num = (r: Row, v: number) => (unknown(r) ? undefined : v)
const DASH = '-'
type View = 'cards' | 'list'

const SPEC: FilterSpec<Row> = {
  search: (r) => `${r.title} ${r.description} ${r.key}`,
  facets: { status: (r) => r.status, phase: (r) => r.sum.phase?.status ?? '', project: (r) => r.id },
  // Arşivli göster: kapsam/yükleme seçimi kaynakta yapılır (`useProjectsWithArchived`); süzgeç satırları elemez.
  quick: { archived: () => true },
}
const QUICK = [{ key: 'archived', label: t('archive.filter.show'), icon: Archive }]
const ARCHIVED_KEY = 'archived'
const ACC = {
  updated: (r: Row) => r.updatedAt,
  created: (r: Row) => r.createdAt,
  due: (r: Row) => (unknown(r) ? undefined : r.sum.phase?.end),
  priority: (r: Row) => num(r, r.sum.maxRisk),
  name: (r: Row) => r.title,
}
const FACETS: FacetDef[] = [
  { key: 'status', label: 'Durum', options: Object.entries(PROJECT_STATUS).map(([value, label]) => ({ value, label })) },
  { key: 'phase', label: 'Faz durumu', options: [{ value: 'active', label: 'Sürüyor' }, { value: 'planned', label: 'Planlı' }, { value: 'done', label: 'Bitti' }] },
]

export function ProjectsPage() {
  const [filter, setFilter] = useUrlFilter()
  const showArchived = filter.quick.includes(ARCHIVED_KEY)
  const active = useProjects()
  const withArchived = useProjectsWithArchived(showArchived)
  const { scope } = useScope()
  const scoped = useMemo(() => (scope.length ? withArchived.data.filter((p) => scope.includes(p.id)) : withArchived.data), [withArchived.data, scope])
  const projectList = showArchived ? scoped : active.data
  const status = showArchived ? withArchived.status : active.status
  const error = showArchived ? withArchived.error : active.error
  const nav = useNavigate()
  const [view, setView] = useState<View>('cards')
  const { projects } = useScope()
  const [sort, setSort] = useUrlSort()
  const stats = useProjectStats(projectList)
  const rows = useMemo<Row[]>(() => projectList.map((p) => ({ ...p, sum: stats[p.id] })), [projectList, stats])
  const shown = useMemo(() => sortRows(applyFilter(rows, filter, SPEC), sort, ACC), [rows, filter, sort])
  const empty =
    status === 'loading' ? (
      <EmptyState title="Projeler yükleniyor" description="Birazdan hazır." />
    ) : status === 'error' ? (
      <EmptyState title="Projeler yüklenemedi" description={error} />
    ) : (
      <EmptyState title="Proje bulunamadı" description="Süzgeci değiştirin ya da temizleyin." />
    )
  const cols: Column<Row>[] = [
    { key: 'name', header: 'Proje', sortValue: (r) => r.title, render: (r) => (<span className="u-display-inline-flex_gap-8_align-items-center"><ProjectDot projectId={r.id} /><Link to={`/projeler/${r.id}`}>{r.title}</Link></span>) },
    { key: 's', header: 'Durum', sortValue: (r) => r.status, render: (r) => isArchivedProject(r) ? <Lozenge tone="def">{t('archive.badge')}</Lozenge> : <Lozenge tone={PROJECT_TONE[r.status]}>{PROJECT_STATUS[r.status]}</Lozenge> },
    { key: 'due', header: 'Faz', hideOnSmall: true, sortValue: (r) => (unknown(r) ? undefined : (r.sum.phase?.end ?? '')), render: (r) => (unknown(r) ? DASH : `${r.sum.phase?.title ?? '-'} · %${r.sum.progress}`) },
    { key: 'q', header: 'Açık soru', align: 'right', sortValue: (r) => num(r, r.sum.questions), render: (r) => (unknown(r) ? DASH : r.sum.questions) },
    { key: 'a', header: 'İmza/onay', align: 'right', sortValue: (r) => num(r, r.sum.approvals), render: (r) => (unknown(r) ? DASH : r.sum.approvals) },
    { key: 'priority', header: 'Risk', hideOnSmall: true, sortValue: (r) => num(r, r.sum.maxRisk), render: (r) => (unknown(r) ? DASH : r.sum.riskLabel) },
    { key: 'updated', header: 'Güncellenme', hideOnSmall: true, sortValue: (r) => r.updatedAt, render: (r) => <RelativeTime value={r.updatedAt} /> },
  ]
  return (
    <>
      <PageHeader meta={<PageGuideButton id="projeler" />} title="Projeler" description="Tüm projeler, faz ilerlemesi ve bekleyenlerle." actions={<><Segmented<View> aria-label="Görünüm" value={view} onChange={setView} options={[{ value: 'cards', label: 'Kartlar' }, { value: 'list', label: 'Liste' }]} /></>} />
      <FilterBar value={filter} onChange={setFilter} facets={FACETS} projects={projects} quick={QUICK} searchLabel="Projelerde ara" sort={<SortMenu value={sort} onChange={setSort} />} />
      {showArchived && status === 'ready' && !projectList.some(isArchivedProject) && (
        <div className="u-margin-top-12">
          <EmptyState icon={Archive} title={t('archive.empty')} />
        </div>
      )}
      <div className="u-margin-top-12">
        {view === 'list' ? (
          <DataTable caption="Projeler" columns={cols} rows={shown} getRowId={(r) => r.id} totalCount={rows.length} sort={sort} onSortChange={(s) => setSort(s)} pageSizeKey="projeler" onRowClick={(r) => nav(`/projeler/${r.id}`)} empty={empty} />
        ) : shown.length === 0 ? (
          empty
        ) : (
          <div className="dash-grid u-grid-template-columns-repeat-auto-fill-minmax-min-100pc-320-1fr">
            {shown.map((r) => (
              <ProjectCard key={r.id} p={r} stats={r.sum} href={<Link to={`/projeler/${r.id}`}>{r.title}</Link>} />
            ))}
          </div>
        )}
      </div>
    </>
  )
}
