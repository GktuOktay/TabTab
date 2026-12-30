import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { TriangleAlert as TriangleIcon, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEscape, useFocusTrap } from './hooks'
import { Button, type ButtonProps } from './Button'
import { Input } from './Form'
import { cx } from './cx'
import { dyn } from './dyn'

export interface ModalProps {
  /** Kapalıyken hiçbir şey çizilmez. */
  open: boolean
  onClose: () => void
  title: string
  /** sm = 400 px, md = 600 px. */
  size?: 'sm' | 'md'
  icon?: LucideIcon
  iconColor?: string
  /** Alt şerit (düğmeler). Birincil düğme sağda olmalı. */
  footer?: ReactNode
  /** Sağ üstte kapat (×) düğmesi. */
  closeButton?: boolean
  /** Odak ilk bu öğeye gelsin (varsayılan: ilk odaklanabilir). */
  initialFocus?: () => HTMLElement | null
  /** Gövde metninin kimliği (`aria-describedby`). */
  describedBy?: string
  children: ReactNode
}

/** Odağı tutan, Esc ve arka plana tıklamayla kapanan iletişim kutusu. Modal üstüne modal açılmaz. */
export function Modal({ open, onClose, title, size = 'sm', icon: Icon, iconColor, footer, closeButton, initialFocus, describedBy, children }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useFocusTrap(ref, open, initialFocus)
  useEscape(open, onClose)
  if (!open) return null
  return createPortal(
    <div
      className="scrim on"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div ref={ref} className={`modal ${size === 'sm' ? 'mw-sm' : 'mw-md'}`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy}>
        <header>
          {Icon && <Icon className={cx('i', iconColor && 'dv-c')} size={20} strokeWidth={1.75} ref={dyn({ '--dv-c': iconColor })} aria-hidden="true" />}
          <h2 id={titleId} className="u-flex-1">
            {title}
          </h2>
          {closeButton && (
            <Button variant="subtle" icon aria-label="Kapat" onClick={onClose}>
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          )}
        </header>
        <div className="mb">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}

export interface ConfirmDialogProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  title: string
  description: ReactNode
  confirmLabel: string
  cancelLabel?: string
  /** primary (varsayılan), warn (imza) ya da danger (kırmızı). */
  tone?: 'primary' | 'warn' | 'danger'
  /** Verilirse bu metin yazılmadan onay düğmesi açılmaz (geri alınamaz işlem). */
  typeToConfirm?: string
  confirmIcon?: ReactNode
  /** Onay düğmesinin yanına ek düğme (ör. "Eskit"). */
  extraAction?: ButtonProps & { label: string }
}

/** Basit onay / imza / tehlikeli işlem kutusu. `typeToConfirm` verilirse metin eşleşmeden onay kapalıdır. */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel, cancelLabel = 'Vazgeç', tone = 'primary', typeToConfirm, confirmIcon, extraAction }: ConfirmDialogProps) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const descriptionId = useId()
  const locked = typeToConfirm !== undefined && typed !== typeToConfirm
  const run = async () => {
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }
  const close = () => {
    setTyped('')
    onClose()
  }
  const { label: extraLabel, ...extra } = extraAction ?? { label: '' }
  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      size="sm"
      describedBy={descriptionId}
      icon={tone === 'danger' ? TriangleIcon : undefined}
      iconColor="var(--danger)"
      footer={
        <>
          <Button variant="subtle" onClick={close}>
            {cancelLabel}
          </Button>
          {extraAction && <Button {...extra}>{extraLabel}</Button>}
          <Button variant={tone === 'primary' ? 'primary' : tone} disabled={locked} loading={busy} onClick={run}>
            {confirmIcon}
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="u-display-grid_gap-12">
        <div id={descriptionId} className="subtle">{description}</div>
        {typeToConfirm !== undefined && (
          <Input
            label={`Onaylamak için "${typeToConfirm}" yazın`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
        )}
      </div>
    </Modal>
  )
}
