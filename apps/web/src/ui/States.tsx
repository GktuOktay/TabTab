import type { ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from './Button'
import { Skeleton } from './Skeleton'

export { EmptyState, type EmptyStateProps } from './EmptyState'
export { Skeleton, type SkeletonProps } from './Skeleton'

export interface ErrorStateProps {
  title?: string
  /** Kullanıcıya ne olduğunu ve ne yapacağını söyler; teknik ileti yazmayın. */
  description?: ReactNode
  onRetry?: () => void
  retryLabel?: string
}

export function ErrorState({ title = 'Bir şeyler ters gitti', description, onRetry, retryLabel = 'Yeniden dene' }: ErrorStateProps) {
  return (
    <div className="empty err-state" role="alert">
      <TriangleAlert className="i ei" size={32} strokeWidth={1.75} aria-hidden="true" />
      <b>{title}</b>
      {description && <div className="small">{description}</div>}
      {onRetry && (
        <div className="u-margin-top-8">
          <Button onClick={onRetry}>{retryLabel}</Button>
        </div>
      )}
    </div>
  )
}

/** Sayfa/bölüm yüklenirken: Suspense yedeği ve ilk yükleme için iskelet. */
export function LoadingState({ lines = 3 }: { lines?: number }) {
  return (
    <div className="loading-state">
      <Skeleton lines={lines} />
    </div>
  )
}
