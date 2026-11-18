import type { ReactNode } from 'react'
import { cx } from './cx'

/** def=nötr, prog=devam, done=tamam, warn=uyarı/imza, err=hata, q=soru */
export type LozengeTone = 'def' | 'prog' | 'done' | 'warn' | 'err' | 'q'

export function Lozenge({ tone = 'def', children, className }: { tone?: LozengeTone; children: ReactNode; className?: string }) {
  return <span className={cx('loz', tone, className)}>{children}</span>
}
