import type { ReactNode } from 'react'

/** Üzerine gelince / odakta kısa ipucu. Çocuğun kendi erişilebilir adı olmalıdır (ipucu ek bilgidir). */
export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="tip" data-tip={label} style={{ display: 'inline-flex' }}>
      {children}
    </span>
  )
}
