import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Pencil, Plus } from 'lucide-react'
import { useCustomerView } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { Button, Card, ConfirmDialog, EmptyState, Input, Modal, pushFlag } from '../../ui'
import { fullDate } from '../../mocks/format'
import { createMockSecurityApi, DEVICE_LABEL, securityApi, type CredentialItem, type SecurityApi } from './securityApi'
import './dashboard.css'

let mock: SecurityApi | undefined
const defaultApi = (): SecurityApi => (DATA_SOURCE === 'http' ? securityApi() : (mock ??= createMockSecurityApi()))

/** Ayarlar > Güvenlik: passkey listesi, ikinci passkey ekleme, yeniden adlandırma ve iptal. Müşteri görünümünde gizli (sunucu 404). */
export function SecurityTab({ api }: { api?: SecurityApi }) {
  const customerView = useCustomerView()
  const [a] = useState<SecurityApi>(() => api ?? defaultApi())
  const [items, setItems] = useState<CredentialItem[] | null>(null)
  const [error, setError] = useState('')
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<CredentialItem | null>(null)
  const [renameTo, setRenameTo] = useState('')
  const [renameErr, setRenameErr] = useState('')
  const [revoking, setRevoking] = useState<CredentialItem | null>(null)
  const [revokeErr, setRevokeErr] = useState('')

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

  const add = async () => {
    setAdding(true)
    setError('')
    const r = await a.add(newName)
    setAdding(false)
    if (!r.ok) return setError(r.reason)
    setNewName('')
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
  const single = (items?.length ?? 0) <= 1

  return (
    <div className="dash-grid">
      <p className="subtle u-margin-0">
        TabTab'ta parola yoktur; giriş ve imzaların tek anahtarı passkey'dir. Cihaz kaybına karşı en az iki passkey (örneğin telefon ve bilgisayar) kayıtlı olsun. Ekleme ve iptal, mevcut bir passkey ile yeniden onay ister ve diğer oturumları kapatır.
      </p>
      {error && <div className="dash-warn" role="alert">{error}</div>}
      <Card aria-labelledby="sec-l">
        <h2 id="sec-l" className="dash-card-h u-font-size-14">Passkey'ler</h2>
        {items === null ? (
          <p role="status" className="subtle">Yükleniyor…</p>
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
                      <Button size="sm" variant="danger" disabled={single} title={single ? 'Son passkey iptal edilemez' : undefined} aria-label={`${c.label} iptal et`} onClick={() => { setRevoking(c); setRevokeErr('') }}>İptal et</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {single && items !== null && <p className="sp-banner warn u-margin-top-8" role="status">Yalnız bir passkey kayıtlı. Cihazınız kaybolursa kurtarma koduna muhtaç kalırsınız; ikinci bir passkey ekleyin.</p>}
      </Card>
      <Card aria-labelledby="sec-a">
        <h2 id="sec-a" className="dash-card-h u-font-size-14">Passkey ekle</h2>
        <p className="subtle">Önce mevcut passkey'inizle onay verirsiniz, sonra yeni cihazı ya da güvenlik anahtarını kaydedersiniz. Telefonunuzu eklemek için bu sayfayı telefonda açıp ekleyin.</p>
        <form className="u-display-grid_gap-12" onSubmit={(e) => { e.preventDefault(); void add() }}>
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
        description={<>{`"${revoking?.label ?? ''}" ile bir daha giriş yapılamaz ve imza atılamaz. Mevcut bir passkey ile onay istenir; diğer oturumlar kapanır.`}{revokeErr && <span className="qa-error" role="alert"> {revokeErr}</span>}</>}
        confirmLabel="Passkey ile onayla ve iptal et"
        tone="danger"
      />
    </div>
  )
}
