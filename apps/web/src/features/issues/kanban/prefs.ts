import { create } from 'zustand'

// Kanban tercihleri (tarayıcıda kalıcı): proje başına durum başına WIP sınırı ve daraltılmış sütunlar.
// WIP anahtarı: `<kapsam>:<sütun>`; kapsam tek proje seçiliyse proje kimliği, aksi halde `all`.

const KEY = 'tabtab-kanban'

interface Persisted {
  wip: Record<string, number>
  collapsed: Record<string, boolean>
}
interface Store extends Persisted {
  setWip: (key: string, limit: number | null) => void
  toggleCollapsed: (key: string) => void
}

function load(): Persisted {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Persisted> | null
    if (v && typeof v === 'object') return { wip: v.wip && typeof v.wip === 'object' ? v.wip : {}, collapsed: v.collapsed && typeof v.collapsed === 'object' ? v.collapsed : {} }
  } catch {
    /* bozuk değer: varsayılan */
  }
  return { wip: {}, collapsed: {} }
}
const save = (p: Persisted) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    /* yazılamazsa oturumda kalır */
  }
}

export const useKanbanPrefs = create<Store>()((set, get) => ({
  ...load(),
  setWip: (key, limit) => {
    const wip = { ...get().wip }
    if (limit === null || limit <= 0) delete wip[key]
    else wip[key] = Math.floor(limit)
    save({ wip, collapsed: get().collapsed })
    set({ wip })
  },
  toggleCollapsed: (key) => {
    const collapsed = { ...get().collapsed }
    if (collapsed[key]) delete collapsed[key]
    else collapsed[key] = true
    save({ wip: get().wip, collapsed })
    set({ collapsed })
  },
}))

/** WIP aşıldı mı: sınır tanımlıysa ve sayı sınırı geçtiyse. */
export const wipExceeded = (count: number, limit: number | undefined): boolean => limit !== undefined && limit > 0 && count > limit
