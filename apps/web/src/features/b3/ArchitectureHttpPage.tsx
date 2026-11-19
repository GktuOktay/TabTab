import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Network, Plus } from 'lucide-react'
import { useAllProjects, useCustomerView } from '../../data'
import { useScope } from '../../mocks/scope'
import type { DiagramFull } from '../../repo'
import { Button, EmptyState, Lozenge, PageHeader, RelativeTime, Skeleton, Tabs } from '../../ui'
import { ChatWithClaudeButton, RecordChatSection } from '../chatdock/RecordChat'
import { ProposalList, VersionPicker } from './DocsHttpPage'
import { DiagramCanvas } from './DiagramCanvas'
import { useCanvasActions, useDiagram, useDiagramDiff, useDiagramList, useDiagramMarks, useDiagramPins, useDiagramProposals, useDiagramTemplates, useDiagramVersions, useDocActions } from './hooks'
import './b3.css'

// Mimari (http modu, spec-0003 S-10): diyagram listesi, salt okunur tuval (@xyflow), sürüm geçmişi + yapısal fark, ajan önerileri.
// Etiketler düz metindir. Tuval düzenlenebilir (WP-6): yeni sürüm olarak kaydedilir, iğne/işaret/öneri katmanı/anlatım `DiagramCanvas`ta.

/** Yeni topoloji: şablondan (TabTab topolojisi) ya da docker compose YAML metninden (CEO). */
function NewTopology({ onDone, onClose }: { onDone: (id: string) => void; onClose: () => void }) {
  const projects = useAllProjects().data
  const templates = useDiagramTemplates()
  const actions = useCanvasActions()
  const [projectId, setProjectId] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [yaml, setYaml] = useState('')
  const [err, setErr] = useState('')
  const pid = projectId || projects[0]?.id || ''
  const tpl = templateId || templates.data?.[0]?.id || ''
  const importFile = (f: File) => {
    setErr('')
    if (f.size > 900_000) return setErr('Dosya 900 KB sınırını aşıyor.')
    void f.text().then(
      (xml) => actions.fromDrawio.mutate({ projectId: pid, xml, title: f.name.replace(/\.(drawio|xml)$/i, '').slice(0, 200) || undefined }, cb),
      () => setErr('Dosya okunamadı.'),
    )
  }
  const cb = { onSuccess: (g: { id: string }) => onDone(g.id), onError: (e: Error) => setErr(e.message) }
  return (
    <section className="b3-prop" aria-label="Yeni topoloji">
      <div className="b3-row">
        <label>
          Proje{' '}
          <select aria-label="Proje" value={pid} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <label>
          Şablon{' '}
          <select aria-label="Topoloji şablonu" value={tpl} onChange={(e) => setTemplateId(e.target.value)}>
            {(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <Button variant="primary" size="sm" disabled={!pid || !tpl || actions.fromTemplate.isPending} onClick={() => { setErr(''); actions.fromTemplate.mutate({ projectId: pid, templateId: tpl }, cb) }}>Şablondan oluştur</Button>
        <Button size="sm" onClick={onClose}>Kapat</Button>
      </div>
      <label>
        docker compose YAML metni (en çok 100 KB; yalnız metin işlenir, dosya okunmaz)
        <textarea aria-label="Compose YAML" rows={6} className="b3-edit" value={yaml} maxLength={100_000} onChange={(e) => setYaml(e.target.value)} />
      </label>
      <label>
        draw.io dosyası (.drawio; en çok 900 KB; yalnız metin olarak okunur, DTD/varlık reddedilir)
        <input type="file" aria-label="draw.io dosyası" accept=".drawio,.xml,application/xml,text/xml" disabled={!pid || actions.fromDrawio.isPending} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f) }} />
      </label>
      <div className="b3-row">
        <Button size="sm" disabled={!pid || !yaml.trim() || actions.fromCompose.isPending} onClick={() => { setErr(''); actions.fromCompose.mutate({ projectId: pid, yaml }, cb) }}>Compose'tan içe aktar</Button>
        {err && <span role="alert" className="small">{err}</span>}
      </div>
    </section>
  )
}

function DiagramDetail({ d, readOnly, focus }: { d: DiagramFull; readOnly: boolean; focus: string[] }) {
  const [tab, setTab] = useState('tuval')
  const versions = useDiagramVersions(d.id)
  const proposals = useDiagramProposals(d.id)
  const pins = useDiagramPins(readOnly ? undefined : d.id)
  const marks = useDiagramMarks(readOnly ? undefined : d.id)
  const actions = useDocActions()
  const vs = versions.data ?? []
  const [fromSel, setFrom] = useState<number | null>(null)
  const [toSel, setTo] = useState<number | null>(null)
  const to = toSel ?? vs[0]?.n ?? null
  const from = fromSel ?? (to !== null ? Math.max(1, to - 1) : null)
  const diff = useDiagramDiff(d.id, from, to)
  const [msg, setMsg] = useState('')
  const set = (t: string, ids: string[]) => (ids.length ? <li>{t}: {ids.join(', ')}</li> : null)
  return (
    <section aria-label={d.title}>
      <div className="b3-row">
        <h2 className="u-margin-bottom-0">{d.title}</h2>
        <Lozenge>{d.key}</Lozenge>
        <Lozenge tone="prog">v{d.versionN}</Lozenge>
        {!readOnly && <ChatWithClaudeButton recordType="diagram" recordId={d.id} />}
      </div>
      <Tabs
        aria-label="Diyagram bölümleri"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'tuval', label: 'Tuval' },
          { id: 'surumler', label: 'Sürümler', count: vs.length },
          { id: 'oneriler', label: 'Öneriler', count: proposals.data?.filter((p) => p.status === 'pending').length ?? 0 },
        ]}
      />
      {tab === 'tuval' && <DiagramCanvas d={d} focusNodes={focus} readOnly={readOnly} proposals={readOnly ? [] : (proposals.data ?? [])} pins={pins.data ?? []} marks={marks.data ?? []} />}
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
              {diff.data ? (
                <ul aria-label="Yapısal fark" data-testid="diagram-diff">
                  {set('Eklenen düğüm', diff.data.nodes.added)}
                  {set('Silinen düğüm', diff.data.nodes.removed)}
                  {set('Değişen düğüm', diff.data.nodes.changed)}
                  {set('Eklenen kenar', diff.data.edges.added)}
                  {set('Silinen kenar', diff.data.edges.removed)}
                  {set('Değişen kenar', diff.data.edges.changed)}
                  {![...diff.data.nodes.added, ...diff.data.nodes.removed, ...diff.data.nodes.changed, ...diff.data.edges.added, ...diff.data.edges.removed, ...diff.data.edges.changed].length && <li>Fark yok.</li>}
                </ul>
              ) : (
                <Skeleton lines={2} />
              )}
            </>
          )}
        </div>
      )}
      {tab === 'oneriler' && (
        <>
          <ProposalList
            items={proposals.data ?? []}
            canDecide={!readOnly}
            busy={actions.decide.isPending}
            onDecide={(proposalId, decision) => actions.decide.mutate({ kind: 'diagram', id: d.id, proposalId, decision }, { onError: (e) => setMsg(e.message) })}
          />
          {msg && <p role="alert" className="small">{msg}</p>}
        </>
      )}
      {!readOnly && <RecordChatSection recordType="diagram" recordId={d.id} />}
    </section>
  )
}

export function ArchitectureHttpPage() {
  const [params, setParams] = useSearchParams()
  const id = params.get('d') ?? undefined
  const focus = useMemo(() => (params.get('n') ?? '').split(',').filter(Boolean), [params])
  const { ids } = useScope()
  const list = useDiagramList()
  const one = useDiagram(id)
  const customerView = useCustomerView()
  const [creating, setCreating] = useState(false)
  const rows = useMemo(() => (list.data ?? []).filter((d) => !ids.length || ids.includes(d.projectId)), [list.data, ids])
  return (
    <>
      <PageHeader title="Mimari" description="Sürümlü diyagramlar: her değişiklik yeni sürümdür, ajan değişiklikleri öneri olarak gelir." actions={!customerView && <Button onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /> Yeni topoloji</Button>} />
      {creating && !customerView && <NewTopology onClose={() => setCreating(false)} onDone={(did) => { setCreating(false); setParams({ d: did }) }} />}
      <div className="b3-split">
        <nav aria-label="Diyagram listesi">
          {list.isPending ? (
            <Skeleton lines={3} />
          ) : rows.length === 0 ? (
            <EmptyState icon={Network} title="Diyagram yok" description="Bir ajan diyagram açtığında burada görünür." />
          ) : (
            <ul className="b3-list">
              {rows.map((d) => (
                <li key={d.id}>
                  <Link to={`/mimari?d=${d.id}`} onClick={() => setParams({ d: d.id })} aria-current={d.id === id ? 'page' : undefined}>
                    <b>{d.title}</b>
                    <span className="meta">
                      <span>{d.key}</span>
                      <span>v{d.versionN}</span>
                      <span>{d.nodeCount} düğüm</span>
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
            <EmptyState icon={Network} title="Bir diyagram seçin" />
          ) : one.isPending ? (
            <Skeleton lines={6} />
          ) : one.isError || !one.data ? (
            <EmptyState title="Diyagram bulunamadı" />
          ) : (
            <DiagramDetail key={`${one.data.id}:${one.data.versionN}`} d={one.data} readOnly={customerView} focus={focus} />
          )}
        </div>
      </div>
    </>
  )
}
