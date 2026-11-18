import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cx } from './cx'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Görsel tür. `warn` = İmzala (sarı), `subtle` = zeminsiz. Varsayılan: nötr. */
  variant?: 'default' | 'primary' | 'subtle' | 'warn' | 'danger'
  size?: 'md' | 'sm'
  /** Yalnız ikon: kare düğme. `aria-label` zorunlu. */
  icon?: boolean
  /** Dönen gösterge; düğme devre dışı kalır, aria-busy=true olur. */
  loading?: boolean
  selected?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', size = 'md', icon, loading, selected, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx('btn', variant !== 'default' && variant, size === 'sm' && 'sm', icon && 'icon', selected && 'selected', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="spin" aria-hidden="true" /> : children}
    </button>
  )
})
