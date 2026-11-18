import type { CSSProperties } from 'react'
import { cx } from './cx'

export interface SkeletonProps {
  width?: number | string
  height?: number | string
  /** Birden çok satır (son satır kısa). */
  lines?: number
  className?: string
}

export function Skeleton({ width = '100%', height = 14, lines = 1, className }: SkeletonProps) {
  const style = (i: number): CSSProperties => ({ width: lines > 1 && i === lines - 1 ? '60%' : width, height, marginBottom: lines > 1 ? 8 : 0 })
  return (
    <span role="status" aria-busy="true" aria-label="Yükleniyor" style={{ display: 'block' }}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className={cx('skel', className)} style={{ display: 'block', ...style(i) }} />
      ))}
    </span>
  )
}
