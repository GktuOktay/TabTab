import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Network } from 'lucide-react'
import { Background, Controls, ReactFlow, ReactFlowProvider, type Edge, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCustomerView } from '../../data'
import { useScope } from '../../mocks/scope'
import type { DiagramFull } from '../../repo'
import { EmptyState, Lozenge, PageHeader, RelativeTime, Skeleton, Tabs } from '../../ui'
import { ProposalList, VersionPicker } from './DocsHttpPage'
import { useDiagram, useDiagramDiff, useDiagramList, useDiagramProposals, useDiagramVersions, useDocActions } from './hooks'
import './b3.css'

// Mimari (http modu, spec-0003 S-10): diyagram listesi, salt okunur tuval (@xyflow), sürüm geçmişi + yapısal fark, ajan önerileri.
// Etiketler düz metindir. Tuvalde düzenleme ve önerinin tuvalde önizlemesi sonraki iştir (B2 sonrası).

const STATUS_LABEL = { done: 'bitti', doing: 'sürüyor', todo: 'yapılacak', blocked: 'engelli' } as const

function Flow({ d }: { d: DiagramFull }) {
  const nodes = useMemo<Node[]>(() => d.nodes.map((n) => ({ id: n.id, position: { x: n.x, y: n.y }, data: { label: n.status ? `${n.label} (${STATUS_LABEL[n.status]})` : n.label }, draggable: false, connectable: false })), [d])
  const edges = useMemo<Edge[]>(() => d.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, ...(e.label ? { label: e.label } : {}) })), [d])
  return (
    <div className="b3-flow" role="img" aria-label={`${d.title}: ${d.nodes.length} düğüm, ${d.edges.length} kenar`}>
      <ReactFlowProvider>
        <ReactFlow nodes={nodes} edges={edges} fitView nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} proOptions={{ hideAttribution: true }}>
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  )
}

function DiagramDetail({ d, readOnly }: { d: DiagramFull; readOnly: boolean }) {
  const [tab, setTab] = useState('tuval')
  const versions = useDiagramVersions(d.id)
  const proposals = useDiagramProposals(d.id)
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
      {tab === 'tuval' && <Flow d={d} />}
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
    </section>
  )
}

export function ArchitectureHttpPage() {
  const [params, setParams] = useSearchParams()
  const id = params.get('d') ?? undefined
  const { ids } = useScope()
  const list = useDiagramList()
  const one = useDiagram(id)
  const customerView = useCustomerView()
  const rows = useMemo(() => (list.data ?? []).filter((d) => !ids.length || ids.includes(d.projectId)), [list.data, ids])
  return (
    <>
      <PageHeader title="Mimari" description="Sürümlü diyagramlar: her değişiklik yeni sürümdür, ajan değişiklikleri öneri olarak gelir." />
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
            <DiagramDetail key={`${one.data.id}:${one.data.versionN}`} d={one.data} readOnly={customerView} />
          )}
        </div>
      </div>
    </>
  )
}
