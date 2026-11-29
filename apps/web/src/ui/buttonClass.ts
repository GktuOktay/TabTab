import { cx } from './cx'

/** primary = ana eylem (İmzala dahil), secondary = varsayılan, ghost = zeminsiz, danger = geri alınmaz/yıkıcı, link = metin bağlantısı görünümü.
 *  `default`/`subtle`/`warn` eski adlardır (sırasıyla secondary/ghost/primary); yeni kodda kullanmayın. */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link' | 'default' | 'subtle' | 'warn'
export type ButtonSize = 'sm' | 'md' | 'lg'

const ALIAS: Record<ButtonVariant, 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'> = {
  primary: 'primary', secondary: 'secondary', ghost: 'ghost', danger: 'danger', link: 'link',
  default: 'secondary', subtle: 'ghost', warn: 'primary',
}

interface ClassOpts { variant?: ButtonVariant; size?: ButtonSize; icon?: boolean; selected?: boolean; className?: string }

/** Düğme sınıfları. Düğme görünümlü gerçek `<a>`/`<Link>` için: `<Link className={buttonClass({ variant: 'link' })} to=…>`. */
export function buttonClass({ variant = 'secondary', size = 'md', icon, selected, className }: ClassOpts = {}): string {
  return cx('btn', `btn-${ALIAS[variant]}`, `btn-${size}`, icon && 'icon', selected && 'selected', className)
}
