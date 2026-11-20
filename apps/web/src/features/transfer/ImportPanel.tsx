import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input, Lozenge, Select } from '../../ui'
import { ACTION_LABEL, fmtBytes, SUMMARY_TABLES, TABLE_LABEL } from './format'
import { transferApi, type Action, type Analysis, type Job, type MappingInput, type TransferApi } from './transferApi'
import '../dashboard/dashboard.css'

interface Choice {
  action: Action
  newCode: string
}

/**
 * İçe aktarma (spec-0008): paket yüklenir, kuru çalıştırma analizi gösterilir (sayılar, çakışmalar), proje başına eylem seçilir
 * (olduğu gibi ekle/birleştir, yeni proje, atla) ve uygulanır. Başka kurulumdan gelen paketi var olan projeyle birleştirmek açık onay ister.
 */
export function ImportPanel({ api }: { api?: TransferApi }) {
  const [a] = useState<TransferApi>(() => api ?? transferApi())
  const [file, setFile] = useState<File | null>(null)
  const [pass, setPass] = useState('')
  const [needPass, setNeedPass] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [session, setSession] = useState<{ id: string; analysis: Analysis } | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [confirmMerge, setConfirmMerge] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const upload = async () => {
    if (!file) return setError('Bir .tabtab dosyası seçin.')
    setError('')
    setBusy(true)
    setSession(null)
    setJob(null)
    const r = await a.upload(file, pass || undefined)
    setBusy(false)
    if (!r.ok) {
      if (/passphrase_required|wrong_passphrase|parola/i.test(`${r.code} ${r.reason}`)) setNeedPass(true)
      return setError(r.reason)
    }
    setNeedPass(false)
    setSession({ id: r.data.id, analysis: r.data.analysis })
    setChoices(Object.fromEntries(r.data.analysis.groups.map((g) => [g.id, { action: g.defaultAction, newCode: g.suggestedCode ?? '' }])))
  }

  const run = async (dryRun: boolean) => {
    if (!session) return
    setError('')
    setBusy(true)
    const mappings: MappingInput[] = session.analysis.groups.map((g) => {
      const c = choices[g.id]!
      return { projectId: g.id, action: c.action, ...(c.action === 'new' ? { newCode: c.newCode.trim().toUpperCase() } : {}) }
    })
    const r = await a.apply(session.id, { mappings, dryRun, confirmMerge })
    if (!r.ok) {
      setBusy(false)
      return setError(r.reason)
    }
    setJob(r.data)
    stop.current?.()
    stop.current = a.watch('imports', session.id, (j) => {
      setJob(j)
      if (j.state !== 'running') setBusy(false)
    })
  }

  const m = session?.analysis.manifest
  const needsConfirm = Boolean(session && !session.analysis.sameInstance && session.analysis.groups.some((g) => choices[g.id]?.action === 'merge' && g.localProject))
  const result = job?.state === 'done' && job.result && 'groups' in job.result ? job.result : null
  const pct = job && job.progress.total > 0 ? Math.min(100, Math.round((job.progress.done / job.progress.total) * 100)) : 0

  return (
    <div className="dash-grid">
      <div className="dash-grid dash-2">
        <div className="field">
          <label htmlFor="imp-file">Taşıma paketi (.tabtab)</label>
          <input id="imp-file" type="file" accept=".tabtab,application/octet-stream" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <span className="help">Dosya sunucuya yüklenir ve çözümlenir; bu aşamada hiçbir kayıt değişmez.</span>
        </div>
        <Input label="Paket parolası (şifreliyse)" type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} help={needPass ? 'Bu paket parolayla şifreli.' : undefined} />
      </div>
      <div>
        <Button onClick={() => void upload()} disabled={busy} aria-busy={busy || undefined}>
          Yükle ve çözümle
        </Button>
      </div>
      {error && <p role="alert" className="auth-error">{error}</p>}

      {session && m && (
        <div>
          <h3 className="dash-card-h u-font-size-14">Çözümleme raporu</h3>
          <p className="subtle small">
            TabTab {m.appVersion} · şema {m.schemaTag} · {m.createdAt.slice(0, 16).replace('T', ' ')} · {m.fileCount} dosya ({fmtBytes(m.fileBytes)}) ·{' '}
            {session.analysis.sameInstance ? 'bu kurulumdan' : 'başka bir kurulumdan'}
            {session.analysis.schema.status === 'older' ? ' · eski şema (yükseltilir)' : ''}
          </p>
          {session.analysis.warnings.map((w) => (
            <p key={w} className="subtle small">Uyarı: {w}</p>
          ))}
          <div className="dt-wrap">
            <table className="dt" aria-label="Çözümleme raporu">
              <thead>
                <tr>
                  <th scope="col">Proje</th>
                  {SUMMARY_TABLES.slice(0, 6).map((t) => (
                    <th key={t} scope="col">{TABLE_LABEL[t]}</th>
                  ))}
                  <th scope="col">Çakışma</th>
                  <th scope="col">Eylem</th>
                </tr>
              </thead>
              <tbody>
                {session.analysis.groups.map((g) => {
                  const c = choices[g.id] ?? { action: g.defaultAction, newCode: '' }
                  return (
                    <tr key={g.id}>
                      <th scope="row">{g.code ? `${g.code} · ` : ''}{g.title}</th>
                      {SUMMARY_TABLES.slice(0, 6).map((t) => (
                        <td key={t}>{g.counts[t] ?? 0}</td>
                      ))}
                      <td>
                        {g.conflicts.length === 0 ? <Lozenge tone="done">Yok</Lozenge> : g.conflicts.map((x) => <div key={x.kind} className="small">{x.message}</div>)}
                      </td>
                      <td>
                        <Select
                          label={`${g.code ?? 'Proje dışı'} için eylem`}
                          value={c.action}
                          onChange={(e) => setChoices((p) => ({ ...p, [g.id]: { ...c, action: e.target.value as Action } }))}
                          options={g.options.map((o) => ({ value: o, label: ACTION_LABEL[o] }))}
                        />
                        {c.action === 'new' && (
                          <Input label="Yeni kod" value={c.newCode} maxLength={5} onChange={(e) => setChoices((p) => ({ ...p, [g.id]: { ...c, newCode: e.target.value.toUpperCase() } }))} help="2-5 büyük harf; kimlikler ve anahtarlar yeniden üretilir." />
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {needsConfirm && <Checkbox label="Paket başka bir kurulumdan geliyor; var olan projeyle birleştirmeyi onaylıyorum (yerelde daha yeni düzenlemeler ezilmez)." checked={confirmMerge} onChange={(e) => setConfirmMerge(e.target.checked)} />}
          <div className="u-margin-top-8 row">
            <Button variant="subtle" onClick={() => void run(true)} disabled={busy || (needsConfirm && !confirmMerge)}>
              Kuru çalıştır
            </Button>
            <Button onClick={() => void run(false)} disabled={busy || (needsConfirm && !confirmMerge)} aria-busy={busy || undefined}>
              İçe aktar
            </Button>
          </div>
        </div>
      )}

      {job && (
        <div role="status" aria-live="polite">
          {job.state === 'running' && (
            <>
              <progress value={pct} max={100} aria-label="İçe aktarma ilerlemesi" />
              <span className="subtle small">{job.progress.message}</span>
            </>
          )}
          {job.state === 'failed' && <p role="alert" className="auth-error">İçe aktarma başarısız: {job.error?.message}</p>}
          {result && (
            <div>
              <h3 className="dash-card-h u-font-size-14">{result.dryRun ? 'Kuru çalıştırma sonucu (hiçbir şey kaydedilmedi)' : 'Sonuç'}</h3>
              <ul className="dash-list">
                {result.groups.map((g) => {
                  const ins = Object.values(g.inserted).reduce((x, y) => x + y, 0)
                  const upd = Object.values(g.updated).reduce((x, y) => x + y, 0)
                  return (
                    <li key={g.id}>
                      <div className="t">
                        <b>{g.resultCode ?? g.code ?? 'Proje dışı kayıtlar'}</b>:{' '}
                        {g.status === 'failed' ? `başarısız: ${g.error}` : g.status === 'skipped' ? 'atlandı' : `${ins} eklendi, ${upd} güncellendi, ${g.keptLocal} yerel korundu, ${g.files.written} dosya yazıldı`}
                        {g.conflicts.map((c) => (
                          <div key={c} className="m">Çakışma: {c}</div>
                        ))}
                      </div>
                      <Lozenge tone={g.status === 'failed' ? 'warn' : 'done'}>{g.status === 'applied' ? 'Uygulandı' : g.status === 'dry_run' ? 'Kuru' : g.status === 'skipped' ? 'Atlandı' : 'Hata'}</Lozenge>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
