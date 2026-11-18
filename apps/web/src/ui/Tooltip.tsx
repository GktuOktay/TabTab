import type { ReactNode } from 'react'

/** Üzerine gelince / odakta kısa ipucu. Çocuğun kendi erişilebilir adı olmalıdır (ipucu ek bilgidir). */
export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="tip u-display-inline-flex" data-tip={label}>
      {children}
    </span>
  )
}
