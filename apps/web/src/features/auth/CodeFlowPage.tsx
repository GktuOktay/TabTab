import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Button, Input } from '../../ui'
import { useSession } from '../../data'
import { repo, type Result } from '../../repo'
import { AuthLayout } from './AuthLayout'

interface Props {
  title: string
  intro: string
  label: string
  help: string
  submitLabel: string
  run: (code: string) => Promise<Result<void>>
  /** true: başarıda oturum açılır (kurulum). false: kullanıcı girişe yönlendirilir (kurtarma, §20.4). */
  opensSession: boolean
}

function CodeFlow({ title, intro, label, help, submitLabel, run, opensSession }: Props) {
  const { status, refresh } = useSession()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  if (status === 'authenticated' && !done) return <Navigate replace to="/" />
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (code.trim().length < 8) {
      setError('Kod en az 8 karakter olmalı.')
      return
    }
    setBusy(true)
    setError(null)
    const r = await run(code.trim())
    setBusy(false)
    if (!r.ok) return setError(r.reason)
    setCode('')
    if (opensSession) refresh()
    else setDone(true)
  }
  if (done)
    return (
      <AuthLayout title={title}>
        <p className="auth-done" role="status">Yeni passkey kaydedildi. Şimdi giriş yapabilirsiniz.</p>
        <Link className="btn" to="/giris">Girişe git</Link>
      </AuthLayout>
    )
  return (
    <AuthLayout title={title} intro={intro}>
      <form className="auth-form" onSubmit={submit} autoComplete="off">
        <Input label={label} help={help} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} required />
        {error ? <p className="auth-error" role="alert">{error}</p> : null}
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? 'Bekleniyor...' : submitLabel}
        </Button>
      </form>
      <div className="auth-links">
        <Link to="/giris">Girişe dön</Link>
      </div>
    </AuthLayout>
  )
}

/** İlk kurulum: host konsolunda üretilen kayıt kodu + ilk passkey (§10.1). */
export function SetupPage() {
  return (
    <CodeFlow
      title="İlk kurulum"
      intro="Sunucu konsolunda üretilen kayıt kodunu girin; ardından ilk passkey'iniz kaydedilir."
      label="Kayıt kodu"
      help="Kod tek kullanımlıktır ve kısa süre geçerlidir."
      submitLabel="Passkey kaydet"
      run={(c) => repo.auth.enroll(c)}
      opensSession
    />
  )
}

/** Kurtarma: kurtarma kodu + yeni passkey; oturum açmaz (§20.4). */
export function RecoveryPage() {
  return (
    <CodeFlow
      title="Kurtarma"
      intro="Sunucu konsolundaki kurtarma komutunun verdiği kodu girin; yeni bir passkey kaydedilir."
      label="Kurtarma kodu"
      help="Eski passkey'ler kurtarma sonrası incelemeye alınır."
      submitLabel="Yeni passkey kaydet"
      run={(c) => repo.auth.recover(c)}
      opensSession={false}
    />
  )
}
