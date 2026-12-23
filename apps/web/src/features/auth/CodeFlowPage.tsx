import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Button, Input, buttonClass } from '../../ui'
import { useSession } from '../../data'
import { repo } from '../../repo'
import { AuthLayout } from './AuthLayout'
import { RESET_CMD_DOCKER, RESET_CMD_STACK } from './loginCopy'
import { OriginNotice } from './originNotice'
import { useAuthStatus } from './useAuthStatus'

/**
 * Parola sıfırlama (ADR-0008): host konsolunda `reset-password` komutu (`loginCopy.ts`) ile üretilen tek kullanımlık kod + yeni parola.
 * Başarıda tüm oturumlar düşer; kullanıcı girişe yönlendirilir (oturum açılmaz).
 */
export function RecoveryPage() {
  const { status } = useSession()
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [errorCode, setErrorCode] = useState<string | undefined>()
  const auth = useAuthStatus()
  if (status === 'authenticated' && !done) return <Navigate replace to="/" />
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (code.trim().length < 8) return setError('Kod en az 8 karakter olmalı.')
    if (pw.length < 12) return setError('Parola en az 12 karakter olmalı.')
    if (pw !== pw2) return setError('Parolalar aynı değil.')
    setBusy(true)
    setError(null)
    setErrorCode(undefined)
    const r = await repo.auth.resetPassword(code.trim(), pw)
    setBusy(false)
    if (!r.ok) {
      setErrorCode(r.code)
      return setError(r.reason)
    }
    setCode('')
    setPw('')
    setPw2('')
    setDone(true)
  }
  if (done)
    return (
      <AuthLayout title="Parola sıfırlandı">
        <p className="auth-done" role="status">Yeni parolanız kaydedildi; tüm oturumlar kapatıldı. Şimdi giriş yapabilirsiniz.</p>
        <Link className={buttonClass({ variant: 'primary' })} to="/giris">Girişe git</Link>
      </AuthLayout>
    )
  return (
    <AuthLayout title="Parolamı unuttum" intro={<>Sunucu konsolunda <code>{RESET_CMD_DOCKER}</code> komutunu çalıştırın (<code>./stack</code> ile kurduysanız <code>{RESET_CMD_STACK}</code>); verdiği kodu ve yeni parolanızı girin.</>}>
      <form className="auth-form" onSubmit={(e) => void submit(e)} autoComplete="off">
        <Input label="Sıfırlama kodu" help="Kod tek kullanımlıktır ve 10 dakika geçerlidir. Komut eski parolanızı hemen kapatır; süre dolarsa yeniden çalıştırın." value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} required />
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
