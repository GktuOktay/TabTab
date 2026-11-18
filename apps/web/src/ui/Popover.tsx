import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { useEscape, useOutsideClick } from './hooks'
import { cx } from './cx'
import { dyn, px } from './dyn'

export interface PopoverTriggerProps {
  onClick: () => void
  'aria-haspopup': 'menu' | 'dialog'
  'aria-expanded': boolean
  'aria-controls': string | undefined
  'data-popover-trigger': ''
}

export interface PopoverProps {
  /** Tetikleyiciyi çizer; verilen props'u olduğu gibi düğmeye yayın. */
  trigger: (props: PopoverTriggerProps, state: { open: boolean }) => ReactNode
  /** İçerik ya da `({ close })` alan işlev. */
  children: ReactNode | ((api: { close: () => void }) => ReactNode)
  align?: 'left' | 'right'
  /** up = tetikleyicinin üstünde (durum çubuğu için). */
  placement?: 'down' | 'up'
  /** Kontrollü kullanım (isteğe bağlı). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  role?: 'menu' | 'dialog'
  /** Yalnız `role="dialog"` için erişilebilir ad. */
  label?: string
  className?: string
  /** Panel genişliği (px). */
  width?: number
  /** Kapta .overlay yerine kendi sınıfını ekle (ör. "menu", "fpop"). */
  panelClassName?: string
}

/** Tetikleyici + açılır katman. Dışarı tıklama ve Esc kapatır; Esc odağı tetikleyiciye geri verir. */
export function Popover({
  trigger,
  children,
  align = 'left',
  placement = 'down',
  open: controlled,
  onOpenChange,
  role = 'dialog',
  label,
  className,
  width,
  panelClassName,
}: PopoverProps) {
  const [inner, setInner] = useState(false)
  const open = controlled ?? inner
  const wrap = useRef<HTMLDivElement>(null)
  const id = useId()
  const set = useCallback(
    (v: boolean) => {
      if (controlled === undefined) setInner(v)
      onOpenChange?.(v)
    },
    [controlled, onOpenChange],
  )
  const close = useCallback(() => set(false), [set])
  useOutsideClick(wrap, open, close)
  useEscape(open, () => {
    close()
    wrap.current?.querySelector<HTMLElement>('[data-popover-trigger]')?.focus()
  })
  return (
    <div
      className={cx('popw', className)}
      ref={wrap}
      onBlur={(e) => {
        // Odak katmanın dışındaki bir öğeye geçtiyse kapat (Tab ile çıkış).
        const next = e.relatedTarget as Node | null
        if (open && next && !wrap.current?.contains(next)) close()
      }}
    >
      {trigger(
        {
          onClick: () => set(!open),
          'aria-haspopup': role,
          'aria-expanded': open,
          'aria-controls': open ? id : undefined,
          'data-popover-trigger': '',
        },
        { open },
      )}
      {open && (
        <div id={id} role={role} aria-label={label} className={cx('pop overlay', align === 'right' && 'r', placement === 'up' && 'up', width !== undefined && 'dv-w', panelClassName)} ref={dyn({ '--dv-w': px(width) })}>
          {typeof children === 'function' ? children({ close }) : children}
        </div>
      )}
    </div>
  )
}
