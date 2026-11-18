import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DATA_SOURCE, repo, type Session } from '../repo'
import { keys } from './keys'

export interface SessionState {
  status: 'loading' | 'authenticated' | 'unauthenticated' | 'error'
  session: Session | null
  error?: string
  /** Giriş/kurulum sonrası oturumu yeniden okutur. */
  refresh: () => void
  /** Çıkış: sunucu oturumunu kapatır ve önbelleği boşaltır. */
  logout: () => Promise<void>
}

const MOCK: SessionState = { status: 'authenticated', session: { kind: 'ceo', customerView: false }, refresh: () => undefined, logout: async () => undefined }

function useMockSession(): SessionState {
  return MOCK
}

function useHttpSession(): SessionState {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: keys.me,
    queryFn: async (): Promise<Session | null> => {
      const r = await repo.auth.me()
      if (r.ok) return r.data
      if (r.code === 'unauthenticated') return null
      throw new Error(r.reason)
    },
    staleTime: 60_000,
  })
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.me })
  const logout = async () => {
    await repo.auth.logout()
    qc.removeQueries({ predicate: (x) => x.queryKey[0] !== keys.me[0] })
    qc.setQueryData(keys.me, null)
  }
  if (q.isPending) return { status: 'loading', session: null, refresh, logout }
  if (q.isError) return { status: 'error', session: null, error: q.error.message, refresh, logout }
  return { status: q.data ? 'authenticated' : 'unauthenticated', session: q.data, refresh, logout }
}

/** Oturum durumu. Mock modunda hep açık (giriş ekranı yok). */
export const useSession: () => SessionState = DATA_SOURCE === 'http' ? useHttpSession : useMockSession
