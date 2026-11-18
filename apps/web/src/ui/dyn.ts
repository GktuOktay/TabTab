import { useLayoutEffect, type RefCallback, type RefObject } from 'react'

/**
 * Çalışma zamanı değerleri (renk, yüzde, konum) için CSP-uyumlu kanal (T-33).
 * Satır içi `style` yasak (CSP `style-src 'self'`). Bunun yerine değer, CSSOM ile
 * (`element.style.setProperty`) bir CSS değişkenine yazılır; sınıf (`.dv-w` vb.) değişkeni okur.
 * CSSOM yazımı `style-src`'yi ihlal etmez; HTML'e `style="..."` özniteliği enjekte edilmez.
 */
export type DynVars = Record<string, string | number | null | undefined>

const apply = (el: Element, vars: DynVars) => {
  const s = (el as HTMLElement).style
  for (const [k, v] of Object.entries(vars)) {
    if (v === null || v === undefined || v === '') s.removeProperty(k)
    else s.setProperty(k, String(v))
  }
}

/** `<span ref={dyn({ '--dv-bg': color })} className="dv-bg" />` */
export function dyn<T extends Element = HTMLElement>(vars: DynVars): RefCallback<T> {
  return (el) => {
    if (el) apply(el, vars)
  }
}

/** Kendi `ref`i olan öğeler için: her render sonrası değişkenleri uygular. */
export function useDyn(ref: RefObject<Element | null>, vars: DynVars): void {
  useLayoutEffect(() => { if (ref.current) apply(ref.current, vars) })
}

export const px = (n: number | string | undefined): string | undefined => (n === undefined ? undefined : typeof n === 'number' ? `${n}px` : n)
export const pc = (n: number): string => `${n}%`
