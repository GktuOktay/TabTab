import { create } from 'zustand'

export type Theme = 'light' | 'dark' | 'system'
export type Motion = 'full' | 'reduced' | 'off'

export const THEME_KEY = 'tabtab-tema'
export const MOTION_KEY = 'tabtab-hareket'

export const THEME_LABEL: Record<Theme, string> = { light: 'Açık', system: 'Sistem', dark: 'Koyu' }
/** Üst çubuk düğmesinin döngüsü: açık → koyu → sistem → açık. */
export const THEME_NEXT: Record<Theme, Theme> = { light: 'dark', dark: 'system', system: 'light' }
export const MOTION_LABEL: Record<Motion, string> = { full: 'Tam', reduced: 'Azaltılmış', off: 'Kapalı' }

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* depolama kapalı: ayar yalnız bu oturumda geçerli */
  }
}

function systemMotion(): Motion {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full'
}

function initialTheme(): Theme {
  const v = read(THEME_KEY)
  if (v === 'light' || v === 'dark' || v === 'system') return v
  return 'system' // eski değer "auto" da sisteme düşer
}
function initialMotion(): Motion {
  const v = read(MOTION_KEY)
  return v === 'full' || v === 'reduced' || v === 'off' ? v : systemMotion()
}

/** `data-theme` ve `data-motion` özniteliklerini <html> üzerine yazar. Sistem teması: öznitelik kalkar. */
export function applyPreferences(theme: Theme, motion: Motion) {
  const root = document.documentElement
  if (theme === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
  root.setAttribute('data-motion', motion)
}

interface PreferenceState {
  theme: Theme
  motion: Motion
  setTheme: (t: Theme) => void
  setMotion: (m: Motion) => void
}

export const usePreferences = create<PreferenceState>((set, get) => ({
  theme: initialTheme(),
  motion: initialMotion(),
  setTheme: (theme) => {
    write(THEME_KEY, theme)
    set({ theme })
    applyPreferences(theme, get().motion)
  },
  setMotion: (motion) => {
    write(MOTION_KEY, motion)
    set({ motion })
    applyPreferences(get().theme, motion)
  },
}))

/** İlk çizimden önce çağrılır (titreme olmasın). */
export function initPreferences() {
  const { theme, motion } = usePreferences.getState()
  applyPreferences(theme, motion)
}
