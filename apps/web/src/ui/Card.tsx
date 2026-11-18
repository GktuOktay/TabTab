import type { HTMLAttributes } from 'react'
import { cx } from './cx'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** İç boşluğu kaldırır (tablo vb. için). */
  flush?: boolean
}

export function Card({ flush, className, ...rest }: CardProps) {
  return <div className={cx('card', flush && 'u-padding-0', className)} {...rest} />
}
