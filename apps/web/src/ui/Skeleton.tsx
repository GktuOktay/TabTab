import { cx } from './cx'
import { dyn, px } from './dyn'

export interface SkeletonProps {
  width?: number | string
  height?: number | string
  /** Birden çok satır (son satır kısa). */
  lines?: number
  className?: string
}

export function Skeleton({ width = '100%', height = 14, lines = 1, className }: SkeletonProps) {
  return (
    <span role="status" aria-busy="true" aria-label="Yükleniyor" className="u-display-block">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className={cx('skel dv-w dv-h dv-mb u-display-block', className)} ref={dyn({ '--dv-w': px(lines > 1 && i === lines - 1 ? '60%' : width), '--dv-h': px(height), '--dv-mb': lines > 1 ? '8px' : 0 })} />
      ))}
    </span>
  )
}
