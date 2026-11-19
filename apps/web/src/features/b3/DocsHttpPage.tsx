import { ChatWithClaudeButton, RecordChatSection } from '../chatdock/RecordChat'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { FileText, Plus } from 'lucide-react'
import { useAllProjects, useCustomerView, useIssues, useSpecs } from '../../data'
import { useScope } from '../../mocks/scope'
import type { DiffLine, DocFull, DocSummary, ProposalInfo, VersionInfo } from '../../repo'
import { Button, EmptyState, Lozenge, PageHeader, RelativeTime, Skeleton, Tabs } from '../../ui'
import { DocEditor } from '../specs/DocEditor'
import { MarkdownView } from './MarkdownView'
import { useGlossaryTerms } from '../glossary/glossaryLib'
import { filterTargets, KIND_NAME, type WikiTarget } from './wiki'
import type { WikiItem } from './wikiSuggest'
import { useDoc, useDocActions, useDocBacklinks, useDocDiff, useDocList, useDocProposals, useDocTemplates, useDocVersions } from './hooks'
import './b3.css'

// Belgeler (http modu, spec-0003 S-10 + WP-5): liste, süzülmüş markdown görünümü (mermaid/dot, [[bağ]]), blok/markdown editörü ile
// yeni sürüm olarak kaydetme (If-Match), sürüm geçmişi + fark, geri bağlantılar, şablondan oluşturma, ajan önerileri (CEO kabul/ret).
// Ham HTML hiçbir yerde yorumlanmaz; öneri metni ve sürüm farkı düz metindir.

const KIND_LABEL: Record<DocSummary['kind'], string> = { belge: 'Belge', mimari: 'Mimari', adr: 'ADR', plan: 'Plan', rapor: 'Rapor', diger: 'Diğer', musteri_plani: 'Müşteri planı', teknik_plan: 'Teknik plan' }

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

function DocDetail({ doc, readOnly, targets }: { doc: DocFull; readOnly: boolean; targets: WikiTarget[] }) {
  const [tab, setTab] = useState('metin')
  const glossary = useGlossaryTerms(doc.projectId, !readOnly).terms
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(doc.body)
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  const versions = useDocVersions(doc.id)
  const proposals = useDocProposals(doc.id)
  const backlinks = useDocBacklinks(doc.id)
  const [preview, setPreview] = useState(false)
  const actions = useDocActions()
  const vs = versions.data ?? []
  const [fromSel, setFrom] = useState<number | null>(null)
  const [toSel, setTo] = useState<number | null>(null)
  const to = toSel ?? vs[0]?.n ?? null
  const from = fromSel ?? (to !== null ? Math.max(1, to - 1) : null)
  const diff = useDocDiff(doc.id, from, to)

  const markdown = doc.format === 'markdown'
  const wikiSearch = (q: string): WikiItem[] => filterTargets(targets, q).map((t) => ({ id: `${t.kind}:${t.id}`, label: t.title, hint: KIND_NAME[t.kind], key: t.key }))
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
        {!readOnly && <ChatWithClaudeButton recordType="document" recordId={doc.id} />}
      </div>
      <Tabs
        aria-label="Belge bölümleri"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'metin', label: 'Metin' },
          { id: 'surumler', label: 'Sürümler', count: vs.length },
          { id: 'oneriler', label: 'Öneriler', count: proposals.data?.filter((p) => p.status === 'pending').length ?? 0 },
          { id: 'baglar', label: 'Geri bağlantılar', count: backlinks.data?.length ?? 0 },
        ]}
      />
      {tab === 'metin' && (
        <div>
          {editing ? (
            <div>
              {markdown ? (
                <DocEditor key={doc.id} initialMd={doc.body} pinKey={doc.key} guardLossless wikiSearch={wikiSearch} statusText={draft === doc.body ? 'Değişiklik yok' : 'Kaydedilmemiş değişiklik'} onChange={setDraft} />
              ) : (
                <textarea className="b3-edit" aria-label="Belge metni" value={draft} onChange={(e) => setDraft(e.target.value)} />
              )}
              <div className="b3-row">
                <input aria-label="Değişiklik notu" placeholder="Değişiklik notu (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                <Button variant="primary" loading={actions.update.isPending} disabled={draft === doc.body} onClick={save}>Yeni sürüm olarak kaydet</Button>
                {markdown && <Button onClick={() => setPreview((v) => !v)} aria-pressed={preview}>{preview ? 'Önizlemeyi gizle' : 'Önizleme'}</Button>}
                <Button onClick={() => { setEditing(false); setDraft(doc.body); setPreview(false) }}>Vazgeç</Button>
              </div>
              {preview && markdown && <MarkdownView md={draft} targets={targets} glossary={glossary} testId="doc-preview" />}
            </div>
          ) : (
            <>
              {markdown ? <MarkdownView md={doc.body || 'Boş belge.'} targets={targets} glossary={glossary} testId="doc-body" /> : <pre className="b3-body" data-testid="doc-body">{doc.body || 'Boş belge.'}</pre>}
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
      {tab === 'baglar' && (
        <div>
          {backlinks.data && backlinks.data.length > 0 ? (
            <ul className="b3-list" aria-label="Geri bağlantılar">
              {backlinks.data.map((b) => (
                <li key={b.id}>
                  <Link to={`/belgeler/${b.id}`}>
                    <b>{b.title}</b>
                    <span className="meta"><span>{b.key}</span><span>{KIND_LABEL[b.kind]}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small">Bu belgeye <code>[[{doc.key}]]</code> ile bağlanan belge yok.</p>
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
      {!readOnly && <RecordChatSection recordType="document" recordId={doc.id} />}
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
  const [templateId, setTemplateId] = useState('')
  const [err, setErr] = useState('')
  const navigate = useNavigate()
  const templates = useDocTemplates()
  const issues = useIssues().data
  const specs = useSpecs().data
  const targets = useMemo<WikiTarget[]>(
    () => [
      ...(list.data ?? []).map((d) => ({ kind: 'doc' as const, id: d.id, key: d.key, title: d.title })),
      ...issues.map((d) => ({ kind: 'issue' as const, id: d.id, key: d.key, title: d.title })),
      ...specs.map((d) => ({ kind: 'spec' as const, id: d.id, key: d.key, title: d.title })),
    ],
    [list.data, issues, specs],
  )

  const rows = useMemo(() => (list.data ?? []).filter((d) => !ids.length || ids.includes(d.projectId)), [list.data, ids])
  const create = () => {
    setErr('')
    const tpl = templates.data?.find((t) => t.id === templateId)
    actions.create.mutate(
      { projectId: projectId || projects[0]?.id || '', title, body: tpl?.body ?? '', ...(tpl ? { kind: tpl.kind } : {}) },
      { onSuccess: (d) => { setCreating(false); setTitle(''); setTemplateId(''); void navigate(`/belgeler/${d.id}`) }, onError: (e) => setErr(e.message) },
    )
  }

  return (
    <>
      <PageHeader title="Belgeler" description="Sürümlü belgeler: her kayıt yeni bir sürüm üretir, ajan değişiklikleri öneri olarak gelir." actions={!customerView && <Button variant="primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /> Yeni belge</Button>} />
      {creating && (
        <form className="b3-row" onSubmit={(e) => { e.preventDefault(); create() }} aria-label="Yeni belge">
          <select aria-label="Proje" value={projectId || projects[0]?.id || ''} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
 <select aria-label="Şablon" value={templateId} onChange={(e) => { setTemplateId(e.target.value); const t = templates.data?.find((x) => x.id === e.target.value); if (t && !title.trim()) setTitle(t.title) }}>
            <option value="">Boş belge</option>
            {(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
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
            <DocDetail key={`${one.data.id}:${one.data.versionN}`} doc={one.data} readOnly={customerView} targets={targets} />
          )}
        </div>
      </div>
    </>
  )
}
