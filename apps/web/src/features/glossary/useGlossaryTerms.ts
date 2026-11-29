import { useCallback, useEffect, useState } from 'react'
import { glossaryApi, type GlossaryApi, type GlossaryTermT } from './glossaryApi'

/** Projenin sözlüğü (yükleme hatası sessizdir: belge yine okunur). `enabled=false`: istek yok. */
export function useGlossaryTerms(projectId: string | undefined, enabled = true, api: GlossaryApi = glossaryApi()): { terms: GlossaryTermT[]; reload: () => void } {
  const [terms, setTerms] = useState<GlossaryTermT[]>([])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!enabled || !projectId) return undefined
    let live = true
    void api.list({ project: projectId }).then((r) => {
      if (live) setTerms(r.ok ? r.data : [])
    })
    return () => {
      live = false
    }
  }, [api, projectId, enabled, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { terms: enabled && projectId ? terms : [], reload }
}
