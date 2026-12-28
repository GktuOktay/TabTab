import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DATA_SOURCE, repo, type Result, type Session } from '../repo'
import { keys } from './keys'

export interface SessionState {
  status: 'loading' | 'authenticated' | 'unauthenticated' | 'error'
  session: Session | null
  error?: string
  /** Giriş/kurulum sonrası oturumu yeniden okutur. */
  refresh: () => void
  /** Çıkış: sunucu oturumunu kapatır ve önbelleği boşaltır. Kapatılamazsa oturum ve veri kalır, hata döner. */
  logout: () => Promise<Result<void>>
}

const MOCK: SessionState = { status: 'authenticated', session: { kind: 'ceo', customerView: false }, refresh: () => undefined, logout: async () => ({ ok: true, data: undefined }) }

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
      throw Object.assign(new Error(r.reason), { rateLimited: r.status === 429 })
    },
    staleTime: 60_000,
    // Hız sınırı (429) kalıcı hata sayılmaz: üstel beklemeyle yeniden denenir, ekranda "Yükleniyor" kalır.
    retry: (n, e) => (e as { rateLimited?: boolean }).rateLimited === true && n < 6,
    retryDelay: (n) => Math.min(10_000, 1_000 * 2 ** n),
  })
  const refresh = useCallback(() => void qc.invalidateQueries({ queryKey: keys.me }), [qc])
  const logout = async () => {
    const r = await repo.auth.logout()
    if (!r.ok && r.code !== 'unauthenticated') return r
    qc.removeQueries({ predicate: (x) => x.queryKey[0] !== keys.me[0] })
    qc.setQueryData(keys.me, null)
    return { ok: true as const, data: undefined }
  }
  if (q.isPending) return { status: 'loading', session: null, refresh, logout }
  // Açık oturumdayken yeniden okuma hatası (ağ, 5xx) ekranı değiştirmez (spec-0025 REQ-15: anahtar ekranı kaybolmasın); 401 veri `null` yapar.
  if (q.isError && !q.data) return { status: 'error', session: null, error: q.error.message, refresh, logout }
  return { status: q.data ? 'authenticated' : 'unauthenticated', session: q.data, refresh, logout }
}

/** Oturum durumu. Mock modunda hep açık (giriş ekranı yok). */
export const useSession: () => SessionState = DATA_SOURCE === 'http' ? useHttpSession : useMockSession
