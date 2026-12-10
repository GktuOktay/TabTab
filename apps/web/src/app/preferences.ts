import { create } from 'zustand'

export type Theme = 'light' | 'dark' | 'system'
export type Motion = 'full' | 'reduced' | 'off'

export const THEME_KEY = 'tabtab-tema'
export const MOTION_KEY = 'tabtab-hareket'
export const BROWSER_NOTIFY_KEY = 'tabtab-tarayici-bildirim'
export const TAB_KEY = 'tabtab-tab-kisayollari'
export const ISSUES_VIEW_KEY = 'tabtab-isler-son-gorunum'
export const STARTER_TOUR_KEY = 'tabtab-baslangic-turu'

export interface TabPrefs {
  /** Tab kısayolları (hayalet öneri, kuyruk triyajı). */
  enabled: boolean
  /** "Tab turu" ipucu gösterildi / kapatıldı. */
  tourSeen: boolean
  /** "Tab ile cevap gönderilecek" onayı bir daha sorulmasın. */
  skipConfirm: boolean
}

export interface BrowserNotifyPrefs {
  enabled: boolean
  questions: boolean
  approvals: boolean
}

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

function initialBrowserNotify(): BrowserNotifyPrefs {
  const d: BrowserNotifyPrefs = { enabled: false, questions: true, approvals: true }
  try {
    const v = JSON.parse(read(BROWSER_NOTIFY_KEY) ?? 'null') as Partial<BrowserNotifyPrefs> | null
    if (v && typeof v === 'object') return { enabled: v.enabled === true, questions: v.questions !== false, approvals: v.approvals !== false }
  } catch {
    /* bozuk değer: varsayılan */
  }
  return d
}

function initialTab(): TabPrefs {
  const d: TabPrefs = { enabled: true, tourSeen: false, skipConfirm: false }
  try {
    const v = JSON.parse(read(TAB_KEY) ?? 'null') as Partial<TabPrefs> | null
    if (v && typeof v === 'object') return { enabled: v.enabled !== false, tourSeen: v.tourSeen === true, skipConfirm: v.skipConfirm === true }
  } catch {
    /* bozuk değer: varsayılan */
  }
  return d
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
  applyThemeColor(theme)
}

/** Tarayıcı çubuğu rengi: açık `--brand`, koyu `--bg` (tokens.css). */
const THEME_COLOR_LIGHT = '#0C66E4'
const THEME_COLOR_DARK = '#1D2125'
const DARK_QUERY = '(prefers-color-scheme: dark)'

function systemDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches
}

function applyThemeColor(theme: Theme) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) return
  const dark = theme === 'dark' || (theme === 'system' && systemDark())
  meta.setAttribute('content', dark ? THEME_COLOR_DARK : THEME_COLOR_LIGHT)
}

interface PreferenceState {
  theme: Theme
  motion: Motion
  setTheme: (t: Theme) => void
  setMotion: (m: Motion) => void
  browserNotify: BrowserNotifyPrefs
  setBrowserNotify: (patch: Partial<BrowserNotifyPrefs>) => void
  tab: TabPrefs
  setTab: (patch: Partial<TabPrefs>) => void
  /** İşler sayfasında son seçilen düzen (list/kanban/table/calendar/timeline); hiç seçilmediyse null. */
  starterTourSeen: boolean
  setStarterTourSeen: (v: boolean) => void
  issuesView: string | null
  setIssuesView: (v: string) => void
}

export const usePreferences = create<PreferenceState>((set, get) => ({
  theme: initialTheme(),
  motion: initialMotion(),
  browserNotify: initialBrowserNotify(),
  tab: initialTab(),
  starterTourSeen: read(STARTER_TOUR_KEY) === '1',
  setStarterTourSeen: (v) => {
    write(STARTER_TOUR_KEY, v ? '1' : '0')
    set({ starterTourSeen: v })
  },
  issuesView: read(ISSUES_VIEW_KEY),
  setIssuesView: (v) => {
    write(ISSUES_VIEW_KEY, v)
    set({ issuesView: v })
  },
  setTab: (patch) => {
    const next = { ...get().tab, ...patch }
    write(TAB_KEY, JSON.stringify(next))
    set({ tab: next })
  },
  setBrowserNotify: (patch) => {
    const next = { ...get().browserNotify, ...patch }
    write(BROWSER_NOTIFY_KEY, JSON.stringify(next))
    set({ browserNotify: next })
  },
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
  if (typeof window.matchMedia === 'function') {
    // Sistem tercihi değişince yalnız "system" seçiliyken güncelle.
    window.matchMedia(DARK_QUERY).addEventListener('change', () => {
      if (usePreferences.getState().theme === 'system') applyThemeColor('system')
    })
  }
}
