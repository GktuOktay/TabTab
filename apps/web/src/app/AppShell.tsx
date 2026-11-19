import { Suspense, lazy } from 'react'
import { Outlet } from 'react-router-dom'
import { Eye } from 'lucide-react'
import { TabTour } from './TabTour'
import { FlagHost, Skeleton, cx, useEscape } from '../ui'
import { useCustomerView } from '../data'
import { useScopeSync } from '../mocks/scope'
import { Topbar } from './Topbar'
import { AppBreadcrumb } from './AppBreadcrumb'
import { Sidebar } from './Sidebar'
import { StatusBar } from './StatusBar'
import { NotificationHost } from './NotificationHost'
import { CommandHost } from './CommandHost'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { QuickRequestModal } from './QuickRequestModal'
import { ProjectFormHost } from './ProjectFormHost'
import { DATA_SOURCE } from '../repo'
import { useOverlays } from './overlays'
import { useHotkeys } from './useHotkeys'
import { useBrowserNotify } from './browserNotify'
import { useLiveEvents } from '../data/live'

// Sohbet kutuları api-contract (zod) ister: ana pakete girmez, http modunda tembel yüklenir (zodConfig.ts, CSP/Trusted Types).
const ChatDock = DATA_SOURCE === 'http' ? lazy(() => import('../features/chatdock/ChatDock').then((m) => ({ default: m.ChatDock }))) : null

/** Üç sabit çerçeve (üst çubuk, sol menü, durum çubuğu) + içerik + genel katmanlar. */
export function AppShell() {
  const { sideCollapsed, mobSideOpen, closeMobSide } = useOverlays()
  const customerView = useCustomerView()
  useScopeSync()
  useHotkeys()
  useLiveEvents()
  useBrowserNotify()
  useEscape(mobSideOpen, closeMobSide)

  return (
    <>
      <a className="skip-link" href="#main">
        İçeriğe geç
      </a>
      <Topbar />
      <div className={cx('app', sideCollapsed && 'collapsed', mobSideOpen && 'mob-open')}>
        <Sidebar />
        <main className="main" id="main" tabIndex={-1}>
          <div className="content">
            <AppBreadcrumb />
            {customerView && (
              <div className="cv-banner" role="status">
                <Eye className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
                Müşteri görünümü açık: yalnız müşteriye açık kayıtlar gösterilir.
              </div>
            )}
            <RouteErrorBoundary>
              <Suspense fallback={<Skeleton lines={4} height={20} />}>
                <Outlet />
              </Suspense>
            </RouteErrorBoundary>
          </div>
        </main>
      </div>
      <StatusBar />
      <FlagHost />
      <TabTour />
      <CommandHost />
      <NotificationHost />
      <QuickRequestModal />
      <ProjectFormHost />
      {ChatDock && (
        <Suspense fallback={null}>
          <ChatDock />
        </Suspense>
      )}
    </>
  )
}
