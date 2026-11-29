import { useEffect, useRef, useState } from 'react'

/** Hareket kapalı mı? `data-motion` (Ayarlar) ve işletim sistemi "hareketi azalt" tercihi. matchMedia yoksa (jsdom) hareket yok sayılır. */
export function motionOff(): boolean {
  if (typeof document === 'undefined' || typeof window.matchMedia !== 'function') return true
  const m = document.documentElement.getAttribute('data-motion')
  if (m === 'off' || m === 'reduced') return true
  if (m === 'full') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

/**
 * Sayıyı önceki değerinden hedefe doğru sayarak çıkarır (ilk çizimde 0'dan).
 * Hareket kapalıysa ya da ortam desteklemiyorsa hedefi hemen döndürür.
 */
export function useCountUp(target: number, duration = 700): number {
  const off = motionOff() || !Number.isFinite(target)
  const [value, setValue] = useState(0)
  const from = useRef(0)
  const raf = useRef(0)
  useEffect(() => {
    if (off) return
    const start = from.current
    if (start === target) return
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration)
      const v = p >= 1 ? target : start + (target - start) * easeOutCubic(p)
      from.current = v
      setValue(v)
      if (p < 1) raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [target, duration, off])
  return off ? target : Math.round(value)
}
