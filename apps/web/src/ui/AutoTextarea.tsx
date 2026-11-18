import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react'
import { cx } from './cx'

export interface AutoTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Yükseklik üst sınırı (px ya da `40vh` gibi CSS uzunluğu). Verilmezse sınır yok; sayfa kayar. Aşılınca kutu kendi içinde kayar. */
  maxHeight?: number | string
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
export const AutoTextarea = forwardRef<HTMLTextAreaElement, AutoTextareaProps>(function AutoTextarea({ maxHeight, rows = 3, className, value, onInput, ...rest }, fwd) {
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
  return (
    <textarea
      {...rest}
      ref={ref}
      rows={rows}
      value={value}
      className={cx('autota', className)}
      onInput={(e) => {
        fit()
        onInput?.(e)
      }}
    />
  )
})
