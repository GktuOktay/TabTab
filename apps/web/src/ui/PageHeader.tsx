import type { ReactNode } from 'react'

export interface Crumb {
  label: string
  /** Verilmezse son (geçerli) öğe sayılır. */
  to?: string
}

export interface PageHeaderProps {
  /** Eski uyumluluk: sayfa yolu artık AppShell'deki genel Breadcrumb'da çizilir; burada çizilmez. */
  crumbs?: Crumb[]
  title: ReactNode
  /** Başlığın yanında (Lozenge, anahtar no vb.). */
  meta?: ReactNode
  description?: ReactNode
  /** Sağ üstte eylemler. */
  actions?: ReactNode
}

export function PageHeader({ title, meta, description, actions }: PageHeaderProps) {
  return (
    <div className="ph">
      <div className="u-min-width-0">
        <div className="ttl">
          <h1>{title}</h1>
          {meta}
        </div>
        {description && <p className="lead u-margin-bottom-0">{description}</p>}
      </div>
      {actions && <div className="acts">{actions}</div>}
    </div>
  )
}
