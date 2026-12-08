import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { Button, Input, PasswordInput } from '../../ui'
import { useSession } from '../../data'
import { repo } from '../../repo'
import { AuthLayout } from './AuthLayout'
import { OriginNotice, PasskeyHint } from './originNotice'
import { useAuthStatus } from './useAuthStatus'

/** Giriş: kullanıcı adı + parola (ADR-0008). Passkey kayıtlıysa ek yöntem olarak sunulur. Gelen adres (`from`) korunur; 401 sonrası kaldığı yere döner. */
export function LoginPage() {
  const { status, refresh } = useSession()
  const loc = useLocation()
  const from = (loc.state as { from?: string } | null)?.from ?? '/'
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorCode, setErrorCode] = useState<string | undefined>()
  const auth = useAuthStatus()
  if (status === 'authenticated') return <Navigate replace to={from} />
  // Süper admin henüz yok: ilk kurulum sihirbazının ilk adımı.
  if (auth && !auth.adminExists) return <Navigate replace to="/baslangic" />

  const fail = (r: { code: string; reason: string }) => {
    setErrorCode(r.code)
    setError(r.reason)
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) return setError('Kullanıcı adı ve parola gerekli.')
    setBusy(true)
    setError(null)
    setErrorCode(undefined)
    const r = await repo.auth.login(username.trim(), password)
    setBusy(false)
    if (r.ok) {
      setPassword('')
      refresh()
    } else fail(r)
  }
  const passkey = async () => {
    setBusy(true)
    setError(null)
    setErrorCode(undefined)
    const r = await repo.auth.loginWithPasskey()
    setBusy(false)
    if (r.ok) refresh()
    else fail(r)
  }
  return (
    <AuthLayout title="Giriş" intro="Süper admin kullanıcı adı ve parolanızla giriş yapın." art enter>
      <form className="auth-form" onSubmit={(e) => void submit(e)}>
        <Input label="Kullanıcı adı" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" spellCheck={false} autoFocus required />
        <PasswordInput label="Parola" showLabel="Karakterleri göster" hideLabel="Karakterleri göster" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        {errorCode === 'origin' ? <OriginNotice code={errorCode} canonicalOrigin={auth?.canonicalOrigin} /> : error ? <p className="auth-error" role="alert">{error}</p> : null}
        <Button variant="primary" type="submit" loading={busy}>
          {busy ? 'Bekleniyor...' : 'Giriş yap'}
        </Button>
        {auth?.passkeyLogin ? (
          <Button type="button" onClick={() => void passkey()} disabled={busy}>
            Passkey ile giriş yap
          </Button>
        ) : null}
        <PasskeyHint auth={auth} />
      </form>
      <div className="auth-links">
        <Link to="/kurtarma">Parolamı unuttum</Link>
        <Link to="/baslangic">Kurulum</Link>
      </div>
    </AuthLayout>
  )
}
