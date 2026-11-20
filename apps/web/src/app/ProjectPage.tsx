import { lazy, Suspense, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Button, Card, ProjectBadge, TabPanel, Tabs } from '../ui'
import { ProjectInfoCard } from '../features/dashboard/ProjectInfo'
import { PROJECT_STATUS, useProjectStats } from '../features/dashboard/mocks'
import { useOverlays } from './overlays'
import { useProject } from '../data'
import { lazyPage } from './lazyPage'

// Git sekmesi api-contract (zod) ister: ana pakete girmez, ilk açılışta yüklenir (zodConfig önce çalışmış olur; CSP/Trusted Types).
const GitTab = lazy(() => import('../features/git/GitTab').then((m) => ({ default: m.GitTab })))
const OverviewPage = lazyPage(() => import('../features/dashboard/OverviewPage').then((m) => ({ default: m.OverviewPage })))
const ExportProjectDialog = lazy(() => import('../features/transfer/ExportProjectDialog').then((m) => ({ default: m.ExportProjectDialog })))
const GoalPage = lazyPage(() => import('../features/dashboard/GoalPage').then((m) => ({ default: m.GoalPage })))

const TABS = [
  { id: 'ozet', label: 'Özet' },
  { id: 'amac', label: 'Amaç' },
  { id: 'git', label: 'Git' },
  { id: 'ayarlar', label: 'Ayarlar' },
]

/** /projeler/:projectId: tek proje sayfası. Sekmeler `?t=ozet|amac|git|ayarlar`; Özet ve Amaç ekranları features/dashboard'dan gelir. */
export function ProjectPage({ notFound }: { notFound: React.ReactNode }) {
  const { projectId = '' } = useParams()
  const project = useProject(projectId)
  const [params, setParams] = useSearchParams()
  const { openProjectForm } = useOverlays()
  const [exporting, setExporting] = useState(false)
  const list = useMemo(() => (project ? [project] : []), [project])
  const stats = useProjectStats(list)
  if (!project) return <>{notFound}</>
  const raw = params.get('t')
  const tab = TABS.some((t) => t.id === raw) ? (raw as string) : 'ozet'
  const setTab = (id: string) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev)
      if (id === 'ozet') p.delete('t')
      else p.set('t', id)
      return p
    })

  return (
    <>
      <div className="row u-margin-bottom-12_gap-12">
        <ProjectBadge short={project.short} color={project.color} logo={project.logo} />
        <b>{project.title}</b>
        <Link to="/projeler" className="subtle small">
          Tüm projeler
        </Link>
        <Button size="sm" variant="subtle" onClick={() => setExporting(true)}>
          Projeyi dışa aktar
        </Button>
      </div>
      <Tabs aria-label="Proje bölümleri" idPrefix="proje" items={TABS} value={tab} onChange={setTab} />
      <TabPanel idPrefix="proje" id="ozet" value={tab}>
        <div className="u-margin-bottom-16">
          <ProjectInfoCard p={project} stats={stats[project.id]} onEdit={() => openProjectForm(project.id)} />
        </div>
        <OverviewPage />
      </TabPanel>
      <TabPanel idPrefix="proje" id="amac" value={tab}>
        <GoalPage />
      </TabPanel>
      <TabPanel idPrefix="proje" id="git" value={tab}>
        <Suspense fallback={<p role="status" className="subtle">Yükleniyor…</p>}>
          <GitTab projectId={project.id} />
        </Suspense>
      </TabPanel>
      <TabPanel idPrefix="proje" id="ayarlar" value={tab}>
        <Card>
          <h1 className="u-font-size-20_margin-0-0-8">Ayarlar</h1>
          <p className="subtle">{project.description}</p>
          <p>
            <b>Kısa kod:</b> {project.key}
            <br />
            <b>Depo:</b> {project.repo || '-'}
            <br />
            <b>Durum:</b> {PROJECT_STATUS[project.status]}
          </p>
          <div className="row u-margin-bottom-12_gap-12">
            <Button onClick={() => openProjectForm(project.id)}>Proje bilgilerini düzenle</Button>
            <Button variant="subtle" onClick={() => setExporting(true)}>Projeyi dışa aktar</Button>
          </div>
          <p className="subtlest small">Ad, logo, renk, müşteri, tarihler, ajanlar, etiketler ve bağlantılar düzenlenebilir. İş akışı durumları sonraki sürümde.</p>
        </Card>
      </TabPanel>
      {exporting && (
        <Suspense fallback={null}>
          <ExportProjectDialog open onClose={() => setExporting(false)} project={{ id: project.id, code: project.key, title: project.title }} />
        </Suspense>
      )}
    </>
  )
}
