import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type TextareaHTMLAttributes } from 'react'
import { cx } from './cx'

export interface AutoTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Yükseklik üst sınırı (px ya da `40vh` gibi CSS uzunluğu). Verilmezse sınır yok; sayfa kayar. Aşılınca kutu kendi içinde kayar. */
  maxHeight?: number | string
  /**
   * Hayalet öneri: alan boşken soluk (placeholder gibi) satır içi öneri. Tab (imleç sonda) kabul eder, yazmak ya da Esc kapatır.
   * Öneri yokken Tab olağan odak gezintisidir (odak tuzağı yok).
   */
  ghost?: string | null
  /** Tab ile kabul edilince çağrılır; metni yerleştirmek çağırana aittir. Kendiliğinden gönderme yok. */
  onAcceptGhost?: (text: string) => void
}

const px = (v: number | string, el: HTMLElement): number => {
  if (typeof v === 'number') return v
  const m = /^(\d+(?:\.\d+)?)vh$/.exec(v.trim())
  if (m) return (el.ownerDocument.defaultView?.innerHeight ?? 800) * (Number(m[1]) / 100)
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : Infinity
}

/**
 * İçeriğe göre uzayan metin alanı: iç kaydırma çubuğu yok, en az `rows` (varsayılan 3) satır, üst sınır yok.
 * `maxHeight` yalnız bilinçli istisnada verilir (ör. sohbet yazma kutusu 40vh).
 */
export const AutoTextarea = forwardRef<HTMLTextAreaElement, AutoTextareaProps>(function AutoTextarea({ maxHeight, rows = 3, className, value, onInput, onKeyDown, onChange, placeholder, ghost, onAcceptGhost, ...rest }, fwd) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(fwd, () => ref.current as HTMLTextAreaElement)
  const fit = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    const cap = maxHeight === undefined ? Infinity : px(maxHeight, el)
    const h = el.scrollHeight + (el.offsetHeight - el.clientHeight)
    el.style.height = `${Math.min(h, cap)}px`
    el.style.overflowY = h > cap ? 'auto' : 'hidden'
  }, [maxHeight])
  useLayoutEffect(fit, [fit, value])
  useEffect(() => {
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [fit])
  const [dismissed, setDismissed] = useState<string | null>(null)
  const empty = value === undefined || value === ''
  const visible = !!ghost && empty && dismissed !== ghost && !rest.disabled && !rest.readOnly
  const text = visible ? ghost : ''
  return (
    <>
      <textarea
        {...rest}
        ref={ref}
        rows={rows}
        value={value}
        placeholder={visible ? ghost : placeholder}
        data-ghost={visible ? 'on' : undefined}
        className={cx('autota', className)}
        onInput={(e) => {
          fit()
          onInput?.(e)
        }}
        onChange={(e) => {
          if (visible) setDismissed(ghost)
          onChange?.(e)
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e)
          if (e.defaultPrevented || !visible) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setDismissed(ghost)
          } else if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.currentTarget.selectionStart === e.currentTarget.value.length) {
            e.preventDefault()
            onAcceptGhost?.(ghost)
          }
        }}
      />
      {onAcceptGhost && (
        <>
          <span className="sr-only" aria-live="polite">{text ? `Öneri: ${text}. Kabul için Tab` : ''}</span>
          {visible && <kbd className="ghost-hint" aria-hidden="true">⇥ öneriyi kabul et</kbd>}
        </>
      )}
    </>
  )
})
