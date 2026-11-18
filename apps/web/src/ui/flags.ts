import { create } from 'zustand'

/** Kanal: renk ve ikonu belirler. soru=turkuaz, onay=sarı, bildirim=mavi, basari=yeşil, hata=kırmızı. */
export type FlagChannel = 'soru' | 'onay' | 'bildirim' | 'basari' | 'hata'

export interface FlagAction {
  label: string
  onClick?: () => void
}

export interface FlagInput {
  channel: FlagChannel
  title: string
  description?: string
  actions?: FlagAction[]
  /** Acil: dolu zemin, kendiliğinden kapanmaz. Varsayılan: onay ve hata acildir. */
  urgent?: boolean
  /** Gruplama anahtarı; verilmezse kanal+başlık. */
  groupKey?: string
}

export interface FlagItem extends Required<Pick<FlagInput, 'channel' | 'title'>> {
  id: number
  description?: string
  actions: FlagAction[]
  urgent: boolean
  groupKey: string
  /** Aynı işten gelen kayıt sayısı (1 = tek). */
  count: number
  createdAt: number
}

export const MAX_FLAGS = 3
export const GROUP_WINDOW_MS = 10_000
const URGENT_BY_DEFAULT: Record<FlagChannel, boolean> = { soru: false, onay: true, bildirim: false, basari: false, hata: true }

interface FlagState {
  flags: FlagItem[]
  /** Normal flag ömrü (sn): 5 / 8 / 15. */
  lifeSeconds: number
  /** Acil flag geldikçe artar (zil sallanması için). */
  ringTick: number
  push: (input: FlagInput) => number
  dismiss: (id: number) => void
  clear: () => void
  setLife: (s: number) => void
}

let nextId = 1

export const useFlagStore = create<FlagState>((set, get) => ({
  flags: [],
  lifeSeconds: 8,
  ringTick: 0,
  push: (input) => {
    const urgent = input.urgent ?? URGENT_BY_DEFAULT[input.channel]
    const groupKey = input.groupKey ?? `${input.channel}:${input.title}`
    const now = Date.now()
    const existing = get().flags.find((f) => f.groupKey === groupKey && now - f.createdAt < GROUP_WINDOW_MS)
    if (existing) {
      set((s) => ({ flags: s.flags.map((f) => (f.id === existing.id ? { ...f, count: f.count + 1, createdAt: now } : f)) }))
      return existing.id
    }
    const id = nextId++
    const item: FlagItem = {
      id,
      channel: input.channel,
      title: input.title,
      description: input.description,
      actions: input.actions ?? [],
      urgent,
      groupKey,
      count: 1,
      createdAt: now,
    }
    set((s) => ({
      flags: [...s.flags, item].slice(-MAX_FLAGS),
      ringTick: urgent ? s.ringTick + 1 : s.ringTick,
    }))
    return id
  },
  dismiss: (id) => set((s) => ({ flags: s.flags.filter((f) => f.id !== id) })),
  clear: () => set({ flags: [] }),
  setLife: (lifeSeconds) => set({ lifeSeconds }),
}))

/** Bileşen dışından (store eylemleri) flag göstermek için. */
export function pushFlag(input: FlagInput): number {
  return useFlagStore.getState().push(input)
}

/** Bileşenlerde flag göstermek için: `const { push } = useFlags()`. */
export function useFlags() {
  const push = useFlagStore((s) => s.push)
  const dismiss = useFlagStore((s) => s.dismiss)
  const flags = useFlagStore((s) => s.flags)
  const lifeSeconds = useFlagStore((s) => s.lifeSeconds)
  const setLife = useFlagStore((s) => s.setLife)
  return { push, dismiss, flags, lifeSeconds, setLife }
}
