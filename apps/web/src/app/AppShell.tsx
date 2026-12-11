import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import { Eye } from 'lucide-react'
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
import { StarterTour } from '../features/tour/StarterTour'
import { useOverlays } from './overlays'
import { useHotkeys } from './useHotkeys'
import { useRouteDocumentTitle } from './useDocumentTitle'
import { useBrowserNotify } from './browserNotify'
import { useLiveEvents } from '../data/live'


/** Üç sabit çerçeve (üst çubuk, sol menü, durum çubuğu) + içerik + genel katmanlar. */
export function AppShell() {
  const { sideCollapsed, mobSideOpen, closeMobSide } = useOverlays()
  const customerView = useCustomerView()
  useScopeSync()
  useRouteDocumentTitle()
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
      <CommandHost />
      <NotificationHost />
      <StarterTour />
    </>
  )
}
