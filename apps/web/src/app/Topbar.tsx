import { Link, useNavigate } from 'react-router-dom'
import { Bell, CircleHelp, ClipboardList, FileText, FolderKanban, PanelLeft, Plus, Search, Settings, ShieldCheck, Sparkles, SquareCheck, Network, User, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Avatar, Button, CountBadge, Menu, ScopePicker, Segmented, Tooltip, useFlagStore, type CountTone, type MenuItem } from '../ui'
import { useStore } from '../mocks/store'
import { useCounts } from '../mocks/selectors'
import { useScope, useScopedTo } from '../mocks/scope'
import { MOTION_LABEL, THEME_LABEL, usePreferences, type Motion, type Theme } from './preferences'
import { useOverlays } from './overlays'
import { TabTabMark } from './TabTabMark'

function CounterButton({ label, count, tone, icon: Icon, onClick, ring }: { label: string; count: number; tone: CountTone; icon: LucideIcon; onClick: () => void; ring?: number }) {
  return (
    <Tooltip label={label}>
      <button type="button" className="ibtn" aria-label={count > 0 ? `${label}, ${count} açık` : label} onClick={onClick}>
        <span key={ring} className={ring ? 'ring' : undefined} style={{ display: 'inline-flex' }}>
          <Icon className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <CountBadge value={count} tone={tone} />
      </button>
    </Tooltip>
  )
}

export function Topbar() {
  const navigate = useNavigate()
  const counts = useCounts()
  const projects = useStore((s) => s.projects)
  const scope = useScope()
  const scoped = useScopedTo()
  const { toggleSide, setPalette, openNotifications, openQuick, openProjectForm } = useOverlays()
  const theme = usePreferences((s) => s.theme)
  const motion = usePreferences((s) => s.motion)
  const setTheme = usePreferences((s) => s.setTheme)
  const setMotion = usePreferences((s) => s.setMotion)
  const ring = useFlagStore((s) => s.ringTick)
  const go = (p: string) => () => navigate(p)

  const createItems: MenuItem[] = [
    { id: 'quick', label: 'Hızlı istek', icon: Sparkles, hint: <><kbd>Tab</kbd><kbd>Tab</kbd></>, onSelect: () => openQuick() },
    { type: 'separator', id: 's' },
    { id: 'project', label: 'Proje', icon: FolderKanban, onSelect: () => openProjectForm() },
    { id: 'task', label: 'İş', icon: SquareCheck, onSelect: go(scoped('/isler')) },
    { id: 'doc', label: 'Belge', icon: FileText, onSelect: go(scoped('/belgeler')) },
    { id: 'diagram', label: 'Diyagram', icon: Network, onSelect: go(scoped('/mimari')) },
    { id: 'req', label: 'Müşteri isteri', icon: User, onSelect: go(scoped('/isterler')) },
    { id: 'risk', label: 'Risk', icon: TriangleAlert, onSelect: go(scoped('/riskler')) },
  ]
  const accountItems: MenuItem[] = [
    { type: 'custom', id: 'who', render: () => (
      <div style={{ padding: '8px 12px' }}>
        <b>CEO</b>
        <div className="subtlest small">Yerel kurulum · tek kullanıcı</div>
      </div>
    ) },
    { type: 'separator', id: 's1' },
    { id: 'notif', label: 'Bildirim ayarları', icon: Bell, onSelect: go('/ayarlar') },
    { type: 'header', id: 'th', label: 'Tema' },
    { type: 'custom', id: 'theme', render: () => (
      <div style={{ padding: '0 12px 8px' }}>
        <Segmented<Theme> aria-label="Tema" value={theme} onChange={setTheme} options={(['light', 'system', 'dark'] as Theme[]).map((t) => ({ value: t, label: THEME_LABEL[t] }))} />
      </div>
    ) },
    { type: 'header', id: 'mh', label: 'Hareket' },
    { type: 'custom', id: 'motion', render: () => (
      <div style={{ padding: '0 12px 8px' }}>
        <Segmented<Motion> aria-label="Hareket seviyesi" value={motion} onChange={setMotion} options={(['full', 'reduced', 'off'] as Motion[]).map((m) => ({ value: m, label: MOTION_LABEL[m] }))} />
      </div>
    ) },
    { type: 'separator', id: 's2' },
    { id: 'settings', label: 'Ayarlar', icon: Settings, onSelect: go('/ayarlar') },
  ]

  return (
    <header className="topbar">
      <Tooltip label="Menüyü daralt  [">
        <button type="button" className="ibtn" aria-label="Menüyü daralt" onClick={toggleSide}>
          <PanelLeft className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </Tooltip>
      <Link className="logo" to="/" aria-label="TabTab ana sayfa">
        <span className="tile">
          <TabTabMark />
        </span>
        <span className="hide-m">TabTab</span>
      </Link>
      <div className="tb-scope">
        <ScopePicker compact projects={projects} value={scope.scope} onChange={scope.setScope} />
      </div>
      <button type="button" className="gsearch" onClick={() => setPalette(true)} aria-label="Komut paleti: ara, git ya da komut çalıştır" aria-keyshortcuts="Meta+K Control+K">
        <Search className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
        <span className="txt">Ara, git ya da komut çalıştır…</span>
        <span className="k" aria-hidden="true">
          <kbd>⌘</kbd>
          <kbd>K</kbd>
        </span>
      </button>
      <Menu
        label="Oluştur"
        align="right"
        items={createItems}
        trigger={(p) => (
          <Button variant="primary" aria-label="Oluştur" {...p}>
            <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="hide-m">Oluştur</span>
          </Button>
        )}
      />
      <div className="tb-right">
        <CounterButton label="Sorular" count={counts.questions} tone="q" icon={CircleHelp} onClick={() => openNotifications('soru')} />
        <CounterButton label="Onaylar" count={counts.approvals} tone="w" icon={ShieldCheck} onClick={() => openNotifications('onay')} />
        <CounterButton label="Beklenenler" count={counts.expectations} tone="e" icon={ClipboardList} onClick={go(scoped('/'))} />
        <CounterButton label="Bildirimler" count={counts.notifications} tone="e" icon={Bell} onClick={() => openNotifications('bildirim')} ring={ring} />
        <Menu
          label="Hesap"
          align="right"
          width={260}
          items={accountItems}
          trigger={(p) => (
            <button type="button" className="ibtn" aria-label="Hesap" {...p}>
              <Avatar label="CEO" color="#0C66E4" />
            </button>
          )}
        />
      </div>
    </header>
  )
}

