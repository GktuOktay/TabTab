import { create } from 'zustand'

// Kanban tarayıcı tercihi: daraltılmış sütunlar (yalnız görünüm durumu). WIP sınırı artık sunucuda (`issue_state.wip_limit`,
// sütun başlığı menüsünden CEO değiştirir); eski tarayıcı değerleri `takeLegacyWip` ile bir kez sunucuya taşınır.

const KEY = 'tabtab-kanban'

interface Store {
  collapsed: Record<string, boolean>
  toggleCollapsed: (key: string) => void
}

function readRaw(): { wip?: unknown; collapsed?: unknown } | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { wip?: unknown; collapsed?: unknown } | null
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}
function writeCollapsed(collapsed: Record<string, boolean>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ collapsed }))
  } catch {
    /* yazılamazsa oturumda kalır */
  }
}

function loadCollapsed(): Record<string, boolean> {
  const c = readRaw()?.collapsed
  return c && typeof c === 'object' ? (c as Record<string, boolean>) : {}
}

export const useKanbanPrefs = create<Store>()((set, get) => ({
  collapsed: loadCollapsed(),
  toggleCollapsed: (key) => {
    const collapsed = { ...get().collapsed }
    if (collapsed[key]) delete collapsed[key]
    else collapsed[key] = true
    writeCollapsed(collapsed)
    set({ collapsed })
  },
}))

/** Eski yerel WIP değerleri: anahtar `<proje kimliği | all>:<durum kısa adı>`. Yoksa boş. */
export function readLegacyWip(): Array<{ projectId: string; slug: string; limit: number }> {
  const w = readRaw()?.wip
  if (!w || typeof w !== 'object') return []
  const out: Array<{ projectId: string; slug: string; limit: number }> = []
  for (const [k, v] of Object.entries(w as Record<string, unknown>)) {
    const i = k.indexOf(':')
    const n = typeof v === 'number' ? Math.floor(v) : 0
    // `all:` anahtarı projelerin toplamına bağlıydı; sunucuda sınır proje başınadır, bu yüzden taşınmaz.
    if (i > 0 && n > 0 && k.slice(0, i) !== 'all') out.push({ projectId: k.slice(0, i), slug: k.slice(i + 1), limit: n })
  }
  return out
}
/** Taşıma bitince eski WIP değerlerini siler (daraltma durumu kalır). */
export function clearLegacyWip(): void {
  writeCollapsed(loadCollapsed())
}

/** WIP aşıldı mı: sınır tanımlıysa ve sayı sınırı geçtiyse. */
export const wipExceeded = (count: number, limit: number | undefined | null): boolean => limit !== undefined && limit !== null && limit > 0 && count > limit
