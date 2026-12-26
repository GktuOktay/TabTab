import { useCallback, useEffect, useRef, useState } from 'react'
import { KeyRound, Pencil, Plus } from 'lucide-react'
import { useCustomerView, useSession } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { Button, Card, ConfirmDialog, EmptyState, Input, Modal, PasswordInput, pushFlag } from '../../ui'
import { fullDate } from '../../mocks/format'
import { createMockSecurityApi, DEVICE_LABEL, securityApi, type CredentialItem, type KeyStatus, type SecurityApi } from './securityApi'
import { RK, SEC_KEY } from '../auth/loginCopy'
import { RecoveryKey } from '../auth/RecoveryKey'
import './dashboard.css'

let mock: SecurityApi | undefined
const defaultApi = (): SecurityApi => (DATA_SOURCE === 'http' ? securityApi() : (mock ??= createMockSecurityApi()))

/** Parola gücü: 0 (boş) – 4. Uzunluk ve çeşitlilik; yalnız yol gösterir, kuralı (en az 12) ayrıca denetlenir. */
function passwordStrength(pw: string): { level: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { level: 0, label: '' }
  const kinds = [/[a-zçğıöşü]/, /[A-ZÇĞİÖŞÜ]/, /\d/, /[^A-Za-z0-9çğıöşüÇĞİÖŞÜ]/].filter((r) => r.test(pw)).length
  let n = pw.length >= 16 ? 2 : pw.length >= 12 ? 1 : 0
  n += kinds >= 3 ? 2 : kinds === 2 ? 1 : 0
  if (/^(.)\1+$/.test(pw)) n = 0
  const level = Math.max(1, Math.min(4, n)) as 1 | 2 | 3 | 4
  return { level, label: ['', 'Zayıf', 'Orta', 'İyi', 'Güçlü'][level]! }
}

function StrengthMeter({ value }: { value: string }) {
  const { level, label } = passwordStrength(value)
  if (!level) return null
  return (
    <div className={`pw-meter l${level}`} role="meter" aria-label="Parola gücü" aria-valuemin={1} aria-valuemax={4} aria-valuenow={level} aria-valuetext={label}>
      <span className="pw-bars" aria-hidden="true"><i /><i /><i /><i /></span>
      <span className="pw-meter-t small">{label}</span>
    </div>
  )
}

/**
 * Kurtarma anahtarı kartı (spec-0025). Anahtar yalnız bu bileşenin durumunda tutulur (sorgu önbelleğine girmez);
 * devam düğmesine kadar kart içinde kalır, durum okuması onu kaldırmaz.
 */
function KeyCard({ api }: { api: SecurityApi }) {
  const { refresh } = useSession()
  const [status, setStatus] = useState<KeyStatus | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [issued, setIssued] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const refocus = useRef(false)

  useEffect(() => {
    let live = true
    void api.keyStatus().then((r) => {
      if (!live) return
      if (r.ok) return setStatus(r.data)
      setLoadFailed(true)
      // 401: oturum yeniden okunur; gerçekten düştüyse AuthGate girişi açar.
      if (r.status === 401) refresh()
    })
    return () => {
      live = false
    }
  }, [api, attempt, refresh])
  useEffect(() => {
    if (issued !== null || !refocus.current) return
    refocus.current = false
    heading.current?.focus()
  }, [issued])

  const showError = (message: string) => {
    setErr(message)
    form.current?.querySelector('input')?.focus()
  }
  const create = async () => {
    if (!pw) return showError(SEC_KEY.pwRequired)
    setBusy(true)
    setErr('')
    const r = await api.createKey(pw)
    setBusy(false)
    if (!r.ok) {
      if (r.status === 401) refresh()
      // Kullanılabilir yanıt yok: anahtar yenilenmiş olabilir, kart durumu yeniden okunur (hata metni ve form kalır).
      if (r.code === 'network' || r.code === 'bad_response' || (r.status ?? 0) >= 500) {
        setAttempt((n) => n + 1)
        return showError(SEC_KEY.noResponse)
      }
      return showError(r.reason)
    }
    setPw('')
    setStatus({ exists: true, createdAt: r.data.createdAt })
    setIssued(r.data.recoveryKey)
  }

  if (issued !== null)
    return (
      <Card>
        <RecoveryKey recoveryKey={issued} continueLabel={RK.continue} onDone={() => { refocus.current = true; setIssued(null) }} />
      </Card>
    )
  return (
    <Card role="region" aria-labelledby="sec-key">
      <h2 ref={heading} tabIndex={-1} id="sec-key" className="dash-card-h u-font-size-14">{SEC_KEY.title}</h2>
      {status ? (
        <form ref={form} className="u-display-grid_gap-12 sec-form" onSubmit={(e) => { e.preventDefault(); void create() }}>
          <p className="subtle u-margin-0">{status.exists ? SEC_KEY.created(status.createdAt ? fullDate(status.createdAt) : '-') : SEC_KEY.none}</p>
          {status.exists && <p className="u-margin-0">{SEC_KEY.replaceWarn}</p>}
          <PasswordInput label="Mevcut parola" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" error={err || undefined} />
          <div><Button type="submit" variant={status.exists ? 'secondary' : 'primary'} loading={busy}>{status.exists ? SEC_KEY.renew : SEC_KEY.create}</Button></div>
        </form>
      ) : loadFailed ? (
        <div className="dash-warn" role="alert">
          <span>{SEC_KEY.loadError}</span>
          <Button size="sm" onClick={() => { setLoadFailed(false); setAttempt((n) => n + 1) }}>{SEC_KEY.retry}</Button>
        </div>
      ) : (
        <p role="status" className="subtle">{SEC_KEY.loading}</p>
      )}
    </Card>
  )
}

/**
 * Ayarlar > Güvenlik (ADR-0008): parola değiştirme (mevcut parola şart) ve isteğe bağlı passkey (ek giriş yöntemi) listesi, ekleme,
 * yeniden adlandırma, iptal. Passkey eklemek parola yeniden doğrulaması ister. Müşteri görünümünde gizli (sunucu 404).
 */
export function SecurityTab({ api }: { api?: SecurityApi }) {
  const customerView = useCustomerView()
  const [a] = useState<SecurityApi>(() => api ?? defaultApi())
  const [items, setItems] = useState<CredentialItem[] | null>(null)
  const [error, setError] = useState('')
  const [newName, setNewName] = useState('')
  const [addPw, setAddPw] = useState('')
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<CredentialItem | null>(null)
  const [renameTo, setRenameTo] = useState('')
  const [renameErr, setRenameErr] = useState('')
  const [revoking, setRevoking] = useState<CredentialItem | null>(null)
  const [revokeErr, setRevokeErr] = useState('')
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [newPw2, setNewPw2] = useState('')
  const [pwErr, setPwErr] = useState('')
  const [pwBusy, setPwBusy] = useState(false)

  const load = useCallback(async () => {
    const r = await a.list()
    if (r.ok) {
      setItems(r.data)
      setError('')
    } else setError(r.reason)
  }, [a])
  useEffect(() => {
    if (customerView) return
    let live = true
    void a.list().then((r) => {
      if (!live) return
      if (r.ok) setItems(r.data)
      else setError(r.reason)
    })
    return () => {
      live = false
    }
  }, [customerView, a])

  if (customerView) return <EmptyState title="Güvenlik müşteri görünümünde gizli" description="Müşteri görünümünü kapatın." />

  const changePassword = async () => {
    if (!curPw) return setPwErr('Mevcut parolanızı girin.')
    if (newPw.length < 12) return setPwErr('Yeni parola en az 12 karakter olmalı.')
    if (newPw !== newPw2) return setPwErr('Yeni parolalar aynı değil.')
    setPwBusy(true)
    setPwErr('')
    const r = await a.changePassword(curPw, newPw)
    setPwBusy(false)
    if (!r.ok) return setPwErr(r.reason)
    setCurPw('')
    setNewPw('')
    setNewPw2('')
    pushFlag({ channel: 'basari', title: 'Parola değiştirildi', description: 'Diğer cihazlardaki oturumlar kapatıldı; bu oturum açık kaldı.' })
  }
  const add = async () => {
    if (!addPw) return setError('Passkey eklemek için parolanızı girin.')
    setAdding(true)
    setError('')
    const r = await a.add(addPw, newName)
    setAdding(false)
    if (!r.ok) return setError(r.reason)
    setNewName('')
    setAddPw('')
    pushFlag({ channel: 'basari', title: 'Passkey eklendi', description: 'Diğer cihazlardaki oturumlar kapatıldı; bu oturum açık kaldı.' })
    await load()
  }
  const rename = async () => {
    if (!renaming) return
    const name = renameTo.trim()
    if (!name || name.length > 60) return setRenameErr('Ad 1-60 karakter olmalı.')
    const r = await a.rename(renaming.id, name)
    if (!r.ok) return setRenameErr(r.reason)
    setRenaming(null)
    await load()
  }
  const revoke = async () => {
    if (!revoking) return
    const r = await a.revoke(revoking.id)
    if (!r.ok) return setRevokeErr(r.reason)
    setRevoking(null)
    pushFlag({ channel: 'basari', title: 'Passkey iptal edildi', description: 'Diğer oturumlar kapatıldı.' })
    await load()
  }

  return (
    <div className="dash-grid">
      <p className="subtle u-margin-0">
        Giriş parolayladır; giriş, imza ve onaylar oturumunuzla yapılır. Passkey isteğe bağlı bir ek yöntemdir: kaydedilirse girişte seçenek olarak çıkar ve politikalarda &quot;passkey ile onay&quot; kipi kullanılabilir.
      </p>
      <KeyCard api={a} />
      <Card aria-labelledby="sec-pw">
        <h2 id="sec-pw" className="dash-card-h u-font-size-14">Parolayı değiştir</h2>
        <p className="subtle">Mevcut parolanız gerekir. Değişiklikten sonra diğer cihazlardaki oturumlar kapanır. {SEC_KEY.forgotHint}</p>
        <form className="u-display-grid_gap-12 sec-form" onSubmit={(e) => { e.preventDefault(); void changePassword() }}>
          <PasswordInput label="Mevcut parola" value={curPw} onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" />
          <div className="sec-pw-new">
            <PasswordInput label="Yeni parola" help="En az 12 karakter." value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
            <StrengthMeter value={newPw} />
          </div>
          <PasswordInput label="Yeni parola (tekrar)" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} autoComplete="new-password" error={pwErr || undefined} />
          <div><Button type="submit" variant="primary" loading={pwBusy}>Parolayı değiştir</Button></div>
        </form>
      </Card>
      {error && <div className="dash-warn" role="alert">{error}</div>}
      <Card aria-labelledby="sec-l">
        <h2 id="sec-l" className="dash-card-h u-font-size-14">Passkey'ler (isteğe bağlı)</h2>
        {items === null ? (
          <p role="status" className="subtle">Yükleniyor…</p>
        ) : items.length === 0 ? (
          <p className="subtle">Kayıtlı passkey yok. Parolayla giriş yeterlidir; isterseniz aşağıdan ek giriş yöntemi olarak ekleyebilirsiniz.</p>
        ) : (
          <div className="u-overflow-auto">
            <table className="dash-mtx">
              <caption className="sr-only">Kayıtlı passkey'ler</caption>
              <thead><tr><th scope="col">Ad</th><th scope="col">Cihaz türü</th><th scope="col">Eklendi</th><th scope="col">Son kullanım</th><th scope="col"><span className="sr-only">İşlem</span></th></tr></thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id}>
                    <td><KeyRound size={14} strokeWidth={1.75} aria-hidden="true" /> {c.label}</td>
                    <td>{DEVICE_LABEL[c.deviceType]}</td>
                    <td>{fullDate(c.createdAt)}</td>
                    <td>{c.lastUsedAt ? fullDate(c.lastUsedAt) : 'Henüz kullanılmadı'}</td>
                    <td>
                      <Button size="sm" aria-label={`${c.label} adını değiştir`} onClick={() => { setRenaming(c); setRenameTo(c.label); setRenameErr('') }}><Pencil size={14} strokeWidth={1.75} aria-hidden="true" /> Adı değiştir</Button>
                      <Button size="sm" variant="danger" aria-label={`${c.label} iptal et`} onClick={() => { setRevoking(c); setRevokeErr('') }}>İptal et</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card aria-labelledby="sec-a">
        <h2 id="sec-a" className="dash-card-h u-font-size-14">Passkey ekle</h2>
        <p className="subtle">Parolanızı yeniden doğrularsınız, sonra bu cihazı ya da güvenlik anahtarını kaydedersiniz. Telefonunuzu eklemek için bu sayfayı telefonda açıp ekleyin. Passkey, tarayıcının güvenli bağlamını (https ya da localhost) ister.</p>
        <form className="u-display-grid_gap-12 sec-form" onSubmit={(e) => { e.preventDefault(); void add() }}>
          <PasswordInput label="Parolanız" value={addPw} onChange={(e) => setAddPw(e.target.value)} autoComplete="current-password" />
          <Input label="Ad (isteğe bağlı)" help="ör. Telefon, Yedek anahtar" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} autoComplete="off" />
          <div><Button type="submit" variant="primary" loading={adding}><Plus size={14} strokeWidth={1.75} aria-hidden="true" /> Passkey ekle</Button></div>
        </form>
      </Card>
      <Modal
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title="Passkey adını değiştir"
        footer={<><Button variant="subtle" onClick={() => setRenaming(null)}>Vazgeç</Button><Button variant="primary" onClick={() => void rename()}>Kaydet</Button></>}
      >
        <Input label="Ad" value={renameTo} maxLength={60} onChange={(e) => setRenameTo(e.target.value)} error={renameErr || undefined} autoComplete="off" />
      </Modal>
      <ConfirmDialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        onConfirm={revoke}
        title="Passkey iptal edilsin mi?"
        description={<>{`"${revoking?.label ?? ''}" ile bir daha giriş yapılamaz. Parolayla giriş etkilenmez; diğer oturumlar kapanır.`}{revokeErr && <span className="qa-error" role="alert"> {revokeErr}</span>}</>}
        confirmLabel="İptal et"
        tone="danger"
      />
    </div>
  )
}
