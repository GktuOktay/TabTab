import { create } from 'zustand'
import { DEFAULT_NOTIFY_PREFS, decideDelivery, type NotifyChannelId, type NotifyPrefsValue } from '@tabtab/domain'
import { repo } from '../repo'

/** WP-13: sunucudaki bildirim tercihlerinin istemci önbelleği (kanal, sessiz saat, proje susturma). Tek doğruluk kaynağı sunucudur. */
interface NotifyPrefsState {
  /** `null`: henüz yüklenmedi (tarayıcı bildirimi yerel yedek kurala döner). */
  prefs: NotifyPrefsValue | null
  error: string | null
  load: () => Promise<void>
  save: (next: NotifyPrefsValue) => Promise<boolean>
}

export const useServerNotifyPrefs = create<NotifyPrefsState>((set, get) => ({
  prefs: null,
  error: null,
  load: async () => {
    const r = await repo.notifications.prefs()
    if (r.ok) set({ prefs: r.data, error: null })
    else set({ error: r.reason })
  },
  save: async (next) => {
    const before = get().prefs
    set({ prefs: next }) // iyimser: anahtar hemen döner
    const r = await repo.notifications.savePrefs(next)
    if (r.ok) {
      set({ prefs: r.data, error: null })
      return true
    }
    set({ prefs: before, error: r.reason })
    return false
  },
}))

export const prefsOrDefault = (p: NotifyPrefsValue | null): NotifyPrefsValue => p ?? DEFAULT_NOTIFY_PREFS

/** Tarayıcı bildirimi bu öğe için gösterilsin mi (kanal + proje susturma + sessiz saat + acil onay istisnası). */
export function browserAllowed(prefs: NotifyPrefsValue, ctx: { channel: NotifyChannelId; projectId: string | null; urgentApproval: boolean; at?: Date }): boolean {
  return decideDelivery(prefs, { channel: ctx.channel, projectId: ctx.projectId, urgentApproval: ctx.urgentApproval, at: ctx.at ?? new Date() }).browser
}
