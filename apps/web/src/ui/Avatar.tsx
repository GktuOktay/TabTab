import { cx } from './cx'
import { dyn } from './dyn'

export interface AvatarProps {
  /** Görünen kısa yazı (ör. "BA", "CEO"). */
  label: string
  /** CSS rengi ya da token; ajan rolü rengi mocks/agentColor ile alınır. */
  color?: string
  size?: 'md' | 'sm'
  /** square = proje karosu */
  shape?: 'round' | 'square'
  /** Ekran okuyucu adı. Verilmezse süs sayılır (aria-hidden). */
  title?: string
  className?: string
}

export function Avatar({ label, color = 'var(--brand)', size = 'md', shape = 'round', title, className }: AvatarProps) {
  return (
    <span
      className={cx('av dv-bg', size === 'sm' && 'sm', shape === 'square' && 'sq', className)}
      ref={dyn({ '--dv-bg': color })}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {label}
    </span>
  )
}
