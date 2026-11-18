import { useEffect, useMemo, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { onUnauthenticated } from '../repo'
import { fallbackInterval } from './live'
import { keys } from './keys'

/** B2: SSE canlıyken olaylar sorguları yeniler; bağlantı yokken 30 sn yedek yoklama + pencere odağı (spec-0002 K-45, §12.1). 401'de oturum anahtarı boşaltılır, AuthGate girişe yönlendirir. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, refetchInterval: fallbackInterval, retry: (n, e) => (e as { status?: number } | null)?.status === 429 && n < 4, retryDelay: (n) => Math.min(8_000, 1_000 * 2 ** n) } },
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
