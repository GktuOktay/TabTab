import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useGit } from '../../data/git'
import { DATA_SOURCE } from '../../repo'
import { textForCode } from '../../repo/messages'
import { Button, Card, Checkbox, EmptyState, Input, Lozenge, Select, type LozengeTone, LoadingState } from '../../ui'
import { gitApi, type GitActionT, type GitApi, type GitBranchT, type GitCommitT, type GitConnectionT, type GitPullT } from './gitApi'
import { RepoSpecs } from './RepoSpecs'
import { SignatureSourceCard } from './SignatureSourceCard'
import '../dashboard/dashboard.css'

const ACTION_TONE: Record<GitActionT['status'], LozengeTone> = { requested: 'warn', approved: 'prog', rejected: 'err', running: 'prog', succeeded: 'done', failed: 'err' }
const ACTION_LABEL: Record<GitActionT['status'], string> = { requested: 'Onay bekliyor', approved: 'Onaylandı', rejected: 'Reddedildi', running: 'Çalışıyor', succeeded: 'Tamamlandı', failed: 'Başarısız' }
const KIND_LABEL: Record<GitActionT['kind'], string> = { push: 'push', merge: 'merge', tag: 'etiket', deploy: 'deploy' }

interface Loaded {
  conn: GitConnectionT | null
  commits: GitCommitT[]
  branches: GitBranchT[]
  pulls: GitPullT[]
  actions: GitActionT[]
}

/** Proje > Git (spec-0004 §7): salt okunur commit/dal/PR görünümü, iş anahtarı bağları, bekleyen/biten git eylemleri. */
export function GitTab({ projectId, api }: { projectId: string; api?: GitApi }) {
  const a = api ?? (DATA_SOURCE === 'http' ? gitApi() : null)
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [secret, setSecret] = useState('')
  const [form, setForm] = useState({ repoPath: '', mode: 'poll' as 'poll' | 'webhook', isProduct: false })

  // spec-0046: imza kaynağı kartı bağlantı durumunu bu sekmeden alır (undefined = okunuyor, null = bilinmiyor).
  const repositories = useGit().repositories
  const connected = a ? (data ? !!data.conn : error ? null : undefined) : repositories.some((r) => r.kind === 'project' && r.projectId === projectId)
  const sourceCard = <SignatureSourceCard projectId={projectId} connected={connected} />

  const [tick, setTick] = useState(0)
  const reload = () => setTick((t) => t + 1)

  useEffect(() => {
    if (!a) return
    let live = true
    void (async () => {
      const c = await a.connection(projectId)
      if (!live) return
      if (!c.ok) return setError(c.reason)
      if (!c.data) return setData({ conn: null, commits: [], branches: [], pulls: [], actions: [] })
      const [commits, branches, pulls, actions] = await Promise.all([a.commits(projectId), a.branches(projectId), a.pulls(projectId), a.actions(projectId)])
      if (!live) return
      const bad = [commits, branches, pulls, actions].find((r) => !r.ok)
      if (bad && !bad.ok) return setError(bad.reason)
      setError('')
      setData({ conn: c.data, commits: commits.ok ? commits.data : [], branches: branches.ok ? branches.data : [], pulls: pulls.ok ? pulls.data : [], actions: actions.ok ? actions.data : [] })
    })()
    return () => {
      live = false
    }
  }, [a, projectId, tick])

  if (!a || error || !data)
    return (
      <div className="dash-grid">
        {sourceCard}
        {!a ? <EmptyState title="Git bağlantısı yalnız sunucu modunda" description="Bu sekme gerçek sunucuya bağlıyken çalışır." /> : error ? <div className="dash-warn" role="alert">{error}</div> : <LoadingState />}
      </div>
    )

  const connect = async () => {
    setBusy(true)
    const r = await a.connect(projectId, form)
    setBusy(false)
    if (!r.ok) return setError(r.reason)
    setSecret(r.data.webhookSecret ?? '')
    reload()
  }
  const sync = async () => {
    setBusy(true)
    const r = await a.sync(projectId)
    setBusy(false)
    if (!r.ok) return setError(r.reason)
    reload()
  }

  return (
    <div className="dash-grid">
      <p className="subtle u-margin-0">
        Depo bilgisi burada yalnız okunur. Push, merge, etiket ve deploy yalnız ajanın isteğiyle başlar ve sizin onayınızla (oturum; politika isterse passkey) yürür; bekleyenler <Link to="/onaylar">Onaylar</Link> ekranındadır.
      </p>
      {sourceCard}
      {!data.conn ? (
        <Card aria-labelledby="git-connect">
          <h2 id="git-connect" className="dash-card-h u-font-size-14">Depo bağla</h2>
          <form className="u-display-grid_gap-12" onSubmit={(e) => { e.preventDefault(); void connect() }} noValidate>
            <Input label="Yerel klon yolu" help="Sunucunun git kökü altında bir klon" value={form.repoPath} onChange={(e) => setForm({ ...form, repoPath: e.target.value })} autoComplete="off" />
            <Select label="Eşitleme" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as 'poll' | 'webhook' })} options={[{ value: 'poll', label: 'Yoklama (5 dakikada bir)' }, { value: 'webhook', label: 'Webhook (yalnız yerel)' }]} />
            <Checkbox label="Bu TabTab'ın kendi (ürün) deposu" checked={form.isProduct} onChange={(e) => setForm({ ...form, isProduct: e.target.checked })} />
            <div><Button variant="primary" type="submit" disabled={busy || !form.repoPath.trim()}>Bağla</Button></div>
          </form>
        </Card>
      ) : (
        <Card aria-labelledby="git-conn">
          <h2 id="git-conn" className="dash-card-h u-font-size-14">
            Bağlantı {data.conn.isProduct && <Lozenge tone="def">Ürün deposu</Lozenge>}
          </h2>
          <p className="u-margin-0"><code>{data.conn.repoPath}</code></p>
          <p className="subtle small">
            {data.conn.mode === 'poll' ? 'Yoklama' : 'Webhook'} · {data.conn.commitCount} commit · {data.conn.lastSyncAt ? `son eşitleme ${data.conn.lastSyncAt}` : 'henüz eşitlenmedi'}
          </p>
          {data.conn.lastError && <p className="qa-error" role="alert">Son hata: {data.conn.lastError}</p>}
          <Button size="sm" onClick={() => void sync()} disabled={busy}>Şimdi eşitle</Button>
        </Card>
      )}
      {secret && (
        <Card aria-label="Webhook anahtarı">
          <p className="u-margin-0"><b>Webhook anahtarı (yalnız bir kez gösterilir):</b></p>
          <code>{secret}</code>
          <p className="subtle small">Başlık: <code>x-tabtab-signature: sha256=&lt;hmac&gt;</code></p>
        </Card>
      )}
      {data.conn && (
        <>
          <Card aria-labelledby="git-commits">
            <h2 id="git-commits" className="dash-card-h u-font-size-14">Commit'ler</h2>
            {data.commits.length === 0 ? (
              <p className="subtle">Henüz commit yok.</p>
            ) : (
              <ul className="dash-list" aria-label="Commit'ler">
                {data.commits.map((c) => (
                  <li key={c.id}>
                    <div className="t">
                      <code>{c.sha.slice(0, 7)}</code> {c.subject}
                      <div className="m">{c.author} · {c.branch ?? '-'} · {c.authoredAt}</div>
                    </div>
                    <span className="u-display-flex_gap-8">
                      {c.issues.map((k) => <Link key={k} to={`/isler/${k.toLowerCase()}`}><Lozenge tone="prog">{k}</Lozenge></Link>)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card aria-labelledby="git-branches">
            <h2 id="git-branches" className="dash-card-h u-font-size-14">Dallar</h2>
            <ul className="dash-list" aria-label="Dallar">
              {data.branches.map((b) => <li key={b.name}><div className="t"><code>{b.name}</code><div className="m">{b.headSha.slice(0, 7)}</div></div></li>)}
            </ul>
          </Card>
          <Card aria-labelledby="git-pulls">
            <h2 id="git-pulls" className="dash-card-h u-font-size-14">Pull request'ler</h2>
            {data.pulls.length === 0 ? <p className="subtle">Webhook gelmedikçe PR görünmez.</p> : (
              <ul className="dash-list" aria-label="Pull request'ler">
                {data.pulls.map((p) => (
                  <li key={p.number}>
                    <div className="t">#{p.number} {p.title}<div className="m">{p.headBranch} → {p.baseBranch} · {p.author}</div></div>
                    <Lozenge tone={p.state === 'merged' ? 'done' : p.state === 'open' ? 'prog' : 'def'}>{p.state === 'open' ? 'Açık' : p.state === 'merged' ? 'Birleşti' : 'Kapalı'}</Lozenge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {a.repoSpecs && a.repoSpecFile && <RepoSpecs projectId={projectId} api={{ repoSpecs: a.repoSpecs, repoSpecFile: a.repoSpecFile }} />}
          <Card aria-labelledby="git-actions">
            <h2 id="git-actions" className="dash-card-h u-font-size-14">Git eylemleri</h2>
            {data.actions.length === 0 ? <p className="subtle">Ajan henüz eylem istemedi.</p> : (
              <ul className="dash-list" aria-label="Git eylemleri">
                {data.actions.map((x) => (
                  <li key={x.id}>
                    <div className="t">
                      {KIND_LABEL[x.kind]} · <code>{Object.values(x.params).join(' ')}</code>
                      <div className="m">{x.requestedBy} · {x.approvalKey}{x.result ? ` · ${textForCode(x.result)}` : ''}</div>
                    </div>
                    <Lozenge tone={ACTION_TONE[x.status]}>{ACTION_LABEL[x.status]}</Lozenge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
