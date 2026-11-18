import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button, DataTable, EmptyState, FilterBar, Lozenge, PageHeader, RelativeTime, Segmented, SortMenu, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type FacetDef, type FilterSpec } from '../../ui'
import { useScope } from '../../mocks/scope'
import type { Project } from '@tabtab/domain'
import { useOverlays } from '../../app/overlays'
import { PROJECT_STATUS, PROJECT_TONE, useProjectStats, type ProjectStats } from './mocks'
import { useProjects } from '../../data'
import { ProjectDot } from './parts'
import { ProjectCard } from './ProjectInfo'
import './dashboard.css'

type Row = Project & { sum: ProjectStats }
type View = 'cards' | 'list'

const SPEC: FilterSpec<Row> = {
  search: (r) => `${r.title} ${r.description} ${r.key}`,
  facets: { status: (r) => r.status, phase: (r) => r.sum.phase?.status ?? '', project: (r) => r.id },
}
const ACC = {
  updated: (r: Row) => r.updatedAt,
  created: (r: Row) => r.createdAt,
  due: (r: Row) => r.sum.phase?.end,
  priority: (r: Row) => r.sum.maxRisk,
  name: (r: Row) => r.title,
}
const FACETS: FacetDef[] = [
  { key: 'status', label: 'Durum', options: Object.entries(PROJECT_STATUS).map(([value, label]) => ({ value, label })) },
  { key: 'phase', label: 'Faz durumu', options: [{ value: 'active', label: 'Sürüyor' }, { value: 'planned', label: 'Planlı' }, { value: 'done', label: 'Bitti' }] },
]

export function ProjectsPage() {
  const { data: projectList, status, error } = useProjects()
  const nav = useNavigate()
  const { openProjectForm } = useOverlays()
  const [view, setView] = useState<View>('cards')
  const { projects } = useScope()
  const [filter, setFilter] = useUrlFilter()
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
    { key: 'name', header: 'Proje', sortValue: (r) => r.title, render: (r) => (<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><ProjectDot projectId={r.id} /><Link to={`/projeler/${r.id}`}>{r.title}</Link></span>) },
    { key: 's', header: 'Durum', sortValue: (r) => r.status, render: (r) => <Lozenge tone={PROJECT_TONE[r.status]}>{PROJECT_STATUS[r.status]}</Lozenge> },
    { key: 'due', header: 'Faz', hideOnSmall: true, sortValue: (r) => r.sum.phase?.end ?? '', render: (r) => `${r.sum.phase?.title ?? '-'} · %${r.sum.progress}` },
    { key: 'q', header: 'Açık soru', align: 'right', sortValue: (r) => r.sum.questions, render: (r) => r.sum.questions },
    { key: 'a', header: 'İmza/onay', align: 'right', sortValue: (r) => r.sum.approvals, render: (r) => r.sum.approvals },
    { key: 'priority', header: 'Risk', hideOnSmall: true, sortValue: (r) => r.sum.maxRisk, render: (r) => r.sum.riskLabel },
    { key: 'updated', header: 'Güncellenme', hideOnSmall: true, sortValue: (r) => r.updatedAt, render: (r) => <RelativeTime value={r.updatedAt} /> },
  ]
  return (
    <>
      <PageHeader title="Projeler" description="Tüm projeler, faz ilerlemesi ve bekleyenlerle." actions={<><Button variant="primary" onClick={() => openProjectForm()}><Plus size={16} strokeWidth={1.75} aria-hidden="true" /> Yeni proje</Button><Segmented<View> aria-label="Görünüm" value={view} onChange={setView} options={[{ value: 'cards', label: 'Kartlar' }, { value: 'list', label: 'Liste' }]} /></>} />
      <FilterBar value={filter} onChange={setFilter} facets={FACETS} projects={projects} searchLabel="Projelerde ara" sort={<SortMenu value={sort} onChange={setSort} />} />
      <div style={{ marginTop: 12 }}>
        {view === 'list' ? (
          <DataTable caption="Projeler" columns={cols} rows={shown} getRowId={(r) => r.id} totalCount={rows.length} sort={sort} onSortChange={(s) => setSort(s)} pageSizeKey="projeler" onRowClick={(r) => nav(`/projeler/${r.id}`)} empty={empty} />
        ) : shown.length === 0 ? (
          empty
        ) : (
          <div className="dash-grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,320px),1fr))' }}>
            {shown.map((r) => (
              <ProjectCard key={r.id} p={r} stats={r.sum} href={<Link to={`/projeler/${r.id}`}>{r.title}</Link>} />
            ))}
          </div>
        )}
      </div>
    </>
  )
}
