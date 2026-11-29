import type { ButtonHTMLAttributes } from 'react'
import { cx } from './cx'

export interface ToggleChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'type'> {
  /** Seçili mi (aria-pressed). */
  pressed: boolean
  /** Basılınca yeni değerle çağrılır. */
  onPressedChange?: (pressed: boolean) => void
}

/** Seçilebilir çip: `aria-pressed` düğmesi. Filtre, görünüm ve çoklu seçim çipleri için tek bileşen. */
export function ToggleChip({ pressed, onPressedChange, onClick, className, children, ...rest }: ToggleChipProps) {
  return (
    <button
      type="button"
      className={cx('chip', pressed && 'on', className)}
      aria-pressed={pressed}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) onPressedChange?.(!pressed)
      }}
      {...rest}
    >
      {children}
    </button>
  )
}
