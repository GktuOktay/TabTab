import { useCallback, useEffect, useMemo, useState } from 'react'
import { DATA_SOURCE } from '../../repo'
import { createMockSetupApi, setupApi, type SetupApi, type SetupStatusT } from './setupApi'
import { SETUP_DONE_KEY } from './setupText'

let mockApi: SetupApi | undefined
const defaultApi = (): SetupApi => (DATA_SOURCE === 'http' ? setupApi() : (mockApi ??= createMockSetupApi()))

export const markSetupDone = (): void => {
  try {
    localStorage.setItem(SETUP_DONE_KEY, '1')
  } catch {
    /* depolama kapalı */
  }
}

/** Kurulum durumunu yükler; 401'i ayrı bildirir (girişe yönlendirme çağıranda). */
export function useSetupStatus(apiProp: SetupApi | undefined, deps: unknown) {
  const api = useMemo(() => apiProp ?? defaultApi(), [apiProp])
  const [st, setSt] = useState<SetupStatusT | null>(null)
  const [loadErr, setLoadErr] = useState<{ code: string; reason: string } | null>(null)
  const load = useCallback(async (): Promise<SetupStatusT | null> => {
    const r = await api.status()
    if (!r.ok) {
      setLoadErr({ code: r.code, reason: r.reason })
      return null
    }
    setLoadErr(null)
    setSt(r.data)
    if (r.data.complete) markSetupDone()
    return r.data
  }, [api])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load, deps])
  return { api, st, setSt, loadErr, load }
}
