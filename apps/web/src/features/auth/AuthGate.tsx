import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useSession } from '../../data'
import { AuthLayout } from './AuthLayout'
import { Button } from '../../ui'

/** Oturum yoksa giriş ekranına yönlendirir (yalnız `401 unauthenticated`, §12.1). Mock modunda şeffaf. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { status, error, refresh } = useSession()
  const loc = useLocation()
  if (status === 'loading')
    return (
      <AuthLayout title="Yükleniyor" busy>
        <p role="status">Oturum denetleniyor...</p>
      </AuthLayout>
    )
  if (status === 'error')
    return (
      <AuthLayout title="Bağlanılamadı">
        <p className="auth-error" role="alert">{error ?? 'Sunucuya ulaşılamadı.'}</p>
        <Button onClick={refresh}>Yeniden dene</Button>
      </AuthLayout>
    )
  if (status === 'unauthenticated') return <Navigate replace to="/giris" state={{ from: `${loc.pathname}${loc.search}` }} />
  return <>{children}</>
}
