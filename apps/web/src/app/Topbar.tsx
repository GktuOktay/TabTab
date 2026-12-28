import { Link, useNavigate } from 'react-router-dom'
import { Bell, Compass, CircleHelp, ClipboardList, LogOut, Monitor, Moon, PanelLeft, Search, Settings, ShieldCheck, Sun, type LucideIcon } from 'lucide-react'
import { Avatar, CountBadge, Menu, ScopePicker, Tooltip, cx, pushFlag, useFlagStore, type CountTone, type MenuItem } from '../ui'
import { useAllProjects, useCounts, useSession } from '../data'
import { DATA_SOURCE } from '../repo'
import { useScope, useScopedTo } from '../mocks/scope'
import { THEME_LABEL, THEME_NEXT, usePreferences, type Theme } from './preferences'
import { useOverlays } from './overlays'
import { TabTabLogo } from './TabTabLogo'
import { useTour } from '../features/tour/tourStore'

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
  const { toggleSide, setPalette, openNotifications } = useOverlays()
  const ring = useFlagStore((s) => s.ringTick)
  const go = (p: string) => () => navigate(p)
  const startTour = useTour((s) => s.start)

  const logout = async () => {
    const r = await session.logout()
    if (r.ok) navigate('/giris')
    else pushFlag({ channel: 'hata', title: 'İşlem reddedildi', description: r.reason })
  }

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
    { id: 'tour', label: 'Başlangıç turunu başlat', icon: Compass, onSelect: startTour },
    ...(DATA_SOURCE === 'http' ? ([{ type: 'separator', id: 's3' }, { id: 'logout', label: 'Çıkış yap', icon: LogOut, onSelect: () => void logout() }] as MenuItem[]) : []),
  ]

  return (
    <header className="topbar" data-tour="topbar">
      <Tooltip label="Menüyü daralt  [">
        <button type="button" className="ibtn" aria-label="Menüyü daralt" onClick={toggleSide}>
          <PanelLeft className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </Tooltip>
      <Link className="logo hide-xs" to="/" aria-label="TabTab ana sayfa">
        <TabTabLogo size={24} wordClassName="hide-m" />
      </Link>
      <div className="tb-scope" data-tour="scope">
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
              <Avatar label="CEO" color="var(--brand)" />
            </button>
          )}
        />
      </div>
    </header>
  )
}

