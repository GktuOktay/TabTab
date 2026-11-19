import { create } from 'zustand'

// "Claude yazıyor…" göstergesi (Runner): sunucu `runner.started` / `runner.finished` olaylarını (kayıt türü + kimliği) bu
// durumda tutar; sohbet kutusu kendi kaydının anahtarına bakar. Durum yalnız bellektedir: sayfa yenilenince ya da olay
// akışı kopup yeniden kurulunca (`reset`, bağlantı düşüşü) boşaltılır, böylece kalıcı bir "yazıyor" takılı kalmaz.

export const typingKey = (recordType: string, recordId: string): string => `${recordType}:${recordId}`

interface TypingState {
  keys: ReadonlySet<string>
  start: (recordType: string, recordId: string) => void
  finish: (recordType: string, recordId: string) => void
  clear: () => void
}

export const useTyping = create<TypingState>((set, get) => ({
  keys: new Set<string>(),
  start: (recordType, recordId) => {
    const k = typingKey(recordType, recordId)
    if (!get().keys.has(k)) set({ keys: new Set([...get().keys, k]) })
  },
  finish: (recordType, recordId) => {
    const k = typingKey(recordType, recordId)
    if (!get().keys.has(k)) return
    const next = new Set(get().keys)
    next.delete(k)
    set({ keys: next })
  },
  clear: () => {
    if (get().keys.size > 0) set({ keys: new Set<string>() })
  },
}))
