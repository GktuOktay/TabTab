import { create } from 'zustand'

// Sohbet kutusu durumu: hangi kayıt sohbetleri açık/küçültülmüş. Gezinme boyunca tarayıcıda (localStorage) kalır; depolama
// kapalı/engelli olabilir (özel pencere, temizlenmiş site verisi), bu yüzden her okuma/yazma try/catch içindedir ve ekran onsuz da doğru çalışır.

export const DOCK_STORAGE_KEY = 'tabtab.chatdock.v1'
/** Yan yana en çok açık kutu; fazlası küçültülmüş çip olarak kalır. */
export const MAX_OPEN_BOXES = 3
/** Hiç düşmeyen üst sınır: kutu + çip toplamı (eskiler kapanır). */
const MAX_TOTAL = 12

export interface DockBox {
  id: string
  min: boolean
}

interface Persisted {
  boxes: DockBox[]
}

function load(): DockBox[] {
  try {
    const raw = localStorage.getItem(DOCK_STORAGE_KEY)
    if (!raw) return []
    const v = JSON.parse(raw) as Partial<Persisted>
    if (!Array.isArray(v.boxes)) return []
    return v.boxes.filter((b): b is DockBox => typeof b?.id === 'string' && typeof b.min === 'boolean').slice(-MAX_TOTAL)
  } catch {
    return []
  }
}

function save(boxes: DockBox[]): void {
  try {
    localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify({ boxes } satisfies Persisted))
  } catch {
    /* depolama yok: oturum içinde çalışmaya devam eder */
  }
}

export interface DockState {
  boxes: DockBox[]
  listOpen: boolean
  /** Kullanıcı eyleminden açılan kutunun yazma alanı odaklanır (sayfa yenilemede odak çalınmaz). */
  focusId: string | null
  open: (id: string) => void
  close: (id: string) => void
  minimize: (id: string) => void
  setList: (open: boolean) => void
  clearFocus: () => void
  /** Artık görünmeyen (silinmiş/kapsam dışı) kanalların kutularını düşürür. */
  prune: (valid: ReadonlySet<string>) => void
}

export const useDock = create<DockState>((set, get) => ({
  boxes: load(),
  listOpen: false,
  focusId: null,
  open: (id) => {
    const rest = get().boxes.filter((b) => b.id !== id)
    set({ boxes: [...rest, { id, min: false }].slice(-MAX_TOTAL), listOpen: false, focusId: id })
  },
  close: (id) => set({ boxes: get().boxes.filter((b) => b.id !== id) }),
  minimize: (id) => set({ boxes: get().boxes.map((b) => (b.id === id ? { ...b, min: true } : b)) }),
  setList: (listOpen) => set({ listOpen }),
  clearFocus: () => set({ focusId: null }),
  prune: (valid) => {
    const next = get().boxes.filter((b) => valid.has(b.id))
    if (next.length !== get().boxes.length) set({ boxes: next })
  },
}))

useDock.subscribe((s, prev) => {
  if (s.boxes !== prev.boxes) save(s.boxes)
})

/** Verilen kutular içinden ekranda açık görünecekler (en yeni `max` tanesi) ve çip olacaklar. */
export function layoutBoxes(boxes: readonly DockBox[], max: number): { shown: DockBox[]; chips: DockBox[] } {
  const expanded = boxes.filter((b) => !b.min)
  const shown = expanded.slice(-Math.max(1, max))
  const shownIds = new Set(shown.map((b) => b.id))
  return { shown, chips: boxes.filter((b) => !shownIds.has(b.id)) }
}
