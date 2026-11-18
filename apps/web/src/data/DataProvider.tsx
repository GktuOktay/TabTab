import { useEffect, useMemo, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { onUnauthenticated } from '../repo'
import { keys } from './keys'

/** B1: 30 sn yeniden doğrulama + pencere odağı (§12.1). 401'de oturum anahtarı boşaltılır, AuthGate girişe yönlendirir. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: false } },
  })
}

export function DataProvider({ children, client }: { children: ReactNode; client?: QueryClient }) {
  const qc = useMemo(() => client ?? createQueryClient(), [client])
  useEffect(
    () =>
      onUnauthenticated(() => {
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] })
        qc.setQueryData(keys.me, null)
      }),
    [qc],
  )
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}
