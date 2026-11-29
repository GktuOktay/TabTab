import { useCallback, useEffect, useState } from 'react'
import { Eye, EyeOff, KeyRound, Pencil, Plus } from 'lucide-react'
import { useCustomerView } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Modal, pushFlag, type InputProps } from '../../ui'
import { fullDate } from '../../mocks/format'
import { createMockSecurityApi, DEVICE_LABEL, securityApi, type CredentialItem, type SecurityApi } from './securityApi'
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

/** Parola girdisi: sağda göster/gizle düğmesi (aria-pressed). */
function PasswordInput(props: Omit<InputProps, 'type' | 'icon'>) {
  const [shown, setShown] = useState(false)
  return (
    <Input
      {...props}
      type={shown ? 'text' : 'password'}
      icon={
        <IconButton className="pw-toggle" size="sm" aria-label={shown ? 'Parolayı gizle' : 'Parolayı göster'} title={shown ? 'Parolayı gizle' : 'Parolayı göster'} aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={14} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={14} strokeWidth={1.75} aria-hidden="true" />}
        </IconButton>
      }
    />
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
      <Card aria-labelledby="sec-pw">
        <h2 id="sec-pw" className="dash-card-h u-font-size-14">Parolayı değiştir</h2>
        <p className="subtle">Mevcut parolanız gerekir. Değişiklikten sonra diğer cihazlardaki oturumlar kapanır. Parolanızı unutursanız sunucuda <code>./stack tabtab reset-password</code> çalıştırın.</p>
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
