import type { ReactNode } from 'react'
import { TabTabMark } from './TabTabMark'
import './logo.css'

export interface TabTabLogoProps {
  size?: number
  animate?: boolean
  busy?: boolean
  showWord?: boolean
  wordClassName?: string
  children?: ReactNode
}

/** İşaret + görünür `TabTab` yazısı; ad ekran okuyucuya bir kez çıkar (işaret aria-hidden). `children` yazıdan sonra gelir. */
export function TabTabLogo({ size = 24, animate = false, busy = false, showWord = true, wordClassName, children }: TabTabLogoProps) {
  const word = ['logo-word', wordClassName].filter(Boolean).join(' ')
  return (
    <span className="logo-lockup">
      <TabTabMark size={size} animate={animate} busy={busy} />
      {showWord ? <span className={word}>TabTab</span> : null}
      {children}
    </span>
  )
}
