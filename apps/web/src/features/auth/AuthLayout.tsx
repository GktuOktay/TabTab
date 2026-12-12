import type { ReactNode } from 'react'
import { TabTabLogo } from '../../app/TabTabLogo'
import { useDocumentTitle } from '../../app/useDocumentTitle'
import { AuthArt } from './AuthArt'
import './auth.css'

interface AuthLayoutProps {
  title: string
  intro?: string
  children: ReactNode
  /** Marka çizimi paneli (yalnız /giris). */
  art?: boolean
  /** Açılış animasyonu (yalnız /giris). */
  enter?: boolean
  /** Yükleniyor durumu: işaret sürekli hareket eder (yalnız AuthGate yükleniyor dalı). */
  busy?: boolean
}

export function AuthLayout({ title, intro, children, art = false, enter = false, busy = false }: AuthLayoutProps) {
  useDocumentTitle(title)
  const shell = ['auth-shell', art && 'has-art', enter && 'auth-enter'].filter(Boolean).join(' ')
  return (
    <main className="auth-page">
      <div className={shell}>
        {art ? (
          <div className="auth-art" aria-hidden="true">
            <AuthArt enter={enter} />
          </div>
        ) : null}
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
