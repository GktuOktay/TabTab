import { exportDiagram, type ExportFormat } from './exportDiagram'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { Background, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, type Connection, type Edge, type Node, type OnEdgesChange, type OnNodesChange } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { DiagramNode } from '@tabtab/domain'
import type { DiagramFull, MarkInfo, PinThreadInfo, ProposalInfo } from '../../repo'
import { Maximize2, Minimize2, Map as MapIcon } from 'lucide-react'
import { Button, Checkbox, Input, Lozenge, Select, Textarea, RelativeTime, cx, isTypingTarget, useFullscreen } from '../../ui'
import { addNode, addStep, connect, groupNodes, moveNode, moveStep, overlayView, parseProposal, patchNode, removeEdges, removeNodes, removeStep, sameDraft, ungroup, type Draft } from './canvasModel'
import { useCanvasActions, useDocActions } from './hooks'
import { PenpotLinks } from '../penpot/PenpotLinks'
import { TopoEdgeInspector, TopoLegend, TopoNodeInspector, TopoPalette } from './TopoParts'
import { edgeVisual, TOPO_NODE_VIEWS } from './topoVisual'
import { addTopoNode, autoEdgeLabel, isTopologyDraft, isZoneType } from './topoModel'
import type { TopoType } from '@tabtab/domain'

// Düzenlenebilir iki yönlü diyagram tuvali (WP-6, F-48/F-51..F-54, F-60). Metinler düz metindir (JSX metin düğümü).
// Fare/dokunma dışında her işlem klavyeyle erişilebilir düğmelerle de yapılır (öğe listesi, "bağla", "sil", "grupla").

const STATUS_LABEL = { done: 'bitti', doing: 'sürüyor', todo: 'yapılacak', blocked: 'engelli' } as const
const KIND_LABEL: Record<DiagramNode['kind'], string> = { süreç: 'Süreç', karar: 'Karar', veri: 'Veri', dış: 'Dış' }
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'İşlem başarısız.')

interface Props {
  d: DiagramFull
  /** Müşteri görünümü: yazma yok, iğne/işaret/öneri yok. */
  readOnly: boolean
  proposals: ProposalInfo[]
  /** Salt okunur tuvalde bekleyen ajan önerilerini katman olarak gösterip kabul/ret yetkisi (CEO). */
  canDecide?: boolean
  pins: PinThreadInfo[]
  marks: MarkInfo[]
  /** WP-12: "diyagramda göster": tuval bu düğümler seçili (odaklı) açılır. */
  focusNodes?: string[]
}

export function DiagramCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  )
}

function Canvas({ d, readOnly, canDecide = false, proposals, pins, marks, focusNodes }: Props) {
  const initial = useMemo<Draft>(() => ({ nodes: d.nodes, edges: d.edges, steps: d.steps }), [d])
  const [draft, setDraft] = useState<Draft>(initial)
  const [selN, setSelN] = useState<string[]>(() => (focusNodes ?? []).filter((id) => d.nodes.some((n) => n.id === id)))
  const [selE, setSelE] = useState<string[]>([])
  const [overlayId, setOverlayId] = useState('')
  const [narr, setNarr] = useState<number | null>(null)
  const [summary, setSummary] = useState('')
  const [msg, setMsg] = useState('')
  const [stepText, setStepText] = useState('')
  const [markText, setMarkText] = useState('')
  const [pinTitle, setPinTitle] = useState('')
  const [reply, setReply] = useState<Record<string, string>>({})
  const [fsRef, fs] = useFullscreen<HTMLDivElement>()
  const rf = useReactFlow()
  const [exportErr, setExportErr] = useState('')
  const doExport = (f: ExportFormat) => {
    setExportErr('')
    exportDiagram(f, draft, d.title, d.kind).catch((e: unknown) => setExportErr(e instanceof Error ? e.message : 'Dışa aktarılamadı.'))
  }
  const [mini, setMini] = useState(() => typeof window === 'undefined' || window.innerWidth >= 640)
  // Tam ekrana girerken/çıkarken tuvali yeniden sığdır (boyut değişince düğümler kadraj dışında kalmasın).
  useEffect(() => {
    const t = setTimeout(() => void rf.fitView({ padding: 0.12, duration: 0 }), 60)
    return () => clearTimeout(t)
  }, [fs.mode, rf])
  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault()
      fs.toggle()
    }
  }
  const actions = useCanvasActions()
  const docActions = useDocActions()

  const topoMode = useMemo(() => isTopologyDraft(draft, d.kind), [draft, d.kind])
  const dirty = !sameDraft(draft, initial)
  const pending = useMemo(() => proposals.filter((p) => p.status === 'pending'), [proposals])
  const overlayProposal = pending.find((p) => p.id === overlayId) ?? null
  const proposed = useMemo(() => (overlayProposal ? parseProposal(overlayProposal.body) : null), [overlayProposal])
  const overlay = useMemo(() => (proposed ? overlayView(initial, proposed) : null), [initial, proposed])
  const editable = !readOnly && !overlay && narr === null
  const shown = useMemo<Draft>(() => (overlay ? { nodes: overlay.nodes, edges: overlay.edges, steps: draft.steps } : draft), [overlay, draft])
  const savedIds = useMemo(() => new Set(d.nodes.map((n) => n.id)), [d])
  const step = narr !== null ? draft.steps[narr] : undefined

  const pinsByTarget = useMemo(() => {
    const m = new Map<string, PinThreadInfo[]>()
    for (const p of pins) {
      const k = p.nodeId ?? p.edgeId ?? ''
      m.set(k, [...(m.get(k) ?? []), p])
    }
    return m
  }, [pins])
  const markedNodes = useMemo(() => new Set(marks.flatMap((m) => m.nodeIds)), [marks])

  /* ---------- xyflow eşlemesi ---------- */
  const { nodes, edges } = useMemo(() => {
    const byId = new Map(shown.nodes.map((n) => [n.id, n]))
    const kinds = overlay?.kinds
    const nodes: Node[] = shown.nodes.map((n) => {
      const parent = n.parentId ? byId.get(n.parentId) : undefined
      const pinCount = (pinsByTarget.get(n.id) ?? []).reduce((a, p) => a + p.messages.length + 1, 0)
      const ov = kinds?.nodes[n.id]
      const nar = step ? (step.nodes.includes(n.id) ? 'nar-on' : 'nar-dim') : ''
      const tp = n.topo
      const cls = [tp ? (isZoneType(tp.type) ? `tz tz-${tp.type}` : `tn tn-${tp.type}`) : 'b3n', n.shape === 'not' ? 'b3n-not' : '', n.shape === 'grup' && !tp ? 'b3n-grup' : '', n.status ? `b3n-${n.status}` : '', ov ? `ov-${ov}` : '', nar, markedNodes.has(n.id) ? 'b3n-marked' : ''].filter(Boolean).join(' ')
      const label = (
        <span>
          {n.label}
          {n.status && !n.shape ? <small className="b3n-status"> ({STATUS_LABEL[n.status]})</small> : null}
          {pinCount > 0 && !overlay ? <b className="b3n-badge" title="İğneli soru"> İğne {pinCount}</b> : null}
          {markedNodes.has(n.id) && !overlay ? <b className="b3n-badge b3n-badge-mark"> İstek</b> : null}
          {ov ? <b className={`b3n-badge b3n-badge-${ov}`}> {ov === 'added' ? 'eklenecek' : ov === 'removed' ? 'silinecek' : 'değişecek'}</b> : null}
        </span>
      )
      return {
        id: n.id,
        type: tp ? (isZoneType(tp.type) ? 'topoZone' : 'topo') : n.shape === 'grup' ? 'group' : 'default',
        position: parent ? { x: n.x - parent.x, y: n.y - parent.y } : { x: n.x, y: n.y },
        ...(parent ? { parentId: parent.id } : {}),
        data: tp ? { label, topo: tp } : { label },
        className: cls,
        selected: selN.includes(n.id),
        draggable: editable,
        connectable: editable,
        selectable: !readOnly && narr === null,
        ...(n.shape === 'grup' ? { style: { width: n.w ?? 320, height: n.h ?? 180 } } : n.w ? { style: { width: n.w } } : {}),
        ariaLabel: `${n.label}${n.shape === 'not' ? ' (not)' : n.shape === 'grup' ? ' (grup)' : ''}`,
      }
    })
    const edges: Edge[] = shown.edges.map((e) => {
      const ov = kinds?.edges[e.id]
      const nar = step ? (step.edges.includes(e.id) ? 'nar-on' : 'nar-dim') : ''
      const pinCount = pinsByTarget.get(e.id)?.length ?? 0
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        label: `${e.label ?? (topoMode ? autoEdgeLabel(e.topo) : '')}${pinCount && !overlay ? ` [İğne ${pinCount}]` : ''}` || undefined,
        ...(topoMode ? edgeVisual(e.topo) : {}),
        className: [topoMode ? edgeVisual(e.topo).className : '', ov ? `ov-${ov}` : '', nar].filter(Boolean).join(' '),
        selected: selE.includes(e.id),
        selectable: !readOnly && narr === null,
        animated: step ? step.edges.includes(e.id) : false,
      }
    })
    return { nodes, edges }
  }, [shown, overlay, pinsByTarget, markedNodes, selN, selE, editable, readOnly, narr, step, topoMode])

  const onNodesChange: OnNodesChange = (changes) => {
    for (const c of changes) {
      if (c.type === 'select') setSelN((s) => (c.selected ? [...new Set([...s, c.id])] : s.filter((x) => x !== c.id)))
      if (!editable) continue
      if (c.type === 'position' && c.position) {
        const n = draft.nodes.find((x) => x.id === c.id)
        const parent = n?.parentId ? draft.nodes.find((x) => x.id === n.parentId) : undefined
        const { x, y } = c.position
        setDraft((cur) => moveNode(cur, c.id, Math.round(parent ? x + parent.x : x), Math.round(parent ? y + parent.y : y)))
      }
      if (c.type === 'remove') setDraft((cur) => removeNodes(cur, [c.id]))
    }
  }
  const onEdgesChange: OnEdgesChange = (changes) => {
    for (const c of changes) {
      if (c.type === 'select') setSelE((s) => (c.selected ? [...new Set([...s, c.id])] : s.filter((x) => x !== c.id)))
      if (editable && c.type === 'remove') setDraft((cur) => removeEdges(cur, [c.id]))
    }
  }
  const onConnect = (c: Connection) => {
    if (editable && c.source && c.target) setDraft((cur) => connect(cur, c.source, c.target))
  }

  /* ---------- eylemler ---------- */
  const fail = (e: unknown) => setMsg(errMsg(e))
  const add = (shape: 'dugum' | 'not' | 'grup') => {
    const { draft: nd, id } = addNode(draft, shape, { x: 40 + (draft.nodes.length % 6) * 30, y: 40 + (draft.nodes.length % 6) * 30 })
    setDraft(nd)
    setSelN([id])
    setSelE([])
  }
  const addTopo = (t: TopoType) => {
    const zone = selN.length === 1 ? draft.nodes.find((n) => n.id === selN[0] && n.shape === 'grup') : undefined
    const n = draft.nodes.length
    const { draft: nd, id } = addTopoNode(draft, t, { x: 40 + (n % 6) * 30, y: 40 + (n % 6) * 30 }, zone)
    setDraft(nd)
    setSelN([id])
    setSelE([])
  }
  const sel1 = selN.length === 1 && selE.length === 0 ? draft.nodes.find((n) => n.id === selN[0]) : undefined
  const selEdge = selE.length === 1 && selN.length === 0 ? draft.edges.find((e) => e.id === selE[0]) : undefined
  const target = sel1 ? { nodeId: sel1.id } : selEdge ? { edgeId: selEdge.id } : null
  const targetSaved = sel1 ? savedIds.has(sel1.id) : selEdge ? d.edges.some((e) => e.id === selEdge.id) : false
  const threads = sel1 ? (pinsByTarget.get(sel1.id) ?? []) : selEdge ? (pinsByTarget.get(selEdge.id) ?? []) : []

  const save = () => {
    setMsg('')
    actions.save.mutate({ id: d.id, body: { nodes: draft.nodes, edges: draft.edges, steps: draft.steps, ...(d.kind ? { kind: d.kind } : {}), ...(d.mermaid ? { mermaid: d.mermaid } : {}) }, ...(summary.trim() ? { summary: summary.trim() } : {}) }, { onSuccess: () => setSummary(''), onError: fail })
  }
  const sendMark = () => {
    setMsg('')
    actions.mark.mutate({ id: d.id, nodeIds: selN, text: markText.trim() }, { onSuccess: () => setMarkText(''), onError: fail })
  }
  const pin = () => {
    if (!target) return
    setMsg('')
    actions.pin.mutate({ id: d.id, projectId: d.projectId, target, title: pinTitle.trim() }, { onSuccess: () => setPinTitle(''), onError: fail })
  }
  const send = (pinId: string) => {
    const text = (reply[pinId] ?? '').trim()
    if (!text) return
    setMsg('')
    actions.reply.mutate({ id: d.id, pinId, text }, { onSuccess: () => setReply((r) => ({ ...r, [pinId]: '' })), onError: fail })
  }
  const decide = (p: ProposalInfo, decision: 'accept' | 'reject') => {
    setMsg('')
    docActions.decide.mutate({ kind: 'diagram', id: d.id, proposalId: p.id, decision }, { onSuccess: () => setOverlayId(''), onError: fail })
  }
  const toggle = (id: string) => setSelN((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const label = (id: string) => draft.nodes.find((n) => n.id === id)?.label ?? id

  const stepCount = draft.steps.length
  const count = overlay?.kinds.counts

  return (
    <div className="b3-canvas">
      <div ref={fsRef} className={cx('b3-canvas-main dv-panel', fs.active && 'dv-fs')} data-fullscreen={fs.mode} data-testid="canvas-panel" onKeyDown={onPanelKey} aria-keyshortcuts="F">
      {/* ---------- üst çubuk ---------- */}
      <div className="b3-row" role="toolbar" aria-label="Tuval araçları">
        <Button size="sm" aria-label={fs.active ? 'Tam ekrandan çık' : 'Tam ekran'} title={`${fs.active ? 'Tam ekrandan çık' : 'Tam ekran'} (F)`} onClick={fs.toggle}>
          {fs.active ? <Minimize2 size={14} strokeWidth={1.75} aria-hidden="true" /> : <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />}
          <span className="dv-lbl">{fs.active ? 'Tam ekrandan çık' : 'Tam ekran'}</span>
        </Button>
        <Button size="sm" aria-label="Mini haritayı göster/gizle" aria-pressed={mini} selected={mini} title="Mini haritayı göster/gizle" onClick={() => setMini((v) => !v)}>
          <MapIcon size={14} strokeWidth={1.75} aria-hidden="true" />
          <span className="dv-lbl">Mini harita</span>
        </Button>
        <Button size="sm" title="Tuvalın o anki hâlini SVG olarak indir" onClick={() => doExport('svg')}>SVG dışa aktar</Button>
        <Button size="sm" title="Tuvalın o anki hâlini PNG olarak indir" onClick={() => doExport('png')}>PNG dışa aktar</Button>
        <Button size="sm" title="Gövdeyi JSON olarak indir" onClick={() => doExport('json')}>JSON dışa aktar</Button>
        {exportErr && <span role="alert" className="small">{exportErr}</span>}
        {!readOnly && (
          <>
            <Button size="sm" disabled={!editable} onClick={() => add('dugum')}>Düğüm ekle</Button>
            <Button size="sm" disabled={!editable} onClick={() => add('not')}>Not ekle</Button>
            <Button size="sm" disabled={!editable} onClick={() => add('grup')}>Grup ekle</Button>
            <Button size="sm" disabled={!editable || selN.length < 1 || selN.some((id) => draft.nodes.find((n) => n.id === id)?.shape === 'grup')} onClick={() => { const g = groupNodes(draft, selN); if (g) { setDraft(g.draft); setSelN([g.id]) } }}>Seçileni grupla</Button>
            <Button size="sm" disabled={!editable || !(sel1?.shape === 'grup')} onClick={() => sel1 && setDraft(ungroup(draft, sel1.id))}>Grubu çöz</Button>
            <Button size="sm" disabled={!editable || selN.length !== 2} onClick={() => { const [a, b] = selN; if (a && b) setDraft(connect(draft, a, b)) }}>Seçili iki düğümü bağla</Button>
            <Button size="sm" disabled={!editable || (!selN.length && !selE.length)} onClick={() => { setDraft(removeEdges(removeNodes(draft, selN), selE)); setSelN([]); setSelE([]) }}>Seçileni sil</Button>
          </>
        )}
        {(stepCount > 0 || !readOnly) && narr === null && <Button size="sm" disabled={stepCount === 0} onClick={() => { setNarr(0); setSelN([]); setSelE([]) }}>Anlatım modu</Button>}
        {narr !== null && <Button size="sm" onClick={() => setNarr(null)}>Anlatımı kapat</Button>}
        {(!readOnly || canDecide) && pending.length > 0 && (
          <Select
            size="sm"
            label="Öneri katmanı"
            aria-label="Öneri katmanı"
            value={overlayId}
            disabled={dirty || narr !== null}
            onChange={(e) => { setOverlayId(e.target.value); setSelN([]); setSelE([]) }}
            options={[{ value: '', label: 'Yok' }, ...pending.map((p) => ({ value: p.id, label: `${p.by}${p.summary ? `: ${p.summary}` : ''}` }))]}
          />
        )}
      </div>

      {topoMode && !readOnly && <TopoPalette disabled={!editable} onAdd={addTopo} />}

      {/* ---------- öneri katmanı açıklaması ---------- */}
      {overlayProposal && (
        <div className="b3-prop" role="group" aria-label="Öneri katmanı">
          <div className="b3-row">
            <b>{overlayProposal.by}</b>
            <Lozenge tone="done">{count?.added ?? 0} eklenen</Lozenge>
            <Lozenge tone="err">{count?.removed ?? 0} silinen</Lozenge>
            <Lozenge tone="warn">{count?.changed ?? 0} değişen</Lozenge>
            {overlayProposal.stale && <Lozenge tone="err">Eskimiş</Lozenge>}
          </div>
          {overlayProposal.summary && <p>{overlayProposal.summary}</p>}
          {!proposed && <p role="alert" className="small">Öneri gövdesi okunamadı; katman çizilemiyor.</p>}
          <div className="b3-row">
            <Button variant="primary" size="sm" disabled={docActions.decide.isPending || overlayProposal.stale || !proposed} onClick={() => decide(overlayProposal, 'accept')}>Öneriyi kabul et (yeni sürüm)</Button>
            <Button size="sm" disabled={docActions.decide.isPending} onClick={() => decide(overlayProposal, 'reject')}>Öneriyi reddet</Button>
          </div>
        </div>
      )}

      {/* ---------- anlatım ---------- */}
      {narr !== null && (
        <div className="b3-prop" role="group" aria-label="Anlatım modu">
          <div className="b3-row">
            <Button size="sm" disabled={narr <= 0} onClick={() => setNarr(narr - 1)}>Önceki adım</Button>
            <b>Adım {narr + 1} / {stepCount}</b>
            <Button size="sm" disabled={narr >= stepCount - 1} onClick={() => setNarr(narr + 1)}>Sonraki adım</Button>
          </div>
          <p aria-live="polite" data-testid="narration-caption">{step?.text}</p>
        </div>
      )}

      {/* ---------- tuval ---------- */}
      <div className="b3-flow b3-flow-edit" role="group" aria-label={`${d.title}: ${d.nodes.length} düğüm, ${d.edges.length} kenar`}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          nodeTypes={TOPO_NODE_VIEWS}
          fitView
          nodesDraggable={editable}
          nodesConnectable={editable}
          elementsSelectable={!readOnly && narr === null}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          deleteKeyCode={editable ? ['Backspace', 'Delete'] : null}
          proOptions={{ hideAttribution: true }}
        >
          <Background />
          <Controls showInteractive={false} />
          {mini && <MiniMap pannable zoomable ariaLabel="Mini harita" />}
        </ReactFlow>
      </div>

      {topoMode && <TopoLegend />}
      {msg && <p role="alert" className="small">{msg}</p>}
      </div>

      {!readOnly && (
        <div className="b3-split b3-canvas-side">
          {/* ---------- öğe listesi (erişilebilir seçim) ---------- */}
          <section aria-label="Öğeler">
            <h3>Öğeler</h3>
            <ul className="b3-list">
              {shown.nodes.map((n) => (
                <li key={n.id}>
                  <Checkbox
                    size="sm"
                    checked={selN.includes(n.id)}
                    disabled={!!overlay || narr !== null}
                    onChange={() => { toggle(n.id); setSelE([]) }}
                    label={<>{n.label}{n.shape ? ` (${n.shape === 'not' ? 'not' : 'grup'})` : ''}</>}
                  />
                </li>
              ))}
              {shown.edges.map((e) => (
                <li key={e.id}>
                  <Checkbox
                    size="sm"
                    checked={selE.includes(e.id)}
                    disabled={!!overlay || narr !== null}
                    onChange={() => { setSelE((s) => (s.includes(e.id) ? s.filter((x) => x !== e.id) : [e.id])); setSelN([]) }}
                    label={<>{label(e.source)} → {label(e.target)}{e.label ? ` (${e.label})` : ''}</>}
                  />
                </li>
              ))}
            </ul>
          </section>

          <div>
            {/* ---------- seçili öğe ---------- */}
            {editable && sel1 && (
              <section aria-label="Seçili düğüm">
                <h3>Seçili düğüm</h3>
                <div className="b3-row">
                  <Input size="sm" label="Etiket" aria-label="Düğüm etiketi" value={sel1.label} maxLength={200} onChange={(e) => setDraft(patchNode(draft, sel1.id, { label: e.target.value }))} />
                  {!sel1.shape && !sel1.topo && (
                    <>
                      <Select
                        size="sm"
                        label="Tür"
                        aria-label="Düğüm türü"
                        value={sel1.kind}
                        onChange={(e) => setDraft(patchNode(draft, sel1.id, { kind: e.target.value as DiagramNode['kind'] }))}
                        options={(Object.keys(KIND_LABEL) as Array<DiagramNode['kind']>).map((k) => ({ value: k, label: KIND_LABEL[k] }))}
                      />
                      <Select
                        size="sm"
                        label="Durum"
                        aria-label="Düğüm durumu"
                        value={sel1.status ?? ''}
                        onChange={(e) => setDraft(patchNode(draft, sel1.id, { status: (e.target.value || null) as DiagramNode['status'] }))}
                        options={[{ value: '', label: 'Yok' }, ...(Object.keys(STATUS_LABEL) as Array<keyof typeof STATUS_LABEL>).map((k) => ({ value: k, label: STATUS_LABEL[k] }))]}
                      />
                    </>
                  )}
                </div>
                {sel1.topo && <TopoNodeInspector draft={draft} node={sel1} setDraft={setDraft} />}
              </section>
            )}
            {sel1 && savedIds.has(sel1.id) && <PenpotLinks recordType="diagram" recordId={d.id} anchor={`node:${sel1.id}`} heading="Düğümün Penpot ekranı" />}
            {editable && selEdge && (
              <section aria-label="Seçili kenar">
                <h3>Seçili kenar</h3>
                <Input size="sm" label="Etiket" aria-label="Kenar etiketi" value={selEdge.label ?? ''} maxLength={200} onChange={(e) => { const { label: _l, ...rest } = selEdge; void _l; const v = e.target.value; setDraft({ ...draft, edges: draft.edges.map((x) => (x.id === selEdge.id ? (v ? { ...rest, label: v } : rest) : x)) }) }} />
                {topoMode && <TopoEdgeInspector draft={draft} edge={selEdge} setDraft={setDraft} />}
              </section>
            )}

            {/* ---------- kaydet ---------- */}
            {editable && (
              <section aria-label="Kaydet">
                <div className="b3-row">
                  <Input size="sm" aria-label="Sürüm notu" placeholder="Sürüm notu (isteğe bağlı)" value={summary} maxLength={300} onChange={(e) => setSummary(e.target.value)} />
                  <Button variant="primary" size="sm" disabled={!dirty || actions.save.isPending} onClick={save}>Kaydet (yeni sürüm)</Button>
                  <Button size="sm" disabled={!dirty} onClick={() => { setDraft(initial); setSelN([]); setSelE([]) }}>Vazgeç</Button>
                  {dirty && <Lozenge tone="warn">Kaydedilmemiş değişiklik</Lozenge>}
                </div>
              </section>
            )}

            {/* ---------- ajana istek (işaret) ---------- */}
            {editable && (
              <section aria-label="Ajana istek">
                <h3>Ajana istek</h3>
                <p className="small">Düğümleri seçin ve ne istediğinizi yazın: ajan için bağlı bir iş açılır ve ajan bunu MCP ile görür.</p>
                <Textarea size="sm" aria-label="İstek metni" rows={2} value={markText} maxLength={2000} onChange={(e) => setMarkText(e.target.value)} />
                <div className="b3-row">
                  <Button size="sm" variant="primary" disabled={!selN.length || !markText.trim() || selN.some((id) => !savedIds.has(id)) || actions.mark.isPending} onClick={sendMark}>Seçili düğümleri ajana işaretle</Button>
                  {selN.some((id) => !savedIds.has(id)) && <span className="small">Yeni düğümler önce kaydedilmeli.</span>}
                </div>
              </section>
            )}
            {marks.length > 0 && (
              <section aria-label="İşaretler">
                <h3>İşaretler</h3>
                <ul className="b3-list">
                  {marks.map((m) => (
                    <li key={m.id}>
                      <b>{m.issueKey}</b> <Lozenge>{m.issueStatus}</Lozenge> · {m.nodeIds.map(label).join(', ')} · <RelativeTime value={m.at} />
                      <div className="small">{m.text}</div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* ---------- iğneler ---------- */}
            {!overlay && target && (
              <section aria-label="İğneler">
                <h3>İğneler</h3>
                {threads.map((t) => (
                  <div key={t.id} className="b3-prop" data-testid="pin-thread">
                    <div className="b3-row">
                      <Lozenge>{t.question.key}</Lozenge>
                      <b>{t.question.title}</b>
                      <Lozenge tone={t.question.status === 'open' ? 'q' : 'done'}>{t.question.status === 'open' ? 'açık' : t.question.status}</Lozenge>
                    </div>
                    <ul className="b3-list">
                      {t.messages.map((m) => (
                        <li key={m.id}>
                          <b>{m.role === 'ceo' ? 'CEO' : m.by}</b> · <RelativeTime value={m.at} />
                          <div className="b3-msg">{m.text}</div>
                        </li>
                      ))}
                    </ul>
                    <div className="b3-row">
                      <Input size="sm" aria-label={`Yanıt (${t.question.key})`} value={reply[t.id] ?? ''} maxLength={4000} onChange={(e) => setReply((r) => ({ ...r, [t.id]: e.target.value }))} />
                      <Button size="sm" disabled={!(reply[t.id] ?? '').trim() || actions.reply.isPending} onClick={() => send(t.id)}>Yanıtla</Button>
                    </div>
                  </div>
                ))}
                {editable && targetSaved && (
                  <div className="b3-row">
                    <Input size="sm" aria-label="Yeni iğne sorusu" placeholder="Bu öğe için soru" value={pinTitle} maxLength={200} onChange={(e) => setPinTitle(e.target.value)} />
                    <Button size="sm" disabled={!pinTitle.trim() || actions.pin.isPending} onClick={pin}>İğnele</Button>
                  </div>
                )}
                {editable && !targetSaved && <p className="small">İğnelemek için öğe önce kaydedilmeli.</p>}
              </section>
            )}

            {/* ---------- anlatım adımları ---------- */}
            {editable && (
              <section aria-label="Anlatım adımları">
                <h3>Anlatım adımları</h3>
                <ol className="b3-list">
                  {draft.steps.map((s, i) => (
                    <li key={i}>
                      {s.text} <span className="small">({s.nodes.map(label).join(', ') || 'düğüm yok'})</span>
                      <span className="b3-row">
                        <Button size="sm" disabled={i === 0} onClick={() => setDraft(moveStep(draft, i, -1))}>Yukarı</Button>
                        <Button size="sm" disabled={i === stepCount - 1} onClick={() => setDraft(moveStep(draft, i, 1))}>Aşağı</Button>
                        <Button size="sm" onClick={() => setDraft(removeStep(draft, i))}>Adımı sil</Button>
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="b3-row">
                  <Input size="sm" aria-label="Adım açıklaması" placeholder="Seçili öğeler için açıklama" value={stepText} maxLength={1000} onChange={(e) => setStepText(e.target.value)} />
                  <Button size="sm" disabled={!stepText.trim() || (!selN.length && !selE.length)} onClick={() => { setDraft(addStep(draft, selN, selE, stepText.trim())); setStepText('') }}>Seçimden adım ekle</Button>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

