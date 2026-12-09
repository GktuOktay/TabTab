import type { ReactNode } from 'react'
import { TabTabMark } from '../../app/TabTabMark'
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
}

export function AuthLayout({ title, intro, children, art = false, enter = false }: AuthLayoutProps) {
  useDocumentTitle(title)
  const shell = ['auth-shell', art && 'has-art', enter && 'auth-enter'].filter(Boolean).join(' ')
  return (
    <main className="auth-page">
      <div className={shell}>
        {art ? (
          <div className="auth-art" aria-hidden="true">
            <AuthArt />
          </div>
        ) : null}
        <section className="auth-card" aria-labelledby="auth-title">
          <div className="auth-brand">
            <TabTabMark size={20} /> TabTab
          </div>
          <h1 id="auth-title">{title}</h1>
          {intro ? <p>{intro}</p> : null}
          {children}
        </section>
      </div>
    </main>
  )
}
