import type { ReactNode } from 'react'
import { TabTabLineLogo } from '../../app/TabTabLineLogo'
import { TabTabLogo } from '../../app/TabTabLogo'
import { useDocumentTitle } from '../../app/useDocumentTitle'
import { AuthPanel } from './AuthPanel'
import './auth.css'

interface AuthLayoutProps {
  title: string
  intro?: ReactNode
  children: ReactNode
  /** İki sütunlu düzen: solda basamak paneli, sağda form (yalnız /giris). */
  art?: boolean
  /** Açılış animasyonu (yalnız /giris). */
  enter?: boolean
  /** Yükleniyor durumu: işaret sürekli hareket eder (yalnız AuthGate yükleniyor dalı). */
  busy?: boolean
  /** Yan sütunun altlığı (yalnız art). */
  footer?: ReactNode
}

export function AuthLayout({ title, intro, children, art = false, enter = false, busy = false, footer }: AuthLayoutProps) {
  useDocumentTitle(title)
  const shell = ['auth-shell', art && 'has-art', enter && 'auth-enter'].filter(Boolean).join(' ')
  if (art)
    return (
      <main className="auth-page auth-split">
        <div className={shell}>
          <AuthPanel />
          <div className="auth-side">
            <TabTabLineLogo className="auth-side-logo" />
            <div className="auth-center">
              <section className="auth-card" aria-labelledby="auth-title">
                <div className="auth-head">
                  <h1 id="auth-title">{title}</h1>
                  {intro ? <p>{intro}</p> : null}
                </div>
                {children}
              </section>
            </div>
            {footer ? <div className="auth-foot">{footer}</div> : null}
          </div>
        </div>
      </main>
    )
  return (
    <main className="auth-page">
      <div className={shell}>
        <section className="auth-card" aria-labelledby="auth-title">
          <TabTabLogo size={32} animate={enter} busy={busy} />
          <h1 id="auth-title">{title}</h1>
          {intro ? <p>{intro}</p> : null}
          {children}
        </section>
      </div>
    </main>
  )
}
