import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { TabTabMark } from '../../app/TabTabMark'
import { THEME_LABEL, usePreferences, type Theme } from '../../app/preferences'
import { Segmented } from '../../ui'
import './setup.css'

/** Ortak sayfa kabuğu: kaydırılabilir tam yükseklik, marka, tema anahtarı. `body` taşmayı gizlediği için kaydırma burada. */
export function SetupPage({ children, back }: { children: ReactNode; back?: { to: string; label: string } }) {
  const { theme, setTheme } = usePreferences()
  return (
    <div className="sw-page">
      <header className="sw-top">
        <div className="sw-brand"><TabTabMark size={20} /> TabTab <span className="subtle">Kurulum</span></div>
        {back && <Link className="sw-back" to={back.to}><ArrowLeft size={14} aria-hidden="true" /> {back.label}</Link>}
        <span className="sw-spacer" />
        <Segmented<Theme> aria-label="Tema" value={theme} onChange={setTheme} options={(['light', 'system', 'dark'] as Theme[]).map((v) => ({ value: v, label: THEME_LABEL[v] }))} />
      </header>
      <main className="sw-main">{children}</main>
    </div>
  )
}
