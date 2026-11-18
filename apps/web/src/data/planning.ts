import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Doc } from '@tabtab/domain'
import { useStore, type MockData } from '../mocks/store'
import { DATA_SOURCE, repo, type DocSummary, type PlanRecordKey } from '../repo'
import { keys } from './keys'

/** Planlama kayıtları (faz, iş paketi, amaç, ister, risk, teslim, rapor) ve belgeler. mock: store; http: sunucu (WP-3, B3). */
export type PlanKey = PlanRecordKey | 'docs'

const EMPTY: never[] = []

function useMockPlan<K extends PlanKey>(key: K, _enabled = true): MockData[K] {
  void _enabled
  return useStore((s) => s[key])
}

/** http: belgeler özet olarak gelir (gövde ayrı ekranda); ekranlar yalnız başlık, tür, görünürlük kullanır. */
const toDoc = (d: DocSummary): Doc => ({
  id: d.id,
  key: d.key,
  title: d.title,
  status: d.status,
  phaseId: null,
  projectId: d.projectId,
  visibility: d.visibility,
  links: { from: [], to: [] },
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
  parentId: null,
  isFolder: false,
  body: '',
})

function useHttpPlan<K extends PlanKey>(key: K, enabled = true): MockData[K] {
  const q = useQuery({
    queryKey: keys.list(`plan:${key}`),
    enabled,
    queryFn: async () => {
      const r = key === 'docs' ? await repo.docs.list() : await repo.planning.list(key as PlanRecordKey)
      if (!r.ok) throw Object.assign(new Error(r.reason), { status: r.status })
      return key === 'docs' ? (r.data as DocSummary[]).map(toDoc) : r.data
    },
  })
  return useMemo(() => (q.data ?? EMPTY) as unknown as MockData[K], [q.data])
}
/** Bir planlama türünün tüm kayıtları (görünürlüğü sunucu süzer; kapsamı çağıran uygular). `enabled=false`: sorgu yok. */
export const usePlanRecords: <K extends PlanKey>(key: K, enabled?: boolean) => MockData[K] = DATA_SOURCE === 'http' ? useHttpPlan : useMockPlan

export type QuickRequestInput = { text: string; projectId: string; lane: 'auto' | '1' | '2' | '3' }

/** Eski hızlı istek (sohbet kaydı üretir) yalnız mock modunda; http modunda hızlı yakalama `features/capture/CaptureDialog` (WP-10) ile sunucuya gider. */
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
