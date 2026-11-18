import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { Button } from '../../ui'
import { useSession } from '../../data'
import { repo } from '../../repo'
import { AuthLayout } from './AuthLayout'

/** Giriş: passkey. Gelen adres (`from`) korunur; 401 sonrası kaldığı yere döner. */
export function LoginPage() {
  const { status, refresh } = useSession()
  const loc = useLocation()
  const from = (loc.state as { from?: string } | null)?.from ?? '/'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (status === 'authenticated') return <Navigate replace to={from} />
  const go = async () => {
    setBusy(true)
    setError(null)
    const r = await repo.auth.login()
    setBusy(false)
    if (r.ok) refresh()
    else setError(r.reason)
  }
  return (
    <AuthLayout title="Giriş" intro="Passkey ile giriş yapın. Parola yoktur.">
      <div className="auth-form">
        {error ? <p className="auth-error" role="alert">{error}</p> : null}
        <Button variant="primary" onClick={go} disabled={busy}>
          {busy ? 'Bekleniyor...' : 'Passkey ile giriş yap'}
        </Button>
      </div>
      <div className="auth-links">
        <Link to="/kurulum">İlk kurulum</Link>
        <Link to="/kurtarma">Passkey'imi kaybettim</Link>
      </div>
    </AuthLayout>
  )
}
