import { useEffect, useState } from 'react'
import { repo } from '../../repo'
import type { AuthStatus } from '../../repo/types'

/** Kimliksiz `auth/status`'u bir kez okur; gelene (ya da hataya) dek `null`. `enabled=false` ise istek atılmaz. */
export function useAuthStatus(enabled = true): AuthStatus | null {
  const [auth, setAuth] = useState<AuthStatus | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void repo.auth.status().then((r) => {
      if (live && r.ok) setAuth(r.data)
    })
    return () => {
      live = false
    }
  }, [enabled])
  return auth
}
