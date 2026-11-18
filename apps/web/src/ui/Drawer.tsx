import { useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useEscape, useFocusTrap } from './hooks'
import { Button } from './Button'
import { cx } from './cx'
import { useDyn } from './dyn'

export interface DrawerProps {
  open: boolean
  onClose: () => void
  /** Başlık (aynı zamanda erişilebilir ad). */
  title: string
  /** Başlığın yanında, kapat düğmesinden önce gelen eylemler. */
  actions?: ReactNode
  /** Genişlik px (varsayılan 480). */
  width?: number
  /** Liste görünür kalsın diye arka plan tıklaması ve karartma yok; yalnız şeffaf tıklama alanı. */
  children: ReactNode
}

/** Sağdan açılan çekmece. Esc ve dışarı tıklama kapatır, odak tutulur ve geri verilir. */
export function Drawer({ open, onClose, title, actions, width, children }: DrawerProps) {
  const ref = useRef<HTMLElement>(null)
  const titleId = useId()
  useFocusTrap(ref, open)
  useEscape(open, onClose)
  useDyn(ref, { '--dv-w': width ? `min(${width}px,100vw)` : undefined })
  if (!open) return null
  return createPortal(
    <>
      <div className="scrim on drawer-scrim u-z-index-80" onMouseDown={onClose} aria-hidden="true" />
      <aside ref={ref} className={cx('drawer on enter', width ? 'dv-w' : undefined)} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="drawer-head">
          <h2 id={titleId} className="u-flex-1">
            {title}
          </h2>
          {actions}
          <Button variant="subtle" icon aria-label="Kapat" onClick={onClose}>
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </Button>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </>,
    document.body,
  )
}
