import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { IconButton } from './Button'
import { Input, type InputProps } from './Form'

export interface PasswordInputProps extends Omit<InputProps, 'type' | 'icon' | 'iconEnd'> {
  /** Gizliyken düğmenin adı. */
  showLabel?: string
  /** Gösterilirken düğmenin adı; `showLabel` ile aynı verilirse ad sabit kalır (durumu `aria-pressed` taşır). */
  hideLabel?: string
}

/**
 * Parola girdisi + göster/gizle düğmesi (aria-pressed). Varsayılan gizli, durum saklanmaz; form gönderiminde,
 * `pagehide`'da ve belge gizlenince yeniden gizlenir. Yazım denetimi/otomatik düzeltme kapalı. DOM sırası girdi → düğme.
 */
export function PasswordInput({ showLabel = 'Parolayı göster', hideLabel = 'Parolayı gizle', ...props }: PasswordInputProps) {
  const [shown, setShown] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!shown) return
    const hide = () => setShown(false)
    const onVis = () => {
      if (document.visibilityState === 'hidden') hide()
    }
    const form = btn.current?.form
    form?.addEventListener('submit', hide)
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      form?.removeEventListener('submit', hide)
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [shown])
  const label = shown ? hideLabel : showLabel
  return (
    <Input
      {...props}
      type={shown ? 'text' : 'password'}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      iconEnd={
        <IconButton ref={btn} className="pw-toggle" size="sm" aria-label={label} title={label} aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={14} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={14} strokeWidth={1.75} aria-hidden="true" />}
        </IconButton>
      }
    />
  )
}
