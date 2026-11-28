import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { Button, Checkbox, Input, Lozenge, buttonClass } from '../../ui'
import { fmtBytes } from './format'
import { transferApi, type Job, type TransferApi } from './transferApi'
import '../dashboard/dashboard.css'

export interface ExportProject {
  id: string
  code: string
  title: string
}

/**
 * Dışa aktarma (spec-0008): proje seçimi (ya da tüm örnek), paketi şifreleyen parola (varsayılan açık; şifresiz bilerek seçilir),
 * arka plan işinin ilerlemesi (SSE) ve tek kullanımlık indirme bağlantısı. Paket parola, oturum, token ve webhook/SMTP gizlisi içermez.
 */
export function ExportPanel({ projects, preselect, api }: { projects: ExportProject[]; preselect?: string[]; api?: TransferApi }) {
  const [a] = useState<TransferApi>(() => api ?? transferApi())
  const [picked, setPicked] = useState<string[]>(preselect ?? [])
  const [all, setAll] = useState(false)
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [plain, setPlain] = useState(false)
  const [error, setError] = useState('')
  const [job, setJob] = useState<Job | null>(null)
  const [busy, setBusy] = useState(false)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const running = busy || job?.state === 'running'

  const start = async () => {
    setError('')
    if (!all && picked.length === 0) return setError('En az bir proje seçin ya da tüm örneği seçin.')
    if (!plain) {
      if (pass.length < 8) return setError('Parola en az 8 karakter olmalı.')
      if (pass !== pass2) return setError('Parolalar aynı değil.')
    }
    setBusy(true)
    setJob(null)
    const r = await a.startExport({ projects: all ? 'all' : picked, ...(plain ? { unencrypted: true } : { passphrase: pass }) })
    setBusy(false)
    if (!r.ok) return setError(r.reason)
    setJob(r.data)
    stop.current?.()
    stop.current = a.watch('exports', r.data.id, setJob)
  }

  const res = job?.state === 'done' && job.result && 'fileName' in job.result ? job.result : null
  const pct = job && job.progress.total > 0 ? Math.min(100, Math.round((job.progress.done / job.progress.total) * 100)) : 0

  return (
    <div className="dash-grid">
      <fieldset className="u-margin-0">
        <legend className="b">Dışa aktarılacak</legend>
        <div className="u-margin-top-8">
          <Checkbox label="Tüm örnek (bütün projeler, proje dışı dosyalar, sözlük ve görünümler)" checked={all} onChange={(e) => setAll(e.target.checked)} />
        </div>
        {!all &&
          projects.map((p) => (
            <div key={p.id} className="u-margin-top-8">
              <Checkbox label={`${p.code} · ${p.title}`} checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
            </div>
          ))}
      </fieldset>
      <div>
        <Checkbox label="Şifresiz dışa aktar (önerilmez)" checked={plain} onChange={(e) => setPlain(e.target.checked)} />
        {!plain && (
          <div className="dash-grid dash-2 u-margin-top-8">
            <Input label="Paket parolası" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} help="En az 8 karakter. Parolayı kaybederseniz paket açılamaz." />
            <Input label="Parola (tekrar)" type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} />
          </div>
        )}
        {plain && <p className="subtle small">Şifresiz paketi okuyan herkes proje verilerinin tamamını görür. Parola, oturum ve token yine pakete girmez.</p>}
      </div>
      {error && <p role="alert" className="auth-error">{error}</p>}
      <div>
        <Button onClick={() => void start()} disabled={running} aria-busy={running || undefined}>
          Dışa aktar
        </Button>
      </div>
      {job && (
        <div role="status" aria-live="polite">
          {job.state === 'running' && (
            <>
              <progress value={pct} max={100} aria-label="Dışa aktarma ilerlemesi" />
              <span className="subtle small">{job.progress.message}</span>
            </>
          )}
          {job.state === 'failed' && <p role="alert" className="auth-error">Dışa aktarma başarısız: {job.error?.message}</p>}
          {res && (
            <div>
              <p>
                <b>{res.fileName}</b> hazır ({fmtBytes(res.bytes)}) <Lozenge tone={res.encrypted ? 'done' : 'warn'}>{res.encrypted ? 'Şifreli' : 'Şifresiz'}</Lozenge>
              </p>
              <p className="subtle small">
                {res.projects.map((p) => p.code).join(', ')} · {Object.values(res.counts).reduce((x, y) => x + y, 0)} kayıt · {res.files.count} dosya
                {res.files.missing > 0 ? ` (${res.files.missing} dosyanın baytı kaynakta yoktu)` : ''}
              </p>
              <a className={buttonClass()} href={a.downloadUrl(res.downloadPath)} download={res.fileName}>
                <Download size={16} aria-hidden="true" /> İndir
              </a>
              <p className="subtlest small">Bağlantı tek kullanımlıktır ve 1 saat sonra düşer.</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
