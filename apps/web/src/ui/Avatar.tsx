import { cx } from './cx'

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
      className={cx('av', size === 'sm' && 'sm', className)}
      style={{ background: color, borderRadius: shape === 'square' ? 'var(--r-sm)' : undefined }}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {label}
    </span>
  )
}
