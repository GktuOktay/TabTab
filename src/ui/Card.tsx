import type { HTMLAttributes } from 'react'
import { cx } from './cx'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** İç boşluğu kaldırır (tablo vb. için). */
  flush?: boolean
}

export function Card({ flush, className, style, ...rest }: CardProps) {
  return <div className={cx('card', className)} style={flush ? { padding: 0, ...style } : style} {...rest} />
}
