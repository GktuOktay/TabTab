import { useId } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Bell, CircleHelp, ClipboardList, Inbox, Settings, ShieldCheck } from 'lucide-react'
import { CountBadge, CustomerViewToggle, ScopePicker, cx, type CountTone } from '../ui'
import { useActions, useAllProjects, useCounts, useCustomerView, useQuestions, useSpecs } from '../data'
import { useScope, useScopedTo } from '../mocks/scope'
import { useOverlays } from './overlays'
import { NAV_GROUPS } from './nav'

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <div className="grp-wrap" role="group" aria-labelledby={id}>
      <div className="grp" id={id}>{title}</div>
      <div className="grp-items">{children}</div>
    </div>
  )
}

function ActionItem({ label, icon: Icon, count, tone, onClick }: { label: string; icon: typeof Bell; count: number; tone: CountTone; onClick: () => void }) {
  return (
    <button type="button" className="nav" title={label} onClick={onClick}>
      <Icon className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
      <span className="txt">{label}</span>
      <CountBadge value={count} tone={tone} />
    </button>
  )
}

/** Sol menü: kapsam seçici (üstte ayrı satır), "Sizi bekleyenler" kartı, Çalışma/Bilgi/Müşteri grupları (başlıklar sabit, girinti yok), altta tek "Projeler" bağlantısı, müşteri görünümü ve ayarlar. */
export function Sidebar() {
  const counts = useCounts()
  const navigate = useNavigate()
  const scope = useScope()
  const scoped = useScopedTo()
  const projects = useAllProjects().data
  const questions = useQuestions().data
  const specs = useSpecs().data
  const openQuestions = questions.filter((q) => scope.ids.includes(q.projectId) && q.status === 'open').length
  const awaitingSpecs = specs.filter((x) => scope.ids.includes(x.projectId) && x.status === 'awaiting_signature').length
  const customerView = useCustomerView()
  const { setCustomerView } = useActions()
  const { openNotifications, closeMobSide, mobSideOpen } = useOverlays()

  const projectsItem = NAV_GROUPS.find((g) => g.id === 'projeler')?.items[0]
  const itemCount: Record<string, { n: number }> = { questions: { n: openQuestions }, specs: { n: awaitingSpecs } }
  const waiting = counts.questions + counts.approvals + counts.expectations

  return (
    <>
      {mobSideOpen && <div className="side-scrim" onClick={closeMobSide} aria-hidden="true" />}
      <nav className="side" id="sidebar" aria-label="Ana menü" onClick={(e) => { if ((e.target as HTMLElement).closest('a,button.nav')) closeMobSide() }}>
        <div className="side-scope">
          <ScopePicker className="scope-wrap" projects={projects} value={scope.scope} onChange={scope.setScope} />
        </div>
        <section className="side-wait" aria-label="Sizi bekleyenler">
          <NavLink to={scoped('/')} end className={({ isActive }) => cx('nav', 'nav-head', isActive && 'on')} title="Sizi bekleyenler">
            <Inbox className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="txt">Sizi bekleyenler</span>
            <CountBadge value={waiting} tone="n" />
          </NavLink>
          <ActionItem label="Sorular" icon={CircleHelp} count={counts.questions} tone="q" onClick={() => openNotifications('soru')} />
          <ActionItem label="Onaylar" icon={ShieldCheck} count={counts.approvals} tone="w" onClick={() => openNotifications('onay')} />
          <ActionItem label="Beklenenler" icon={ClipboardList} count={counts.expectations} tone="e" onClick={() => navigate(scoped('/'))} />
          <ActionItem label="Bildirimler" icon={Bell} count={counts.notifications} tone="n" onClick={() => openNotifications('bildirim')} />
        </section>
        {NAV_GROUPS.filter((g) => g.id !== 'projeler').map((g) => (
          <Group key={g.id} title={g.title}>
            {g.items.map(({ to, label, icon: Icon, count }) => (
              <NavLink key={to} to={scoped(to)} className={({ isActive }) => cx('nav', isActive && 'on')} title={label}>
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
        <div className="side-foot">
          <CustomerViewToggle checked={customerView} onChange={setCustomerView} />
          <NavLink to="/ayarlar" className={({ isActive }) => cx('nav', isActive && 'on')} title="Ayarlar">
            <Settings className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="txt">Ayarlar</span>
          </NavLink>
        </div>
        </div>
      </nav>
    </>
  )
}
