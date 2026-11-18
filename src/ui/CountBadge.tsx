import { useEffect, useRef, useState } from 'react'
import { cx } from './cx'

/** q=soru (turkuaz), w=onay (sarı), n=nötr, e=hata (kırmızı) */
export type CountTone = 'q' | 'w' | 'n' | 'e'

export interface CountBadgeProps {
  value: number
  tone?: CountTone
  /** 0 iken gizle (varsayılan: true). */
  hideZero?: boolean
  /** Değer artınca kayma animasyonu (hareket seviyesine uyar). */
  animate?: boolean
  className?: string
}

export function CountBadge({ value, tone = 'n', hideZero = true, animate = true, className }: CountBadgeProps) {
  const prev = useRef(value)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (animate && value !== prev.current) setTick((t) => t + 1)
    prev.current = value
  }, [value, animate])
  if (hideZero && value <= 0) return null
  return (
    <span key={tick} className={cx('cnt', tone, tick > 0 && 'tick', className)}>
      {value > 99 ? '99+' : value}
    </span>
  )
}
