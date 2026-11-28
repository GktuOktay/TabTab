import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { buttonClass, type ButtonSize, type ButtonVariant } from './buttonClass'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  /** sm 28px, md 36px (varsayılan), lg 44px. */
  size?: ButtonSize
  /** Yalnız ikon: kare düğme. `aria-label` zorunlu; bunun için `IconButton` kullanın. */
  icon?: boolean
  /** Dönen gösterge; düğme devre dışı kalır, aria-busy=true olur. */
  loading?: boolean
  selected?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, loading, selected, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass({ variant, size, icon, selected, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <span className="spin" aria-hidden="true" />}
      {loading && icon ? null : children}
    </button>
  )
})

export interface IconButtonProps extends Omit<ButtonProps, 'icon' | 'aria-label'> {
  /** Zorunlu: ekran okuyucu adı. */
  'aria-label': string
  /** İpucu; verilmezse aria-label gösterilir. */
  title?: string
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant = 'ghost', title, 'aria-label': label, ...rest },
  ref,
) {
  return <Button ref={ref} icon variant={variant} aria-label={label} title={title ?? label} {...rest} />
})
