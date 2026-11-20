import { useRef, useState } from 'react'
import { Button } from '../../ui'
import { transferApi } from './transferApi'

/** Proje ayarlarında: projeyi arşiv olarak dışa aktar / başka bir TabTab'tan gelen arşivi yeni proje olarak içe aktar. */
export function ProjectTransfer({ projectId }: { projectId: string }) {
  const api = transferApi()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [code, setCode] = useState('')

  const onFile = async (file: File | undefined) => {
    if (!api || !file) return
    setBusy(true)
    setErr('')
    setMsg('')
    const r = await api.importProject(file, code.trim().toUpperCase() || undefined)
    setBusy(false)
    if (input.current) input.current.value = ''
    if (!r.ok) {
      setErr(r.code === 'code_taken' ? 'Bu proje kodu zaten kullanımda; aşağıya farklı bir kod yazıp yeniden deneyin.' : r.reason)
      return
    }
    setMsg(`"${r.data.title}" yeni proje olarak içe aktarıldı (${r.data.code}).${r.data.warnings.length ? ` ${r.data.warnings.join(' ')}` : ''}`)
    window.setTimeout(() => window.location.assign(`/projeler/${r.data.projectId}`), 2500)
  }

  if (!api) return <p className="subtlest small">Taşıma yalnızca sunucuya bağlıyken kullanılabilir.</p>
  return (
    <section aria-labelledby="transfer-h" className="u-margin-top-16">
      <h2 id="transfer-h" className="u-font-size-16_margin-0-0-8">Taşıma</h2>
      <p className="subtle small">Projeyi tek bir arşiv dosyası olarak alıp başka bir bilgisayardaki TabTab'a aktarabilirsiniz. Parola, oturum, passkey/imza, token ve webhook sırları arşive girmez; spec imzaları taşınmaz, yeniden imzalanır.</p>
      <div role="group" aria-label="Proje taşıma">
        <Button onClick={() => window.location.assign(api.exportUrl(projectId))}>Dışa aktar</Button>{' '}
        <Button disabled={busy} onClick={() => input.current?.click()}>
          {busy ? 'İçe aktarılıyor…' : 'İçe aktar'}
        </Button>
        <input ref={input} type="file" accept=".gz,.tgz,application/gzip" hidden aria-label="Taşıma arşivi seç" onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      <p>
        <label className="small">
          Yeni proje kodu (isteğe bağlı){' '}
          <input value={code} maxLength={5} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} aria-describedby="transfer-code-h" />
        </label>
        <span id="transfer-code-h" className="subtlest small"> Arşivdeki kod hedefte doluysa farklı bir kod yazın (2-5 büyük harf).</span>
      </p>
      {msg && <p role="status">{msg}</p>}
      {err && <p role="alert" className="danger">{err}</p>}
    </section>
  )
}
