import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { Button, Input } from '../../ui'
import { useSession } from '../../data'
import { repo } from '../../repo'
import { AuthLayout } from './AuthLayout'
import { FORGOT, RESET_CMD_DOCKER, RESET_CMD_STACK } from './loginCopy'
import { OriginNotice } from './originNotice'
import { RecoveryKey } from './RecoveryKey'
import { useAuthStatus } from './useAuthStatus'

/**
 * Parola sıfırlama (ADR-0008, spec-0025): kurtarma anahtarı ya da son çare olarak `reset-password` kodu + yeni parola.
 * Başarıda tüm oturumlar düşer ve yeni anahtar bir kez gösterilir; devam düğmesi girişe götürür (oturum açılmaz).
 */
export function RecoveryPage() {
  const { status } = useSession()
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shortSecret, setShortSecret] = useState(false)
  const [issued, setIssued] = useState<string | null>(null)
  const navigate = useNavigate()
  const [errorCode, setErrorCode] = useState<string | undefined>()
  const auth = useAuthStatus()
  if (status === 'authenticated' && issued === null) return <Navigate replace to="/" />
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setShortSecret(code.trim().length < 8)
    if (code.trim().length < 8) return setError(null)
    if (pw.length < 12) return setError('Parola en az 12 karakter olmalı.')
    if (pw !== pw2) return setError('Parolalar aynı değil.')
    setBusy(true)
    setError(null)
    setErrorCode(undefined)
    const r = await repo.auth.resetPassword(code.trim(), pw)
    setBusy(false)
    if (!r.ok) {
      setErrorCode(r.code)
      // `bad_response` ya da 5xx: sonuç bilinmiyor; parola değişmiş ve yeni anahtar görülmemiş olabilir.
      return setError(r.code === 'unauthenticated' ? FORGOT.rejected : r.code === 'network' || r.code === 'bad_response' || (r.status ?? 0) >= 500 ? FORGOT.noResponse : r.reason)
    }
    setCode('')
    setPw('')
    setPw2('')
    setIssued(r.data.recoveryKey)
  }
  if (issued !== null)
    return (
      <AuthLayout title={FORGOT.title}>
        <p className="auth-done" role="status">{FORGOT.done}</p>
        <RecoveryKey recoveryKey={issued} continueLabel={FORGOT.toLogin} onDone={() => navigate('/giris', { replace: true })} />
      </AuthLayout>
    )
  return (
    <AuthLayout title="Parolamı unuttum" intro={FORGOT.introKey}>
      <p>
        {FORGOT.introCommandBefore} <code>{RESET_CMD_DOCKER}</code> (<code>./stack</code> ile kurduysanız <code>{RESET_CMD_STACK}</code>) {FORGOT.introCommandAfter}
      </p>
      <form className="auth-form" onSubmit={(e) => void submit(e)} autoComplete="off">
        <Input label={FORGOT.secretLabel} value={code} onChange={(e) => setCode(e.target.value)} error={shortSecret ? FORGOT.secretShort : undefined} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <Input label="Yeni parola" type="password" help="En az 12 karakter." value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required />
        <Input label="Yeni parola (tekrar)" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" required />
        {errorCode === 'origin' ? <OriginNotice code={errorCode} canonicalOrigin={auth?.canonicalOrigin} /> : error ? <p className="auth-error" role="alert">{error}</p> : null}
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? 'Bekleniyor...' : 'Parolayı sıfırla'}
        </Button>
      </form>
      <div className="auth-links">
        <Link to="/giris">Girişe dön</Link>
      </div>
    </AuthLayout>
  )
}
