import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useNodesInitialized, useReactFlow, type Edge, type Node, type NodeProps, type OnNodesChange } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Check, ChevronLeft, Maximize2, Minimize2, ChevronRight, Flag, GitBranch, PanelRightClose, PanelRightOpen, Play, Sparkles, X } from 'lucide-react'
import { Button, CountBadge, EmptyState, Input, Lozenge, PageHeader, ProjectBadge, SortMenu, Tabs, TabPanel, Textarea, Toggle, cx, SORT_OPTIONS, isTypingTarget, pushFlag, useFullscreen, sortRows, useEscape, useOutsideClick, useUrlSort } from '../../ui'
import { useDyn, px } from '../../ui/dyn'
import { useStore } from '../../mocks/store'
import { QuestionForm } from './QuestionForm'
import { toMermaid, directionOf } from '../../mocks/mermaid'
import type { Diagram, DiagramNode, DiagramNodeStatus as NodeStatus } from '@tabtab/domain'
import { effectiveGraph, proposalToShow, type Mark } from './diagrams'
import './arch.css'
import { useScope } from '../../mocks/scope'

const STATUS_LABEL: Record<NodeStatus, string> = { done: 'Bitti', doing: 'Sürüyor', todo: 'Bekliyor', blocked: 'Engelli' }

interface BoxData extends Record<string, unknown> {
  label: string
  kind: DiagramNode['kind']
  status: NodeStatus | null
  dim: boolean
  hi: boolean
  mark: Mark
  noted: boolean
  pin: { key: string; answered: boolean; id: string } | null
  issue: { key: string; id: string } | null
  onPin: (el: HTMLElement, questionId: string) => void
}
type BoxNode = Node<BoxData, 'box'>

function BoxNodeView({ data, selected }: NodeProps<BoxNode>) {
  const { label, kind, status, dim, hi, mark, noted, pin, issue, onPin } = data
  return (
    <div className={cx('an', status && `s-${status}`, kind === 'karar' && 'k-karar', dim && 'dim', hi && 'hi', selected && 'sel', mark && `m-${mark}`)}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="an-label">
        {mark === 'added' && <span className="sr-only">Önerilen: </span>}
        {mark === 'removed' && <span className="sr-only">Silinmesi önerilen: </span>}
        {label}
      </div>
      <div className="an-foot">
        {status && issue ? (
          <Link className="an-st an-issue nodrag nopan" to={`/isler/${issue.id}`} aria-label={`${STATUS_LABEL[status]}, bağlı iş ${issue.key}`} title={`Bağlı iş: ${issue.key}`}>
            {STATUS_LABEL[status]} · {issue.key}
          </Link>
        ) : (
          status && <span className="an-st">{STATUS_LABEL[status]}</span>
        )}
        {noted && (
          <span className="an-note" title="Değişiklik isteği gönderildi">
            <Flag size={12} strokeWidth={1.75} aria-label="Değişiklik isteği gönderildi" />
          </span>
        )}
        {pin && (
          <button type="button" className={cx('an-pin nodrag nopan', pin.answered && 'done')} aria-label={`Soru ${pin.key}: ${pin.answered ? 'cevaplandı' : 'cevap bekliyor'}`} onClick={(e) => onPin(e.currentTarget, pin.id)}>
            {pin.key}
          </button>
        )}
      </div>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  )
}
const nodeTypes = { box: BoxNodeView }
/** Okunabilir en küçük yakınlaştırma. */
const MIN_ZOOM = 0.2
/** İlk sığdırmada alt sınır: küçük kalmasın, büyük graf kaydırılarak gezilir. */
const FIT_MIN_ZOOM = 0.75

const ARIA = {
  'controls.ariaLabel': 'Canvas denetimleri',
  'controls.zoomIn.ariaLabel': 'Yakınlaştır',
  'controls.zoomOut.ariaLabel': 'Uzaklaştır',
  'controls.fitView.ariaLabel': 'Sığdır',
  'controls.interactive.ariaLabel': 'Etkileşimi aç/kapat',
  'minimap.ariaLabel': 'Mini harita',
  'node.a11yDescription.default': 'Düğümü seçmek için Enter ya da Boşluk tuşuna basın.',
  'edge.a11yDescription.default': 'Bağlantı',
}

function DiagramView({ diagram }: { diagram: Diagram }) {
  const questions = useStore((s) => s.questions)
  const issues = useStore((s) => s.issues)
  const customerView = useStore((s) => s.customerView)
  const allPins = useStore((s) => s.diagramPins)
  const allRequests = useStore((s) => s.diagramRequests)
  const allProposals = useStore((s) => s.diagramProposals)
  const applyMermaid = useStore((s) => s.applyMermaid)
  const createRequest = useStore((s) => s.createDiagramRequest)
  const createPin = useStore((s) => s.createDiagramPin)
  const accept = useStore((s) => s.acceptProposal)
  const reject = useStore((s) => s.rejectProposal)
  const pins = useMemo(() => (customerView ? [] : allPins.filter((p) => p.diagramId === diagram.id && p.nodeId && diagram.nodes.some((n) => n.id === p.nodeId))), [allPins, diagram, customerView])
  const requests = useMemo(() => allRequests.filter((r) => r.diagramId === diagram.id), [allRequests, diagram.id])
  const proposal = customerView ? null : proposalToShow(allProposals, diagram.id)
  const [draft, setDraft] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [pinTitle, setPinTitle] = useState('')
  const code = draft ?? diagram.mermaid ?? toMermaid(diagram.nodes, diagram.edges, directionOf(diagram.mermaid))
  const rf = useReactFlow()
  const [tab, setTab] = useState<'gorsel' | 'kod'>('gorsel')
  const [showLayer, setShowLayer] = useState(true)
  const [step, setStep] = useState<number | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>({})
  const [pinOpen, setPinOpen] = useState<{ qid: string; x: number; y: number } | null>(null)
  const [note, setNote] = useState('')
  const [sentNote, setSentNote] = useState<string | null>(null)
  const [side, setSide] = useState(true)
  const wrap = useRef<HTMLDivElement>(null)
  const [fsRef, fs] = useFullscreen<HTMLDivElement>()
  const pop = useRef<HTMLDivElement>(null)

  const graph = useMemo(() => effectiveGraph(diagram, proposal, showLayer), [diagram, proposal, showLayer])
  const cur = step !== null ? diagram.steps[step] : null
  const nodeById = (id: string) => graph.nodes.find((n) => n.id === id)

  const onPin = useCallback((el: HTMLElement, qid: string) => {
    const w = wrap.current?.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const width = w?.width ?? 600
    setPinOpen({ qid, x: Math.max(8, Math.min(r.left - (w?.left ?? 0), width - 336)), y: Math.max(8, r.bottom - (w?.top ?? 0) + 6) })
  }, [])

  const nodes = useMemo<BoxNode[]>(
    () =>
      graph.nodes.map((n) => {
        const pinDef = pins.find((p) => p.nodeId === n.id)
        const q = pinDef ? questions.find((x) => x.id === pinDef.questionId) : undefined
        const iss = n.issueKey ? issues.find((x) => x.key === n.issueKey) : undefined
        return {
          id: n.id,
          type: 'box',
          position: pos[n.id] ?? { x: n.x, y: n.y },
          selected: selected === n.id,
          data: {
            label: n.label,
            kind: n.kind,
            status: n.status,
            dim: !!cur && !cur.nodes.includes(n.id),
            hi: !!cur && cur.nodes.includes(n.id),
            mark: n.mark,
            noted: requests.some((r) => r.nodeId === n.id && r.status === 'open'),
            pin: q ? { key: q.key, answered: q.status !== 'open' && q.status !== 'clarification_requested', id: q.id } : null,
            issue: iss ? { key: iss.key, id: iss.id } : null,
            onPin,
          },
        }
      }),
    [graph, pins, questions, issues, pos, selected, cur, requests, onPin],
  )

  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map((e) => {
        const hi = !!cur && cur.edges.includes(e.id)
        const kind = e.mark ?? (hi ? 'hi' : 'sub')
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.label,
          type: 'smoothstep',
          selectable: false,
          focusable: false,
          markerEnd: `url(#arch-arrow-${kind})`,
          className: cx('ae', `ae-${kind}`, !!cur && !hi && 'ae-dim'),
        }
      }),
    [graph, cur],
  )

  const onNodesChange = useCallback<OnNodesChange<BoxNode>>((changes) => {
    for (const c of changes) {
      if (c.type === 'position' && c.position) {
        const p = c.position
        setPos((x) => ({ ...x, [c.id]: p }))
      } else if (c.type === 'select' && c.selected) {
        setSelected(c.id)
        setSentNote(null)
      }
    }
  }, [])

  useEffect(() => {
    if (!cur) return
    rf.fitView({ nodes: cur.nodes.map((id) => ({ id })), padding: 0.8, maxZoom: 1.2, duration: 0 })
  }, [cur, rf])

  /** Diyagram alanı doldursun: açılışta, sekme dönüşünde, graf (öneri) değişince ve kutu boyutu değişince sığdır. */
  const fit = useCallback(() => rf.fitView({ padding: 0.08, minZoom: FIT_MIN_ZOOM, maxZoom: 1.25, duration: 0 }), [rf])
  const measured = useNodesInitialized()
  useEffect(() => {
    if (cur || tab !== 'gorsel') return
    const id = requestAnimationFrame(() => fit())
    return () => cancelAnimationFrame(id)
  }, [cur, tab, graph, fit, measured, side])
  useEffect(() => {
    const el = wrap.current
    if (!el || typeof ResizeObserver === 'undefined' || cur) return
    let id = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(id)
      id = requestAnimationFrame(() => fit())
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(id)
    }
  }, [cur, tab, fit])
  useEffect(() => {
    const t = setTimeout(() => fit(), 60)
    return () => clearTimeout(t)
  }, [fs.mode, fit])

  const closePin = () => setPinOpen(null)
  useEscape(!!pinOpen, closePin)
  useOutsideClick(pop, !!pinOpen, closePin)
  useDyn(pop, { '--dv-l': px(pinOpen?.x), '--dv-t': px(pinOpen?.y) })
  const pinQuestion = pinOpen ? questions.find((q) => q.id === pinOpen.qid) : undefined

  const sel = selected ? nodeById(selected) : undefined
  const selIssue = sel?.issueKey ? issues.find((x) => x.key === sel.issueKey) : undefined
  const selRequests = requests.filter((r) => r.nodeId === selected)
  const sendNote = () => {
    if (!sel || !note.trim()) return
    if (!createRequest(diagram.id, sel.id, note)) return
    pushFlag({ channel: 'bildirim', title: 'Değişiklik isteği gönderildi', description: `${sel.label}: ${note.trim()}` })
    setSentNote(sel.id)
    setNote('')
  }
  const addPin = () => {
    if (!sel || !pinTitle.trim()) return
    const q = createPin(diagram.id, { nodeId: sel.id }, { title: pinTitle })
    if (!q) return
    pushFlag({ channel: 'soru', title: `${q.key} · ${q.title}`, description: `${sel.label} düğümüne iğnelendi.` })
    setPinTitle('')
  }
  const applyCode = () => {
    if (draft === null || draft === diagram.mermaid) {
      setDraft(null)
      setTab('gorsel')
      return
    }
    const r = applyMermaid(diagram.id, draft)
    if (!r.ok) {
      setCodeError(r.error)
      return
    }
    setCodeError(null)
    setDraft(null)
    setTab('gorsel')
    pushFlag({ channel: 'basari', title: 'Kod canvas\'a uygulandı', description: diagram.title })
  }

  const sug = proposal
  const sugPending = !!sug && sug.status === 'pending'

  return (
    <div className="arch-view">
      <svg className="arch-defs" width="0" height="0" aria-hidden="true">
        <defs>
          {(['sub', 'hi', 'added', 'removed'] as const).map((k) => (
            <marker key={k} id={`arch-arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M0 0L10 5L0 10z" className={`am-${k}`} />
            </marker>
          ))}
        </defs>
      </svg>
      <div className="arch-bar">
        <Tabs
          aria-label="Görünüm"
          idPrefix="arch"
          value={tab}
          onChange={(id) => setTab(id as 'gorsel' | 'kod')}
          items={[
            { id: 'gorsel', label: 'Görsel' },
            { id: 'kod', label: 'Mermaid kodu' },
          ]}
        />
        <div className="arch-bar-r">
          <Button size="sm" aria-pressed={side} aria-label={side ? 'Ayrıntı panelini daralt' : 'Ayrıntı panelini aç'} onClick={() => setSide(!side)}>
            {side ? <PanelRightClose size={14} strokeWidth={1.75} aria-hidden="true" /> : <PanelRightOpen size={14} strokeWidth={1.75} aria-hidden="true" />}
            Ayrıntılar
          </Button>
          <Button size="sm" selected={step !== null} aria-pressed={step !== null} onClick={() => {
            setStep(step === null ? 0 : null)
            setSide(true)
          }}>
            <Play size={14} strokeWidth={1.75} aria-hidden="true" />
            Anlatım modu
          </Button>
          {sugPending && <Toggle size="sm" label="Öneri katmanı" checked={showLayer} onChange={setShowLayer} />}
        </div>
      </div>

      <TabPanel idPrefix="arch" id="kod" value={tab}>
        <div className="arch-code">
          <p className="subtle">
            {customerView ? 'Kod salt okunur.' : 'Yalnız "flowchart" desteklenir: düğüm[etiket], A --> B, A -- metin --> B. "Canvas\'a uygula" kodu gerçek grafa çevirir.'}
          </p>
          <Textarea
            className="arch-code-in"
            aria-label="Mermaid kodu"
            spellCheck={false}
            rows={Math.min(18, Math.max(6, code.split('\n').length + 1))}
            readOnly={customerView}
            value={code}
            error={codeError ?? undefined}
            onChange={(e) => {
              setDraft(e.target.value)
              setCodeError(null)
            }}
          />
          <Button variant="primary" size="sm" onClick={customerView ? () => setTab('gorsel') : applyCode}>
            <GitBranch size={14} strokeWidth={1.75} aria-hidden="true" />
            {customerView ? 'Canvas\'ta aç' : 'Canvas\'a uygula'}
          </Button>
        </div>
      </TabPanel>

      <TabPanel idPrefix="arch" id="gorsel" value={tab}>
        <div
          ref={fsRef}
          className={cx('arch-body dv-panel', !side && 'side-off', fs.active && 'dv-fs')}
          data-fullscreen={fs.mode}
          data-testid="canvas-panel"
          aria-keyshortcuts="F"
          onKeyDown={(e) => {
            if (!e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target) && (e.key === 'f' || e.key === 'F')) {
              e.preventDefault()
              fs.toggle()
            }
          }}
        >
          <div className="arch-canvas" ref={wrap}>
            <Button icon size="sm" className="arch-fs" aria-label={fs.active ? 'Tam ekrandan çık' : 'Tam ekran'} title={`${fs.active ? 'Tam ekrandan çık' : 'Tam ekran'} (F)`} onClick={fs.toggle}>
              {fs.active ? <Minimize2 size={14} strokeWidth={1.75} aria-hidden="true" /> : <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />}
            </Button>
            <ReactFlow<BoxNode, Edge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onPaneClick={() => setSelected(null)}
              nodesConnectable={false}
              fitView
              fitViewOptions={{ padding: 0.08, minZoom: FIT_MIN_ZOOM, maxZoom: 1.25 }}
              onInit={() => requestAnimationFrame(() => fit())}
              minZoom={MIN_ZOOM}
              maxZoom={2}
              proOptions={{ hideAttribution: true }}
              ariaLabelConfig={ARIA}
              aria-label={`${diagram.title} diyagramı`}
            >
              <Background gap={16} />
              <Controls showInteractive={false} position="bottom-left" />
              <MiniMap className="arch-mini u-width-160_height-100" pannable zoomable position="bottom-right" />
            </ReactFlow>
            {pinOpen && pinQuestion && (
              <div ref={pop} className="arch-pop dv-l dv-t" role="dialog" aria-label={`Soru ${pinQuestion.key}`}>
                <div className="arch-pop-h">
                  <b>{pinQuestion.key}</b>
                  <span>{pinQuestion.title}</span>
                  <Button icon size="sm" variant="subtle" aria-label="Kapat" onClick={closePin}>
                    <X size={14} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>
                <QuestionForm question={pinQuestion} />
              </div>
            )}
          </div>

          <aside className="arch-side" aria-label="Ayrıntılar" hidden={!side}>
            {cur && (
              <section className="arch-sec" aria-label="Anlatım">
                <h3>
                  Anlatım <span className="subtle">Adım {step! + 1} / {diagram.steps.length}</span>
                </h3>
                <p aria-live="polite">{cur.text}</p>
                <div className="arch-btns">
                  <Button size="sm" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, (s ?? 0) - 1))}>
                    <ChevronLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                    Önceki
                  </Button>
                  <Button size="sm" variant="primary" disabled={step === diagram.steps.length - 1} onClick={() => setStep((s) => Math.min(diagram.steps.length - 1, (s ?? 0) + 1))}>
                    Sonraki
                    <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>
              </section>
            )}

            {sug && (
              <section className="arch-sec arch-sug" aria-label="Ajan önerisi">
                <h3>
                  <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /> Ajan önerisi
                  {sug.status !== 'pending' && <Lozenge tone={sug.status === 'accepted' ? 'done' : 'def'}>{sug.status === 'accepted' ? 'Kabul edildi' : 'Reddedildi'}</Lozenge>}
                </h3>
                <p>{sug.summary}</p>
                <p className="subtle">{sug.by}</p>
                <p className="subtle arch-legend">
                  <span className="lg add" /> eklenen <span className="lg del" /> silinen
                </p>
                {sugPending && (
                  <div className="arch-btns">
                    <Button size="sm" variant="primary" onClick={() => accept(sug.id) && pushFlag({ channel: 'basari', title: 'Öneri kabul edildi', description: diagram.title })}>
                      <Check size={14} strokeWidth={1.75} aria-hidden="true" />
                      Kabul
                    </Button>
                    <Button size="sm" variant="subtle" onClick={() => reject(sug.id) && pushFlag({ channel: 'bildirim', title: 'Öneri reddedildi', description: diagram.title })}>
                      Ret
                    </Button>
                  </div>
                )}
              </section>
            )}

            <section className="arch-sec" aria-label="Seçili düğüm">
              {sel ? (
                <>
                  <h3>{sel.label}</h3>
                  <p className="subtle">
                    {sel.kind}
                    {sel.status && ` · ${STATUS_LABEL[sel.status]}`}
                  </p>
                  {selIssue && (
                    <p>
                      Bağlı iş: <Link to={`/isler/${selIssue.id}`}>{selIssue.key} · {selIssue.title}</Link>
                    </p>
                  )}
                  {!customerView && (
                    <>
                      <Textarea aria-label="Düğüm notu" label="CEO notu" placeholder='Örn. "burada ödeme adımı eksik"' rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
                      <div className="arch-btns">
                        <Button size="sm" variant="primary" disabled={!note.trim()} onClick={sendNote}>
                          Değişiklik isteği gönder
                        </Button>
                      </div>
                    </>
                  )}
                  {sentNote === sel.id && (
                    <p className="arch-ok" role="status">
                      Değişiklik isteği gönderildi.
                    </p>
                  )}
                  {selRequests.length > 0 && (
                    <ul className="arch-reqs" aria-label="Gönderilen istekler">
                      {selRequests.map((r) => (
                        <li key={r.id}>
                          {r.text} <Lozenge tone={r.status === 'open' ? 'warn' : 'done'}>{r.status === 'open' ? 'Açık' : 'İşlendi'}</Lozenge>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!customerView && (
                    <div className="arch-pinform">
                      <Input aria-label="İğneli soru başlığı" label="Bu düğüme soru iğnele" placeholder="Soru başlığı" value={pinTitle} onChange={(e) => setPinTitle(e.target.value)} />
                      <div className="arch-btns">
                        <Button size="sm" disabled={!pinTitle.trim()} onClick={addPin}>
                          Soru aç ve iğnele
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="subtle">Not bırakmak için bir düğüm seçin (Tab ile düğüme gidip Enter).</p>
              )}
            </section>
          </aside>
        </div>
      </TabPanel>
    </div>
  )
}

const SORT_KEYS = ['updated', 'created', 'name']

export function ArchitecturePage() {
  const scope = useScope()
  const [sp, setSp] = useSearchParams()
  const customerView = useStore((s) => s.customerView)
  const questions = useStore((s) => s.questions)
  const allDiagrams = useStore((s) => s.diagrams)
  const allPins = useStore((s) => s.diagramPins)
  const proposals = useStore((s) => s.diagramProposals)
  const [sort, setSort] = useUrlSort(undefined, SORT_KEYS)

  const list = useMemo(
    () =>
      sortRows(
        allDiagrams.filter((d) => scope.ids.includes(d.projectId) && (!customerView || d.visibility === 'customer')),
        sort,
        { updated: (d) => d.updatedAt, created: (d) => d.createdAt, name: (d) => d.title },
      ),
    [allDiagrams, scope.ids, customerView, sort],
  )
  const current = list.find((d) => d.id === sp.get('d')) ?? list[0]
  const pick = (id: string) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev)
        n.set('d', id)
        return n
      },
      { replace: true },
    )

  return (
    <div className="arch">
      <PageHeader title="Mimari" description="Diyagramlar: canvas, mermaid kodu, anlatım modu ve ajan önerileri." />
      {list.length === 0 || !current ? (
        <EmptyState title="Bu kapsamda diyagram yok" description={customerView ? 'Müşteri görünümünde yalnız müşteriye açık diyagramlar görünür.' : 'Ajan bir diyagram çizince burada listelenir.'} />
      ) : (
        <div className="arch-grid">
          <div className="arch-side-l">
            <SortMenu value={sort} onChange={setSort} options={SORT_OPTIONS.filter((o) => SORT_KEYS.includes(o.key))} />
            <nav className="arch-list" aria-label="Diyagramlar">
              {list.map((d) => {
                const open = customerView ? 0 : allPins.filter((p) => p.diagramId === d.id && questions.find((q) => q.id === p.questionId)?.status === 'open').length
                const pending = !customerView && proposals.some((p) => p.diagramId === d.id && p.status === 'pending')
                const proj = scope.projects.find((p) => p.id === d.projectId)
                return (
                  <button key={d.id} type="button" className="arch-li" aria-current={d.id === current.id ? 'true' : undefined} onClick={() => pick(d.id)}>
                    {scope.multi && proj ? <ProjectBadge short={proj.short} color={proj.color} size="sm" /> : <GitBranch size={14} strokeWidth={1.75} aria-hidden="true" />}
                    <span className="arch-li-t">{d.title}</span>
                    {open > 0 && <CountBadge value={open} tone="q" />}
                    {pending && <Lozenge tone="warn">Öneri</Lozenge>}
                  </button>
                )
              })}
            </nav>
          </div>
          <div className="arch-main">
            <ReactFlowProvider key={current.id}>
              <DiagramView diagram={current} />
            </ReactFlowProvider>
          </div>
        </div>
      )}
    </div>
  )
}
