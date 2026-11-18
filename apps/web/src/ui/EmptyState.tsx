import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Inbox } from 'lucide-react'

export interface EmptyStateProps {
  icon?: LucideIcon
  title: string
  /** Boşken ne yapılacağını söyler (F-0h). */
  description?: ReactNode
  action?: ReactNode
}

export function EmptyState({ icon: Icon = Inbox, title, description, action }: EmptyStateProps) {
  return (
    <div className="empty" role="status">
      <Icon className="i ei" size={32} strokeWidth={1.75} aria-hidden="true" />
      <b>{title}</b>
      {description && <div className="small">{description}</div>}
      {action && <div className="u-margin-top-8">{action}</div>}
    </div>
  )
}
