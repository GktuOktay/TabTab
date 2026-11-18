import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { FileText, Plus } from 'lucide-react'
import { useAllProjects, useCustomerView } from '../../data'
import { useScope } from '../../mocks/scope'
import type { DiffLine, DocFull, DocSummary, ProposalInfo, VersionInfo } from '../../repo'
import { Button, EmptyState, Lozenge, PageHeader, RelativeTime, Skeleton, Tabs } from '../../ui'
import { useDoc, useDocActions, useDocDiff, useDocList, useDocProposals, useDocVersions } from './hooks'
import './b3.css'

// Belgeler (http modu, spec-0003 S-10): liste, metin, sürüm geçmişi + fark, ajan önerileri (CEO kabul/ret), CEO düzenlemesi (yeni sürüm).
// Tüm metin düz metin olarak çizilir: ham HTML/markdown yorumlanmaz, sunucu zaten süzmüştür (savunma derinliği).

const KIND_LABEL: Record<DocSummary['kind'], string> = { belge: 'Belge', mimari: 'Mimari', adr: 'ADR', plan: 'Plan', rapor: 'Rapor', diger: 'Diğer' }

export function DiffView({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="b3-diff" role="group" aria-label="Sürüm farkı">
      {lines.map((l, i) => (
        <div key={i} className={l.op === 'eq' ? undefined : l.op}>
          {l.op === 'add' ? '+ ' : l.op === 'del' ? '- ' : '  '}
          {l.text}
        </div>
      ))}
    </div>
  )
}

export function ProposalList({ items, canDecide, onDecide, busy }: { items: ProposalInfo[]; canDecide: boolean; onDecide: (id: string, d: 'accept' | 'reject') => void; busy: boolean }) {
  const pending = items.filter((p) => p.status === 'pending')
  if (!pending.length) return <p className="small">Bekleyen öneri yok.</p>
  return (
    <div>
      {pending.map((p) => (
        <div key={p.id} className="b3-prop">
          <div className="b3-row">
            <b>{p.by}</b>
            <Lozenge tone={p.source === 'repo' ? 'warn' : 'prog'}>{p.source === 'repo' ? 'Repo çakışması' : 'Ajan önerisi'}</Lozenge>
            {p.stale && <Lozenge tone="err">Eskimiş</Lozenge>}
            <RelativeTime value={p.at} />
          </div>
          {p.summary && <p>{p.summary}</p>}
          <pre className="b3-body" aria-label="Önerilen metin">{p.body}</pre>
          {canDecide && (
            <div className="b3-row">
              <Button variant="primary" size="sm" disabled={busy || p.stale} onClick={() => onDecide(p.id, 'accept')}>Kabul et (yeni sürüm)</Button>
              <Button size="sm" disabled={busy} onClick={() => onDecide(p.id, 'reject')}>Reddet</Button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

export function VersionPicker({ versions, from, to, setFrom, setTo }: { versions: VersionInfo[]; from: number | null; to: number | null; setFrom: (n: number) => void; setTo: (n: number) => void }) {
  return (
    <div className="b3-row">
      <label>
        Önce{' '}
        <select value={from ?? ''} onChange={(e) => setFrom(Number(e.target.value))} aria-label="Karşılaştırılacak eski sürüm">
          {versions.map((v) => <option key={v.n} value={v.n}>v{v.n}</option>)}
        </select>
      </label>
      <label>
        Sonra{' '}
        <select value={to ?? ''} onChange={(e) => setTo(Number(e.target.value))} aria-label="Karşılaştırılacak yeni sürüm">
          {versions.map((v) => <option key={v.n} value={v.n}>v{v.n}</option>)}
        </select>
      </label>
    </div>
  )
}

function DocDetail({ doc, readOnly }: { doc: DocFull; readOnly: boolean }) {
  const [tab, setTab] = useState('metin')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(doc.body)
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  const versions = useDocVersions(doc.id)
  const proposals = useDocProposals(doc.id)
  const actions = useDocActions()
  const vs = versions.data ?? []
  const [fromSel, setFrom] = useState<number | null>(null)
  const [toSel, setTo] = useState<number | null>(null)
  const to = toSel ?? vs[0]?.n ?? null
  const from = fromSel ?? (to !== null ? Math.max(1, to - 1) : null)
  const diff = useDocDiff(doc.id, from, to)

  const save = () => {
    setMsg('')
    actions.update.mutate({ id: doc.id, body: draft, summary: note }, { onSuccess: () => { setEditing(false); setNote('') }, onError: (e) => setMsg(e.message) })
  }
  return (
    <section aria-label={doc.title}>
      <div className="b3-row">
        <h2 className="u-margin-bottom-0">{doc.title}</h2>
        <Lozenge>{doc.key}</Lozenge>
        <Lozenge tone={doc.status === 'published' ? 'done' : 'def'}>{doc.status === 'published' ? 'Yayında' : 'Taslak'}</Lozenge>
        <Lozenge tone="prog">v{doc.versionN}</Lozenge>
        {doc.syncState === 'conflict' && <Lozenge tone="err">Repo çakışması</Lozenge>}
      </div>
      <Tabs
        aria-label="Belge bölümleri"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'metin', label: 'Metin' },
          { id: 'surumler', label: 'Sürümler', count: vs.length },
          { id: 'oneriler', label: 'Öneriler', count: proposals.data?.filter((p) => p.status === 'pending').length ?? 0 },
        ]}
      />
      {tab === 'metin' && (
        <div>
          {editing ? (
            <div>
              <textarea className="b3-edit" aria-label="Belge metni" value={draft} onChange={(e) => setDraft(e.target.value)} />
              <div className="b3-row">
                <input aria-label="Değişiklik notu" placeholder="Değişiklik notu (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                <Button variant="primary" loading={actions.update.isPending} onClick={save}>Yeni sürüm olarak kaydet</Button>
                <Button onClick={() => { setEditing(false); setDraft(doc.body) }}>Vazgeç</Button>
              </div>
            </div>
          ) : (
            <>
              <pre className="b3-body" data-testid="doc-body">{doc.body || 'Boş belge.'}</pre>
              {!readOnly && <div className="b3-row"><Button onClick={() => { setDraft(doc.body); setEditing(true) }}>Düzenle</Button></div>}
            </>
          )}
          {msg && <p role="alert" className="small">{msg}</p>}
        </div>
      )}
      {tab === 'surumler' && (
        <div>
          <ul className="b3-list">
            {vs.map((v) => (
              <li key={v.n}>
                <b>v{v.n}</b> · {v.author} · {v.source} · <RelativeTime value={v.createdAt} />
                {v.summary && <div className="small">{v.summary}</div>}
              </li>
            ))}
          </ul>
          {vs.length > 1 && (
            <>
              <h3>Sürüm farkı</h3>
              <VersionPicker versions={vs} from={from} to={to} setFrom={setFrom} setTo={setTo} />
              {diff.data ? <DiffView lines={diff.data.lines} /> : <Skeleton lines={3} />}
              {diff.data && <p className="small">+{diff.data.added} / −{diff.data.removed} satır</p>}
            </>
          )}
        </div>
      )}
      {tab === 'oneriler' && (
        <ProposalList
          items={proposals.data ?? []}
          canDecide={!readOnly}
          busy={actions.decide.isPending}
          onDecide={(proposalId, decision) => actions.decide.mutate({ kind: 'doc', id: doc.id, proposalId, decision }, { onError: (e) => setMsg(e.message) })}
        />
      )}
    </section>
  )
}

export function DocsHttpPage() {
  const { id } = useParams()
  const { ids } = useScope()
  const list = useDocList()
  const one = useDoc(id)
  const projects = useAllProjects().data
  const customerView = useCustomerView()
  const actions = useDocActions()
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState('')
  const [err, setErr] = useState('')

  const rows = useMemo(() => (list.data ?? []).filter((d) => !ids.length || ids.includes(d.projectId)), [list.data, ids])
  const create = () => {
    setErr('')
    actions.create.mutate({ projectId: projectId || projects[0]?.id || '', title, body: '' }, { onSuccess: () => { setCreating(false); setTitle('') }, onError: (e) => setErr(e.message) })
  }

  return (
    <>
      <PageHeader title="Belgeler" description="Sürümlü belgeler: her kayıt yeni bir sürüm üretir, ajan değişiklikleri öneri olarak gelir." actions={!customerView && <Button variant="primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /> Yeni belge</Button>} />
      {creating && (
        <form className="b3-row" onSubmit={(e) => { e.preventDefault(); create() }} aria-label="Yeni belge">
          <select aria-label="Proje" value={projectId || projects[0]?.id || ''} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
          <input aria-label="Belge başlığı" placeholder="Başlık" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
          <Button type="submit" variant="primary" loading={actions.create.isPending}>Oluştur</Button>
          <Button onClick={() => setCreating(false)}>Vazgeç</Button>
          {err && <span role="alert" className="small">{err}</span>}
        </form>
      )}
      <div className="b3-split">
        <nav aria-label="Belge listesi">
          {list.isPending ? (
            <Skeleton lines={4} />
          ) : rows.length === 0 ? (
            <EmptyState icon={FileText} title="Belge yok" description="Yeni belge açın ya da repo senkronu / BookStack aktarımı çalıştırın." />
          ) : (
            <ul className="b3-list">
              {rows.map((d) => (
                <li key={d.id}>
                  <Link to={`/belgeler/${d.id}`} aria-current={d.id === id ? 'page' : undefined}>
                    <b>{d.title}</b>
                    <span className="meta">
                      <span>{d.key}</span>
                      <span>{KIND_LABEL[d.kind]}</span>
                      <span>v{d.versionN}</span>
                      {d.pendingProposals > 0 && <span>{d.pendingProposals} öneri</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <div>
          {!id ? (
            <EmptyState icon={FileText} title="Bir belge seçin" description="Soldaki listeden bir belge açın." />
          ) : one.isPending ? (
            <Skeleton lines={6} />
          ) : one.isError || !one.data ? (
            <EmptyState title="Belge bulunamadı" description="Adres yanlış olabilir ya da belge görünür değil." />
          ) : (
            <DocDetail key={`${one.data.id}:${one.data.versionN}`} doc={one.data} readOnly={customerView} />
          )}
        </div>
      </div>
    </>
  )
}
