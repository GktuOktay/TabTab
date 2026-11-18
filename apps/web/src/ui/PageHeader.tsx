import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export interface Crumb {
  label: string
  /** Verilmezse son (geçerli) öğe sayılır. */
  to?: string
}

export interface PageHeaderProps {
  /** İz çubuğu: Projeler / Proje / Bölüm. */
  crumbs?: Crumb[]
  title: ReactNode
  /** Başlığın yanında (Lozenge, anahtar no vb.). */
  meta?: ReactNode
  description?: ReactNode
  /** Sağ üstte eylemler. */
  actions?: ReactNode
}

export function PageHeader({ crumbs, title, meta, description, actions }: PageHeaderProps) {
  return (
    <div className="ph">
      <div style={{ minWidth: 0 }}>
        {crumbs && crumbs.length > 0 && (
          <nav className="crumbs" aria-label="İz çubuğu">
            <ol>
              {crumbs.map((c, i) => (
                <li key={`${c.label}-${i}`} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>
                  {c.to ? <Link to={c.to}>{c.label}</Link> : c.label}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="ttl">
          <h1>{title}</h1>
          {meta}
        </div>
        {description && <p className="lead" style={{ marginBottom: 0 }}>{description}</p>}
      </div>
      {actions && <div className="acts">{actions}</div>}
    </div>
  )
}
