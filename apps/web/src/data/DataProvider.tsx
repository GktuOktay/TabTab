import { useEffect, useMemo, type ReactNode } from 'react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { onUnauthenticated } from '../repo'
import { createQueryClient } from './queryClient'
import { keys } from './keys'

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
