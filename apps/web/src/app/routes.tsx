import { Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { EmptyState, PageHeader } from '../ui'
import { useProject } from '../data'
import { DATA_SOURCE } from '../repo'
import { AppShell } from './AppShell'
import { lazyPage } from './lazyPage'
import { LEGACY_SECTIONS } from './nav'
import { ProjectPage } from './ProjectPage'

/* Ekranlar features/<x>/ içindedir; sahipleri kendi klasörlerinde değiştirir. Her sayfa ayrı parça olarak yüklenir. */
const WaitingPage = lazyPage(() => import('../features/dashboard/WaitingPage').then((m) => ({ default: m.WaitingPage })))
const ProjectsPage = lazyPage(() => import('../features/dashboard/ProjectsPage').then((m) => ({ default: m.ProjectsPage })))
const RisksPage = lazyPage(() => import('../features/dashboard/RisksPage').then((m) => ({ default: m.RisksPage })))
const NotificationsPage = lazyPage(() => import('../features/dashboard/NotificationsPage').then((m) => ({ default: m.NotificationsPage })))
const SettingsPage = lazyPage(() => import('../features/dashboard/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const QuestionsListPage = lazyPage(() => import('../features/questions/QuestionsListPage').then((m) => ({ default: m.QuestionsListPage })))
const QuestionDetailPage = lazyPage(() => import('../features/questions/QuestionDetailPage').then((m) => ({ default: m.QuestionDetailPage })))
const QuestionRoundPage = lazyPage(() => import('../features/questions/QuestionRoundPage').then((m) => ({ default: m.QuestionRoundPage })))
const DecisionsListPage = lazyPage(() => import('../features/questions/DecisionsListPage').then((m) => ({ default: m.DecisionsListPage })))
const DecisionDetailPage = lazyPage(() => import('../features/questions/DecisionDetailPage').then((m) => ({ default: m.DecisionDetailPage })))
const RequirementsPage = lazyPage(() => import('../features/questions/RequirementsPage').then((m) => ({ default: m.RequirementsPage })))
const SpecsListPage = lazyPage(() => import('../features/specs/SpecsListPage').then((m) => ({ default: m.SpecsListPage })))
const SpecDetailPage = lazyPage(() => import('../features/specs/SpecDetailPage').then((m) => ({ default: m.SpecDetailPage })))
const ApprovalsPage = lazyPage(() => import('../features/specs/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })))
const DocsListPage = lazyPage(() => import('../features/specs/DocsListPage').then((m) => ({ default: m.DocsListPage })))
const DocDetailPage = lazyPage(() => import('../features/specs/DocDetailPage').then((m) => ({ default: m.DocDetailPage })))
const ReportsPage = lazyPage(() => import('../features/specs/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const PlanPage = lazyPage(() => import('../features/work/PlanPage').then((m) => ({ default: m.PlanPage })))
const AgentsPage = lazyPage(() => import('../features/work/AgentsPage').then((m) => ({ default: m.AgentsPage })))
const AgentsHttpPage = lazyPage(() => import('../features/work/AgentsHttpPage').then((m) => ({ default: m.AgentsHttpPage })))
const DeliveriesPage = lazyPage(() => import('../features/work/DeliveriesPage').then((m) => ({ default: m.DeliveriesPage })))
const HttpChatPage = lazyPage(() => import('../features/chat/HttpChatPage').then((m) => ({ default: m.HttpChatPage })))
const ChatPage = lazyPage(() => import('../features/chat/ChatPage').then((m) => ({ default: m.ChatPage })))
const DocsHttpPage = lazyPage(() => import('../features/b3/DocsHttpPage').then((m) => ({ default: m.DocsHttpPage })))
const ArchitectureHttpPage = lazyPage(() => import('../features/b3/ArchitectureHttpPage').then((m) => ({ default: m.ArchitectureHttpPage })))
const ArchitecturePage = lazyPage(() => import('../features/chat/ArchitecturePage').then((m) => ({ default: m.ArchitecturePage })))
const IssuesPage = lazyPage(() => import('../features/issues/IssuesPage').then((m) => ({ default: m.IssuesPage })))
const IssueDetailPage = lazyPage(() => import('../features/issues/IssueDetailPage').then((m) => ({ default: m.IssueDetailPage })))
const CyclesPage = lazyPage(() => import('../features/issues/CyclesPage').then((m) => ({ default: m.CyclesPage })))
const ModulesPage = lazyPage(() => import('../features/issues/ModulesPage').then((m) => ({ default: m.ModulesPage })))
const HelpPage = lazyPage(() => import('../features/help/HelpPage').then((m) => ({ default: m.HelpPage })))
const SearchPage = lazyPage(() => import('../features/search/SearchPage').then((m) => ({ default: m.SearchPage })))
const DecisionTimelinePage = lazyPage(() => import('../features/insight/TimelinePage').then((m) => ({ default: m.DecisionTimelinePage })))
const DigestPage = lazyPage(() => import('../features/digest/DigestPage').then((m) => ({ default: m.DigestPage })))
const AgentScorecardPage = lazyPage(() => import('../features/insight/ScorecardPage').then((m) => ({ default: m.AgentScorecardPage })))
const GlossaryPage = lazyPage(() => import('../features/glossary/GlossaryPage').then((m) => ({ default: m.GlossaryPage })))
const KitPage = lazyPage(() => import('../kit/KitPage').then((m) => ({ default: m.KitPage })))

export function NotFoundPage({ what = 'Sayfa' }: { what?: string }) {
  return (
    <>
      <PageHeader title={`${what} bulunamadı`} />
      <EmptyState
        title={`${what} bulunamadı`}
        description="Adres yanlış olabilir ya da kayıt silinmiş olabilir."
        action={
          <Link className="btn" to="/">
            Sizi bekleyenlere dön
          </Link>
        }
      />
    </>
  )
}

/**
 * Eski `/p/:projectId/<bölüm>[/:id]` adresi yeni adrese yönlenir:
 * `/<bölüm>[/:id]?p=<projectId>`; özet ve amaç proje sayfasına gider (`/projeler/:projectId[?t=amac]`). Mevcut sorgu parametreleri korunur.
 */
function LegacyProjectRedirect() {
  const { projectId = '', '*': rest = '' } = useParams()
  const { search } = useLocation()
  const exists = useProject(projectId) !== undefined
  if (!exists) return <NotFoundPage what="Proje" />
  const [section = '', ...tail] = rest.split('/').filter(Boolean)
  const params = new URLSearchParams(search)
  if (section === '' || section === 'ozet' || section === 'amac') {
    if (section === 'amac') params.set('t', 'amac')
    const q = params.toString()
    return <Navigate replace to={`/projeler/${projectId}${q ? `?${q}` : ''}`} />
  }
  if (!LEGACY_SECTIONS.includes(section)) return <NotFoundPage />
  params.set('p', projectId)
  return <Navigate replace to={`/${[section, ...tail].join('/')}?${params.toString()}`} />
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<WaitingPage />} />
        <Route path="isler" element={<IssuesPage />} />
        <Route path="isler/cycle" element={<CyclesPage />} />
        <Route path="isler/moduller" element={<ModulesPage />} />
        <Route path="isler/:id" element={<IssueDetailPage />} />
        <Route path="plan" element={<PlanPage />} />
        <Route path="ajanlar" element={DATA_SOURCE === 'http' ? <AgentsHttpPage /> : <AgentsPage />} />
        <Route path="ajanlar/karne" element={<AgentScorecardPage />} />
        <Route path="sohbet" element={DATA_SOURCE === 'http' ? <HttpChatPage /> : <ChatPage />} />
        <Route path="sorular" element={<QuestionsListPage />} />
        <Route path="sorular/tur/:roundId" element={<QuestionRoundPage />} />
        <Route path="sorular/:id" element={<QuestionDetailPage />} />
        <Route path="kararlar" element={<DecisionsListPage />} />
        <Route path="kararlar/zaman" element={<DecisionTimelinePage />} />
        <Route path="kararlar/:id" element={<DecisionDetailPage />} />
        <Route path="specler" element={<SpecsListPage />} />
        <Route path="specler/:id" element={<SpecDetailPage />} />
        <Route path="belgeler" element={DATA_SOURCE === 'http' ? <DocsHttpPage /> : <DocsListPage />} />
        <Route path="belgeler/:id" element={DATA_SOURCE === 'http' ? <DocsHttpPage /> : <DocDetailPage />} />
        <Route path="mimari" element={DATA_SOURCE === 'http' ? <ArchitectureHttpPage /> : <ArchitecturePage />} />
        <Route path="raporlar" element={<ReportsPage />} />
        <Route path="raporlar/haftalik/:id" element={<DigestPage />} />
        <Route path="sozluk" element={<GlossaryPage />} />
        <Route path="isterler" element={<RequirementsPage />} />
        <Route path="teslimler" element={<DeliveriesPage />} />
        <Route path="riskler" element={<RisksPage />} />
        <Route path="ara" element={<SearchPage />} />
        <Route path="projeler" element={<ProjectsPage />} />
        <Route path="projeler/:projectId" element={<ProjectPage notFound={<NotFoundPage what="Proje" />} />} />
        <Route path="onaylar" element={<ApprovalsPage />} />
        <Route path="bildirimler" element={<NotificationsPage />} />
        <Route path="ayarlar" element={<SettingsPage />} />
        <Route path="ayarlar/guvenlik" element={<Navigate to="/ayarlar?t=guvenlik" replace />} />
        <Route path="p/:projectId/*" element={<LegacyProjectRedirect />} />
        <Route path="yardim" element={<HelpPage />} />
        <Route path="yardim/:slug" element={<HelpPage />} />
        <Route path="_kit" element={<KitPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
