import { useStore, type MockData } from '../mocks/store'
import { DATA_SOURCE } from '../repo'

/** Henüz sunucuya taşınmamış türler (B2-B3: belge, ister, amaç, teslim, risk, rapor, faz, iş paketi). mock: store; http: boş. */
export type B2Key = 'docs' | 'requirements' | 'goals' | 'deliveries' | 'risks' | 'reports' | 'phases' | 'workPackages'

const EMPTY: never[] = []

function useMockB2<K extends B2Key>(key: K): MockData[K] {
  return useStore((s) => s[key])
}
function useHttpB2<K extends B2Key>(): MockData[K] {
  return EMPTY as unknown as MockData[K]
}
export const useB2Records: <K extends B2Key>(key: K) => MockData[K] = DATA_SOURCE === 'http' ? useHttpB2 : useMockB2

export type QuickRequestInput = { text: string; projectId: string; lane: 'auto' | '1' | '2' | '3' }

/** Hızlı istek (sohbet kaydı üretir) B2'dedir: http modunda null (arayüz "yakında (B2)" der). */
function useMockQuickRequest(): ((input: QuickRequestInput) => void) | null {
  return useStore((s) => s.createQuickRequest)
}
function useHttpQuickRequest(): ((input: QuickRequestInput) => void) | null {
  return null
}
export const useQuickRequest: () => ((input: QuickRequestInput) => void) | null = DATA_SOURCE === 'http' ? useHttpQuickRequest : useMockQuickRequest

/** Bildirim ayarı (matris, sessiz saatler) tarayıcıda yerel durur (sunucuya yazılmaz): iki modda da store. */
export function useNotifPrefs() {
  const prefs = useStore((s) => s.prefs)
  const setPrefs = useStore((s) => s.setNotifPrefs)
  return [prefs, setPrefs] as const
}
