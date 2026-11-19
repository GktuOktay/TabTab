import { Link, useNavigate } from 'react-router-dom'
import { Bell, CircleHelp, ClipboardList, FileText, FolderKanban, LogOut, Monitor, Moon, PanelLeft, Plus, Search, Settings, ShieldCheck, Sparkles, SquareCheck, Sun, Network, User, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Avatar, Button, CountBadge, Menu, ScopePicker, Tooltip, cx, useFlagStore, type CountTone, type MenuItem } from '../ui'
import { useAllProjects, useCounts, useSession } from '../data'
import { DATA_SOURCE } from '../repo'
import { useScope, useScopedTo } from '../mocks/scope'
import { THEME_LABEL, THEME_NEXT, usePreferences, type Theme } from './preferences'
import { useOverlays } from './overlays'
import { TabTabMark } from './TabTabMark'

function CounterButton({ label, count, tone, icon: Icon, onClick, ring, className }: { label: string; count: number; tone: CountTone; icon: LucideIcon; onClick: () => void; ring?: number; className?: string }) {
  return (
    <Tooltip label={label}>
      <button type="button" className={cx('ibtn', className)} aria-label={count > 0 ? `${label}, ${count} açık` : label} onClick={onClick}>
        <span key={ring} className={cx('u-display-inline-flex', ring ? 'ring' : undefined)}>
          <Icon className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <CountBadge value={count} tone={tone} />
      </button>
    </Tooltip>
  )
}

const THEME_ICON: Record<Theme, LucideIcon> = { light: Sun, dark: Moon, system: Monitor }

/** Tema düğmesi: tıklayınca açık → koyu → sistem döner; ipucu mevcut durumu söyler. */
function ThemeButton() {
  const theme = usePreferences((s) => s.theme)
  const setTheme = usePreferences((s) => s.setTheme)
  const Icon = THEME_ICON[theme]
  const label = `Tema: ${THEME_LABEL[theme]}. Değiştirmek için tıklayın`
  return (
    <Tooltip label={label}>
      <button type="button" className="ibtn" aria-label={label} data-theme-value={theme} onClick={() => setTheme(THEME_NEXT[theme])}>
        <Icon className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </Tooltip>
  )
}

export function Topbar() {
  const navigate = useNavigate()
  const session = useSession()
  const counts = useCounts()
  const projects = useAllProjects().data
  const scope = useScope()
  const scoped = useScopedTo()
  const { toggleSide, setPalette, openNotifications, openQuick, openProjectForm } = useOverlays()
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
      <div className="u-padding-8-12">
        <b>{session.session?.kind === 'ceo' && session.session.username ? session.session.username : 'CEO'}</b>
        <div className="subtlest small">Süper admin · yerel kurulum</div>
      </div>
    ) },
    { type: 'separator', id: 's1' },
    { id: 'notif', label: 'Bildirim ayarları', icon: Bell, onSelect: go('/ayarlar') },
    { type: 'separator', id: 's2' },
    { id: 'settings', label: 'Ayarlar', icon: Settings, onSelect: go('/ayarlar') },
    ...(DATA_SOURCE === 'http' ? ([{ type: 'separator', id: 's3' }, { id: 'logout', label: 'Çıkış yap', icon: LogOut, onSelect: () => void session.logout().then(() => navigate('/giris')) }] as MenuItem[]) : []),
  ]

  return (
    <header className="topbar">
      <Tooltip label="Menüyü daralt  [">
        <button type="button" className="ibtn" aria-label="Menüyü daralt" onClick={toggleSide}>
          <PanelLeft className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </Tooltip>
      <Link className="logo hide-xs" to="/" aria-label="TabTab ana sayfa">
        <span className="tile">
          <TabTabMark />
        </span>
        <span className="hide-m">TabTab</span>
      </Link>
      <div className="tb-scope">
        <ScopePicker compact projects={projects} value={scope.scope} onChange={scope.setScope} />
      </div>
      <button type="button" className="gsearch" onClick={() => setPalette(true)} aria-label="Ara, git ya da komut çalıştır… ⌘K" aria-keyshortcuts="Meta+K Control+K">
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
        <CounterButton label="Beklenenler" count={counts.expectations} tone="e" icon={ClipboardList} onClick={go(scoped('/'))} className="hide-xs" />
        <CounterButton label="Bildirimler" count={counts.notifications} tone="e" icon={Bell} onClick={() => openNotifications('bildirim')} ring={ring} />
        <ThemeButton />
        <Menu
          label="Hesap"
          align="right"
          width={260}
          items={accountItems}
          trigger={(p) => (
            <button type="button" className="ibtn" aria-label="Hesap CEO" {...p}>
              <Avatar label="CEO" color="#0C66E4" />
            </button>
          )}
        />
      </div>
    </header>
  )
}

