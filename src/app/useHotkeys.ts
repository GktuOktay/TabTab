import { useEffect } from 'react'
import { useOverlays } from './overlays'

function isTyping(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable
}

/** Genel kısayollar: ⌘K / Ctrl+K paleti, `[` sol menüyü daraltır. */
export function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const s = useOverlays.getState()
        s.setPalette(!s.paletteOpen)
        return
      }
      if (e.key === '[' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(document.activeElement)) {
        useOverlays.getState().toggleSide()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
