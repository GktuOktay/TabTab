import { cx } from '../ui/cx'

/** Çizgi logo (/giris): iki ⇥ oku + `TabTab` yazısı. Kutulu `TabTabMark`/`TabTabLogo` değildir; renkler auth.css'te. */
export function TabTabLineLogo({ className }: { className?: string }) {
  return (
    <span className={cx('ll-lockup', className)}>
      <svg className="ll-mark" width={22} height={22} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path className="ll-a1" d="M3 7H12M8.8 3.8L12 7L8.8 10.2M16 3.8V10.2" />
        <path className="ll-a2" d="M8 17H17M13.8 13.8L17 17L13.8 20.2M21 13.8V20.2" />
      </svg>
      <span className="ll-word">TabTab</span>
    </span>
  )
}
