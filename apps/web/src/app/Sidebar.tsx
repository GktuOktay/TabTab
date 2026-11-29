import { useId } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { CircleHelp, LayoutDashboard, Settings } from 'lucide-react'
import { CountBadge, CustomerViewToggle, ScopePicker, cx } from '../ui'
import { useActions, useAllProjects, useCounts, useAwaitingSpecs, useCustomerView, useQuestions } from '../data'
import { DATA_SOURCE } from '../repo'
import { useScope, useScopedTo } from '../mocks/scope'
import { useOverlays } from './overlays'
import { NAV_GROUPS } from './nav'

function Group({ id: gid, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <div className="grp-wrap" role="group" aria-labelledby={id} data-tour={`nav-${gid}`}>
      <div className="grp" id={id}>{title}</div>
      <div className="grp-items">{children}</div>
    </div>
  )
}

/** Soru rozeti: http'de sunucu sayacı (`/counters`, tüm soruları çekmez); mock'ta store'dan. */
function useQuestionBadgeHttp(): number {
  return useCounts().questions
}
function useQuestionBadgeMock(): number {
  const scope = useScope()
  const questions = useQuestions().data
  return questions.filter((q) => scope.ids.includes(q.projectId) && q.status === 'open').length
}
const useQuestionBadge: () => number = DATA_SOURCE === 'http' ? useQuestionBadgeHttp : useQuestionBadgeMock

/** Sol menü: kapsam seçici (üstte ayrı satır), "Pano" bağlantısı, Çalışma/Bilgi/Müşteri grupları (başlıklar sabit, girinti yok), altta tek "Projeler" bağlantısı, müşteri görünümü ve ayarlar. */
export function Sidebar() {
  const scope = useScope()
  const scoped = useScopedTo()
  const projects = useAllProjects().data
  const openQuestions = useQuestionBadge()
  const awaitingSpecs = useAwaitingSpecs(scope.ids, scope.scope)
  const customerView = useCustomerView()
  const { setCustomerView } = useActions()
  const { closeMobSide, mobSideOpen } = useOverlays()
  const loc = useLocation()
  // `/isler` ve `/isler?v=kanban` aynı yolu paylaşır: etkinlik görünüm anahtarına bakar.
  const kanbanOn = new URLSearchParams(loc.search).get('v')?.toLowerCase() === 'kanban'
  const navOn = (to: string, isActive: boolean) => (to === '/isler?v=kanban' ? isActive && kanbanOn : to === '/isler' ? isActive && !kanbanOn : isActive)

  const projectsItem = NAV_GROUPS.find((g) => g.id === 'projeler')?.items[0]
  const itemCount: Record<string, { n: number }> = { questions: { n: openQuestions }, specs: { n: awaitingSpecs } }

  return (
    <>
      {mobSideOpen && <div className="side-scrim" onClick={closeMobSide} aria-hidden="true" />}
      <nav className="side" id="sidebar" aria-label="Ana menü" onClick={(e) => { if ((e.target as HTMLElement).closest('a,button.nav')) closeMobSide() }}>
        <div className="side-scope" data-tour="scope">
          <ScopePicker className="scope-wrap" projects={projects} value={scope.scope} onChange={scope.setScope} />
        </div>
        <NavLink to={scoped('/')} end className={({ isActive }) => cx('nav', isActive && 'on')} title="Pano" data-tour="nav-pano">
          <LayoutDashboard className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="txt">Pano</span>
        </NavLink>
        {NAV_GROUPS.filter((g) => g.id !== 'projeler').map((g) => (
          <Group key={g.id} id={g.id} title={g.title}>
            {g.items.map(({ to, label, icon: Icon, count }) => (
              <NavLink key={to} to={scoped(to)} className={({ isActive }) => cx('nav', navOn(to, isActive) && 'on')} title={label}>
                <Icon className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
                <span className="txt">{label}</span>
                {count && <CountBadge value={itemCount[count].n} tone="n" />}
              </NavLink>
            ))}
          </Group>
        ))}
        <div className="side-bottom">
          {projectsItem && (
            <NavLink to={scoped(projectsItem.to)} className={({ isActive }) => cx('nav', isActive && 'on')} title={projectsItem.label}>
              <projectsItem.icon className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className="txt">{projectsItem.label}</span>
            </NavLink>
          )}
        <div className="side-foot" data-tour="nav-foot">
          <CustomerViewToggle checked={customerView} onChange={setCustomerView} />
          <NavLink to="/ayarlar" className={({ isActive }) => cx('nav', isActive && 'on')} title="Ayarlar">
            <Settings className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="txt">Ayarlar</span>
          </NavLink>
          <NavLink to="/yardim" className={({ isActive }) => cx('nav', isActive && 'on')} title="Yardım">
            <CircleHelp className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="txt">Yardım</span>
          </NavLink>
        </div>
        </div>
      </nav>
    </>
  )
}
