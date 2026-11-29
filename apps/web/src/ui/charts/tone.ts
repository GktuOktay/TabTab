import { useState, type PointerEvent as RPointerEvent } from 'react'

/** Grafik renk tonları: yalnız token'lar (light/dark otomatik). Sınıf `cht-t-<ton>` `--cht-c` değişkenini kurar. */
export type ChartTone = 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'teal' | 'purple' | 'neutral'
export const toneClass = (t: ChartTone | undefined): string => `cht-t-${t ?? 'brand'}`

/** Çok serili grafiklerde ardışık renk sırası (ilk iki zaten ayırt edilebilir). */
export const TONE_ORDER: ChartTone[] = ['brand', 'success', 'warning', 'purple', 'teal', 'danger']

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
export const fmtNum = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1))

/** Fare/dokunma konumundan 0..1 oranı ve öğe sınırı (jsdom'da sınır sıfırdır: null döner). */
export function useFraction() {
  const [frac, setFrac] = useState<number | null>(null)
  const onMove = (e: RPointerEvent<Element>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0) return
    setFrac(clamp((e.clientX - r.left) / r.width, 0, 1))
  }
  return { frac, setFrac, onMove }
}
