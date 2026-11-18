import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('hidden'))
}

/**
 * Odağı kapta tutar (Tab döngüsü), açılınca ilk öğeye (ya da `initial`) odaklanır,
 * kapanınca odağı açan öğeye geri verir.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, initial?: () => HTMLElement | null) {
  const initialRef = useRef(initial)
  useLayoutEffect(() => {
    initialRef.current = initial
  })
  useEffect(() => {
    if (!active) return
    const root = ref.current
    if (!root) return
    const previous = document.activeElement as HTMLElement | null
    const first = initialRef.current?.() ?? focusableIn(root)[0] ?? root
    first.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const items = focusableIn(root)
      if (items.length === 0) {
        e.preventDefault()
        return
      }
      const firstEl = items[0]
      const lastEl = items[items.length - 1]
      const current = document.activeElement
      if (e.shiftKey && (current === firstEl || !root.contains(current))) {
        e.preventDefault()
        lastEl.focus()
      } else if (!e.shiftKey && (current === lastEl || !root.contains(current))) {
        e.preventDefault()
        firstEl.focus()
      }
    }
    root.addEventListener('keydown', onKey)
    return () => {
      root.removeEventListener('keydown', onKey)
      if (previous && document.contains(previous)) previous.focus()
    }
  }, [ref, active])
}

/** Belge genelinde Esc dinler. */
export function useEscape(active: boolean, handler: () => void) {
  const h = useRef(handler)
  useLayoutEffect(() => {
    h.current = handler
  })
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') h.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active])
}

/** Kabın dışına tıklanınca çağrılır. */
export function useOutsideClick(ref: RefObject<HTMLElement | null>, active: boolean, handler: () => void) {
  const h = useRef(handler)
  useLayoutEffect(() => {
    h.current = handler
  })
  useEffect(() => {
    if (!active) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) h.current()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [ref, active])
}
