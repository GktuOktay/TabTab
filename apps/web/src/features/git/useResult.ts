import { useEffect, useState } from 'react'
import type { Result } from '../../repo'

/** Tek okuma: `load` değişince yeniden okur. `retry` yükleniyor durumuna döner, `refresh` eldeki veriyi tutar. `load` `useCallback` ile verilir. */
export function useResult<T>(load: () => Promise<Result<T>>) {
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<{ load: typeof load; result: Result<T> } | null>(null)
  useEffect(() => {
    let live = true
    void load().then((result) => {
      if (live) setState({ load, result })
    })
    return () => {
      live = false
    }
  }, [load, tick])
  const result = state?.load === load ? state.result : undefined
  return {
    result,
    refresh: () => setTick((t) => t + 1),
    retry: () => {
      setState(null)
      setTick((t) => t + 1)
    },
    set: (data: T) => setState({ load, result: { ok: true, data } }),
  }
}
