import type { ReactNode } from 'react'
import { TabTabMark } from '../../app/TabTabMark'
import './auth.css'

export function AuthLayout({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-brand">
          <TabTabMark size={20} /> TabTab
        </div>
        <h1 id="auth-title">{title}</h1>
        {intro ? <p>{intro}</p> : null}
        {children}
      </section>
    </main>
  )
}
