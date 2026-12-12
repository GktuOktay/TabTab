import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { TabTabLogo } from '../../app/TabTabLogo'
import { THEME_LABEL, usePreferences, type Theme } from '../../app/preferences'
import { Segmented } from '../../ui'
import './setup.css'

/** Ortak sayfa kabuğu: kaydırılabilir tam yükseklik, marka, tema anahtarı. `body` taşmayı gizlediği için kaydırma burada. */
/** Giriş animasyonu sayfa yüklemesinde yalnız ilk SetupPage bağlanmasında çalışır; adım ve alan gezintisi yeniden oynatmaz. */
let introPlayed = false

export function SetupPage({ children, back, animate = false }: { children: ReactNode; back?: { to: string; label: string }; animate?: boolean }) {
  const { theme, setTheme } = usePreferences()
  const [intro] = useState(() => animate && !introPlayed)
  useEffect(() => {
    introPlayed = true
  }, [])
  return (
    <div className="sw-page">
      <header className="sw-top">
        <TabTabLogo size={28} animate={intro}><span className="subtle">Kurulum</span></TabTabLogo>
        {back && <Link className="sw-back" to={back.to}><ArrowLeft size={14} aria-hidden="true" /> {back.label}</Link>}
        <span className="sw-spacer" />
        <Segmented<Theme> aria-label="Tema" value={theme} onChange={setTheme} options={(['light', 'system', 'dark'] as Theme[]).map((v) => ({ value: v, label: THEME_LABEL[v] }))} />
      </header>
      <main className="sw-main">{children}</main>
    </div>
  )
}
