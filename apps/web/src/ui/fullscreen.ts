import { useCallback, useEffect, useRef, useState } from 'react'
import { useEscape, useFocusTrap } from './hooks'

export type FullscreenMode = 'off' | 'native' | 'overlay'

/**
 * Bir öğeyi tam ekran yapar: önce Fullscreen API; yoksa/reddedilirse sabit konumlu kaplama (odak tuzağı + Esc).
 * Öğe yeniden bağlanmaz (xyflow gibi durumlu çocuklar korunur). Dönen ilk değer `ref`tir, öğeye verin; `mode !== 'off'` iken
 * öğeye `dv-fs` sınıfını ve `data-fullscreen={mode}` özniteliğini ekleyin.
 */
export function useFullscreen<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null)
  const [mode, setMode] = useState<FullscreenMode>('off')

  const enter = useCallback(async () => {
    const el = ref.current
    if (!el) return
    if (typeof el.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
      try {
        await el.requestFullscreen()
        setMode('native')
        return
      } catch {
        /* izin yok / iframe: kaplamaya düş */
      }
    }
    setMode('overlay')
  }, [])

  const exit = useCallback(() => {
    if (document.fullscreenElement && document.fullscreenElement === ref.current) void document.exitFullscreen().catch(() => undefined)
    setMode('off')
  }, [])

  const toggle = useCallback(() => {
    if (mode === 'off') void enter()
    else exit()
  }, [mode, enter, exit])

  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement && document.fullscreenElement === ref.current) setMode('native')
      else setMode((m) => (m === 'native' ? 'off' : m))
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  useEscape(mode === 'overlay', exit)
  useFocusTrap(ref, mode === 'overlay')
  useEffect(
    () => () => {
      if (document.fullscreenElement && document.fullscreenElement === ref.current) void document.exitFullscreen().catch(() => undefined)
    },
    [],
  )

  return [ref, { mode, active: mode !== 'off', enter, exit, toggle }] as const
}

/** Klavye kısayolu hedefi metin girişi mi? */
export const isTypingTarget = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}
