import { useEffect, useState, type ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { DATA_SOURCE } from '../../repo'
import { SETUP_DONE_KEY } from './setupText'


function doneFlag(): boolean {
  try {
    return localStorage.getItem(SETUP_DONE_KEY) === '1'
  } catch {
    return false
  }
}

type State = 'checking' | 'wizard' | 'pass'

/**
 * Gerekli kurulum adımları bitene kadar `/baslangic`a yönlendirir. Yalnız http modunda ve tamamlanma işareti yokken `GET /setup` sorar.
 * 401 (kurulum bitmiş, giriş yok) ya da ağ hatası geçirir: giriş ekranı kendi işini yapar. zod gerektiren istemci ana pakete girmesin
 * diye yalnız gerektiğinde dinamik yüklenir.
 */
export function SetupGate({ children, check }: { children: ReactNode; /** Test: durum denetimi. */ check?: () => Promise<'wizard' | 'pass'> }) {
  const [state, setState] = useState<State>(() => (check || (DATA_SOURCE === 'http' && !doneFlag()) ? 'checking' : 'pass'))
  useEffect(() => {
    if (state !== 'checking') return
    let live = true
    const run = check ?? (async () => {
      const { setupApi } = await import('./setupApi')
      const r = await setupApi().status()
      if (r.ok && r.data.complete) {
        try {
          localStorage.setItem(SETUP_DONE_KEY, '1')
        } catch {
          /* depolama kapalı */
        }
      }
      return r.ok && !r.data.complete ? ('wizard' as const) : ('pass' as const)
    })
    run().then(
      (s) => live && setState(s),
      () => live && setState('pass'),
    )
    return () => {
      live = false
    }
  }, [state, check])
  if (state === 'checking') return <main className="auth-page"><p role="status" className="subtle">Yükleniyor…</p></main>
  if (state === 'wizard') return <Navigate replace to="/baslangic" />
  return <>{children}</>
}
