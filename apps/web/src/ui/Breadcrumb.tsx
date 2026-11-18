import { Link } from 'react-router-dom'
import { cx } from './cx'

export interface BreadcrumbItem {
  label: string
  /** Verilmezse düz metin. Son öğe her zaman geçerli sayfadır ve bağlantı olmaz. */
  to?: string
}

export interface BreadcrumbProps {
  items: BreadcrumbItem[]
  className?: string
}

/** Sayfa yolu: `Pano`, `İşler › TAB-12`. Son öğe geçerli sayfadır (bağlantı değil, aria-current="page"); dar ekranda ara öğeler "…" ile kısalır. */
export function Breadcrumb({ items, className }: BreadcrumbProps) {
  if (items.length === 0) return null
  const last = items.length - 1
  return (
    <nav className={cx('bc', className)} aria-label="Sayfa yolu">
      <ol>
        {items.map((c, i) => (
          <li key={`${c.label}-${i}`} className={cx(i === 0 && 'first', i === last && 'last', i > 0 && i < last && 'mid')} aria-current={i === last ? 'page' : undefined}>
            {i < last && c.to ? <Link to={c.to} title={c.label}>{c.label}</Link> : <span title={c.label}>{c.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  )
}
