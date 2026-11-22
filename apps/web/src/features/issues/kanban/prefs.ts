import { create } from 'zustand'

// Kanban tarayıcı tercihi: daraltılmış sütunlar (yalnız görünüm durumu). WIP sınırı sunucudadır (`issue_state.wip_limit`); arayüz yalnız gösterir.

const KEY = 'tabtab-kanban'

interface Store {
  collapsed: Record<string, boolean>
  toggleCollapsed: (key: string) => void
}

function readRaw(): { collapsed?: unknown } | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { collapsed?: unknown } | null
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

/** WIP aşıldı mı: sınır tanımlıysa ve sayı sınırı geçtiyse. */
export const wipExceeded = (count: number, limit: number | undefined | null): boolean => limit !== undefined && limit !== null && limit > 0 && count > limit
