import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ChevronsLeft, ChevronsRight, GripVertical, MessageSquare, MoreHorizontal, Plus } from 'lucide-react'
import type { Issue } from '@tabtab/domain'
import { Button, Menu } from '../../../ui'
import { dyn } from '../../../ui/dyn'
import { pushFlag } from '../../../ui/flags'
import { useActions, useCustomerView, useGit, useIssueMeta } from '../../../data'
import { useScope } from '../../../mocks/scope'
import { pullRequestsOfIssue } from '../../../mocks/selectors'
import { ClaimBadge } from '../../work/ClaimBadge'
import { useClaimMap } from '../../work/agentWorkHooks'
import { dropPatch, groupIssues, type Group, type GroupKey } from '../model'
import { QuickAdd } from '../pickers'
import { SubChip, groupProject, quickPatch, type ViewProps } from '../cards'
import { KbAssigneeChip, KbCycleChip, KbDateChip, KbLabelsChip, KbModuleChip, KbPriorityChip, KbStateChip, StateIcon } from './chips'
import { edgeSpeed, locate, neighbours, sortedByKey, stepTarget, type DropTarget } from './dnd'
import { clearLegacyWip, readLegacyWip, useKanbanPrefs, wipExceeded } from './prefs'
import './kanban.css'

// Plane benzeri Kanban: sabit genişlikli sütunlar, sütun içi bağımsız kaydırma, yüzme şeritleri, sürükle-bırak (fare, dokunma,
// klavye), sütun başına hızlı ekleme, WIP sınırı. Taşıma tek PATCH'tir: durum/grup alanı + `position` (kesirli dizin); ETag
// http katmanında. Hata olursa kart eski yerine döner (iyimser güncelleme geri alınır) ve eylem katmanı toast gösterir.

interface Col extends Group {
  items: Issue[]
}
interface Lane {
  id: string
  label: string
  cols: Col[]
}

const CI_LABEL = { passed: 'Geçti', failed: 'Kaldı', running: 'Çalışıyor', none: '' } as const
const CI_TONE = { passed: 'done', failed: 'err', running: 'prog', none: 'def' } as const

interface DragState {
  id: string
  mode: 'pointer' | 'keyboard'
  from: DropTarget
  target: DropTarget
}

export function KanbanView(v: ViewProps) {
  const { ctx, display, customer } = v
  const { updateIssue, createIssue, setWipLimit } = useActions()
  const scope = useScope()
  const claims = useClaimMap()
  const git = useGit()
  const prefs = useKanbanPrefs()
  // WIP sınırı proje durumuna aittir: yalnız tek proje kapsamında (ve durum sütunlarında) uygulanır.
  const soleProject = scope.projects.length === 1 ? scope.projects[0]!.id : null
  const scopeKey = soleProject ?? 'all'
  const meta = useIssueMeta()
  const isCeo = !useCustomerView()
  const hintId = useId()

  const rootRef = useRef<HTMLDivElement>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [opt, setOpt] = useState<{ id: string; target: DropTarget } | null>(null)
  const [live, setLive] = useState('')
  const [adding, setAdding] = useState<{ key: string; where: 'top' | 'bottom' } | null>(null)
  const [wipEdit, setWipEdit] = useState<string | null>(null)
  const suppressClick = useRef(false)

  // Eski tarayıcı WIP değerleri bir kez sunucuya taşınır (yalnız CEO; sunucuda sınırı olmayan durumlara), sonra silinir.
  const migrating = useRef(false)
  useEffect(() => {
    if (migrating.current || !isCeo || meta.status !== 'ready' || meta.data.states.length === 0) return
    const legacy = readLegacyWip()
    if (legacy.length === 0) return
    migrating.current = true
    void (async () => {
      let failed = false
      for (const l of legacy) {
        const st = meta.data.states.find((s) => s.projectId === l.projectId && s.slug === l.slug)
        if (!st || (st.wipLimit ?? null) !== null) continue
        const r = await setWipLimit(l.projectId, st.id, l.limit)
        if (!r.ok) failed = true
      }
      if (!failed) clearLegacyWip()
    })()
  }, [isCeo, meta.status, meta.data.states, setWipLimit])

  const setDragBoth = (d: DragState | null) => {
    dragRef.current = d
    setDrag(d)
  }

  /* ---------- model: şeritler ve sütunlar ---------- */

  const swim = display.subGroup !== 'none' && display.subGroup !== display.group
  const lanes = useMemo<Lane[]>(() => {
    const laneGroups: Group[] = swim ? groupIssues(v.issues, display.subGroup, ctx) : [{ id: 'all', label: '', items: v.issues }]
    const out: Lane[] = laneGroups.map((l) => ({
      id: l.id,
      label: l.label,
      cols: groupIssues(l.items, display.group, ctx, true).map((c) => ({ ...c, items: sortedByKey(c.items) })),
    }))
    if (!opt) return out
    // iyimser yerleşim: kart hedef sütuna sürülmüş gibi gösterilir
    const moved = v.issues.find((i) => i.id === opt.id)
    if (!moved) return out
    return out.map((l) => ({
      ...l,
      cols: l.cols.map((c) => {
        const rest = c.items.filter((i) => i.id !== opt.id)
        if (l.id === opt.target.lane && c.id === opt.target.col) {
          const items = [...rest]
          items.splice(Math.min(opt.target.index, items.length), 0, moved)
          return { ...c, items }
        }
        return rest.length === c.items.length ? c : { ...c, items: rest }
      }),
    }))
  }, [v.issues, ctx, display.group, display.subGroup, swim, opt])

  // Sunucu verisi (yeni satırlar) gelince iyimser yerleşim bırakılır; gelmezse zaman aşımı.
  const [seenIssues, setSeenIssues] = useState(v.issues)
  if (seenIssues !== v.issues) {
    setSeenIssues(v.issues)
    if (opt) setOpt(null)
  }
  useEffect(() => {
    if (!opt) return
    const t = window.setTimeout(() => setOpt(null), 4000)
    return () => window.clearTimeout(t)
  }, [opt])

  const find = useCallback((id: string) => v.issues.find((i) => i.id === id), [v.issues])
  const originOf = (id: string): DropTarget | null => {
    for (const l of lanes) for (const c of l.cols) {
      const index = c.items.findIndex((i) => i.id === id)
      if (index >= 0) return { lane: l.id, col: c.id, index }
    }
    return null
  }

  /* ---------- taşıma ---------- */

  const commit = useCallback(
    async (id: string, t: DropTarget) => {
      const issue = find(id)
      const lane = lanes.find((l) => l.id === t.lane)
      const col = lane?.cols.find((c) => c.id === t.col)
      if (!issue || !lane || !col) return
      const origin = originOf(id)
      if (origin && origin.lane === t.lane && origin.col === t.col && origin.index === t.index) return
      const claim = claims.get(id)
      if (claim) {
        const why = `${issue.key} şu an ${claim.agentId} ajanında kilitli; kilit bitene kadar taşınamaz.`
        pushFlag({ channel: 'hata', title: `${issue.key} taşınamadı`, description: why })
        setLive(why)
        return
      }
      const moves: Array<[GroupKey, string]> = [[display.group, t.col]]
      if (lane.id !== 'all') moves.push([display.subGroup, t.lane])
      let patch: Record<string, unknown> = {}
      for (const [k, gid] of moves) {
        const d = dropPatch(k, gid, issue, ctx)
        if (!d.ok) {
          pushFlag({ channel: 'hata', title: `${issue.key} taşınamadı`, description: d.reason })
          setLive(`${issue.key} taşınamadı: ${d.reason}`)
          return
        }
        patch = { ...patch, ...d.patch }
      }
      // Durum taşıması tek PATCH: kısa ad yerine durum kimliği (sunucu kuralı K-2 aynı istekte çalışır).
      if (typeof patch.status === 'string') {
        const st = ctx.states.find((s) => s.projectId === issue.projectId && s.slug === patch.status)
        if (st) {
          patch.stateId = st.id
          delete patch.status
        }
      }
      const list = col.items.filter((i) => i.id !== id)
      patch.position = neighbours(list, t.index, issue.projectId)
      setOpt({ id, target: t })
      setLive(`${issue.key} taşınıyor.`)
      const r = await updateIssue(id, patch as Parameters<typeof updateIssue>[1])
      if (!r.ok) {
        setOpt(null)
        setLive(`${issue.key} taşınamadı: ${r.reason}. Kart eski yerine döndü.`)
      } else {
        setLive(`${issue.key} ${col.label || 'Tüm işler'} sütununa taşındı, ${t.index + 1}. sıra.`)
      }
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`[data-kb-card="${id}"]`)?.focus({ preventScroll: true })))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [find, lanes, claims, display.group, display.subGroup, ctx, updateIssue],
  )
  const commitRef = useRef(commit)
  useEffect(() => {
    commitRef.current = commit
  })

  /* ---------- işaretçi sürükleme (fare + dokunma) ---------- */

  const stRef = useRef<{ id: string; sx: number; sy: number; x: number; y: number; started: boolean; touch: boolean; timer: number; raf: number; ox: number; oy: number } | null>(null)

  // Dinleyiciler her çizimde yeniden oluşmasın: sabit sarmalayıcılar güncel uygulamayı çağırır.
  const impl = useRef<{ move: (e: PointerEvent) => void; up: () => void; cancel: () => void }>({ move: () => undefined, up: () => undefined, cancel: () => undefined })
  const stableMove = useCallback((e: PointerEvent) => impl.current.move(e), [])
  const stableUp = useCallback(() => impl.current.up(), [])
  const stableCancel = useCallback(() => impl.current.cancel(), [])
  const blockTouch = useCallback((e: TouchEvent) => {
    if (stRef.current?.started && e.cancelable) e.preventDefault()
  }, [])
  const endPointer = useCallback(() => {
    const s = stRef.current
    if (!s) return
    window.clearTimeout(s.timer)
    window.cancelAnimationFrame(s.raf)
    stRef.current = null
    window.removeEventListener('pointermove', stableMove)
    window.removeEventListener('pointerup', stableUp)
    window.removeEventListener('pointercancel', stableCancel)
    window.removeEventListener('touchmove', blockTouch)
  }, [stableMove, stableUp, stableCancel, blockTouch])

  const place = (x: number, y: number) => {
    const s = stRef.current
    const g = ghostRef.current
    if (!s || !g) return
    g.style.setProperty('--kb-x', `${x - s.ox}px`)
    g.style.setProperty('--kb-y', `${y - s.oy}px`)
    const root = rootRef.current
    const d = dragRef.current
    if (!root || !d) return
    const t = locate(root, x, y, d.id)
    if (t && (t.lane !== d.target.lane || t.col !== d.target.col || t.index !== d.target.index)) setDragBoth({ ...d, target: t })
  }

  const loop = () => {
    const s = stRef.current
    const root = rootRef.current
    if (!s || !root || !s.started) return
    const r = root.getBoundingClientRect()
    const vx = edgeSpeed(s.x, r.left, r.right)
    if (vx) root.scrollLeft += vx
    const colEl = Array.from(root.querySelectorAll<HTMLElement>('[data-kb-col]')).find((el) => {
      const b = el.getBoundingClientRect()
      return s.x >= b.left && s.x <= b.right
    })
    const cards = colEl?.querySelector<HTMLElement>('.kb-cards')
    if (cards) {
      const b = cards.getBoundingClientRect()
      const vy = edgeSpeed(s.y, b.top, b.bottom)
      if (vy) cards.scrollTop += vy
    }
    if (vx || cards) place(s.x, s.y)
    s.raf = window.requestAnimationFrame(loop)
  }

  const begin = () => {
    const s = stRef.current
    if (!s || s.started) return
    const origin = originOf(s.id)
    if (!origin) return
    s.started = true
    suppressClick.current = true
    setDragBoth({ id: s.id, mode: 'pointer', from: origin, target: origin })
    place(s.x, s.y)
    s.raf = window.requestAnimationFrame(loop)
  }

  const onMove = (e: PointerEvent) => {
    const s = stRef.current
    if (!s) return
    s.x = e.clientX
    s.y = e.clientY
    const dist = Math.hypot(e.clientX - s.sx, e.clientY - s.sy)
    if (!s.started) {
      if (s.touch) {
        if (dist > 8) endPointer() // kaydırma niyeti: sürüklemeyi bırak
      } else if (dist > 5) begin()
      return
    }
    place(e.clientX, e.clientY)
  }
  const onUp = () => {
    const s = stRef.current
    const d = dragRef.current
    const started = s?.started
    endPointer()
    if (started && d) {
      setDragBoth(null)
      void commitRef.current(d.id, d.target)
      window.setTimeout(() => (suppressClick.current = false), 0)
    }
  }
  const onCancel = () => {
    const started = stRef.current?.started
    endPointer()
    if (started) {
      setDragBoth(null)
      setLive('Taşıma iptal edildi.')
      window.setTimeout(() => (suppressClick.current = false), 0)
    }
  }

  useEffect(() => {
    impl.current = { move: onMove, up: onUp, cancel: onCancel }
  })
  useEffect(() => endPointer, [endPointer])

  const onCardPointerDown = (e: ReactPointerEvent<HTMLElement>, issue: Issue) => {
    if (customer || (e.pointerType === 'mouse' && e.button !== 0) || stRef.current) return
    if ((e.target as HTMLElement).closest('button,a,input,select,textarea,.is-pick,[role="menu"]')) return
    const r = e.currentTarget.getBoundingClientRect()
    const touch = e.pointerType !== 'mouse'
    const g = ghostRef.current
    if (g) g.style.setProperty('--kb-w', `${r.width}px`)
    stRef.current = { id: issue.id, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, started: false, touch, timer: 0, raf: 0, ox: e.clientX - r.left, oy: e.clientY - r.top }
    if (touch) stRef.current.timer = window.setTimeout(begin, 260)
    window.addEventListener('pointermove', stableMove)
    window.addEventListener('pointerup', stableUp)
    window.addEventListener('pointercancel', stableCancel)
    window.addEventListener('touchmove', blockTouch, { passive: false })
  }

  /* ---------- klavye sürükleme ---------- */

  const flatCols = (lane: string) => (lanes.find((l) => l.id === lane)?.cols ?? []).map((c) => ({ id: c.id, count: c.items.filter((i) => i.id !== dragRef.current?.id).length }))
  const describe = (t: DropTarget, issue: Issue) => {
    const lane = lanes.find((l) => l.id === t.lane)
    const col = lane?.cols.find((c) => c.id === t.col)
    const n = (col?.items.filter((i) => i.id !== issue.id).length ?? 0) + 1
    return `${issue.key}: ${lane && lane.id !== 'all' ? `${lane.label}, ` : ''}${col?.label ?? ''} sütunu, ${t.index + 1} / ${n}. sıra`
  }

  const onCardKey = (e: ReactKeyboardEvent<HTMLElement>, issue: Issue) => {
    if (e.target !== e.currentTarget) return
    const d = dragRef.current
    if (d && d.mode === 'keyboard' && d.id === issue.id) {
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault()
        setDragBoth(null)
        void commit(issue.id, d.target)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        setDragBoth(null)
        setLive(`${issue.key} taşıma iptal edildi.`)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        const t = stepTarget(d.target, e.key, flatCols(d.target.lane))
        setDragBoth({ ...d, target: t })
        setLive(describe(t, issue))
      } else if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault()
        const li = lanes.findIndex((l) => l.id === d.target.lane)
        const nl = lanes[Math.min(lanes.length - 1, Math.max(0, li + (e.key === 'PageDown' ? 1 : -1)))]
        if (nl) {
          const t = { lane: nl.id, col: d.target.col, index: 0 }
          setDragBoth({ ...d, target: t })
          setLive(describe(t, issue))
        }
      }
      return
    }
    if (e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault()
      if (customer) return
      const origin = originOf(issue.id)
      if (!origin) return
      setDragBoth({ id: issue.id, mode: 'keyboard', from: origin, target: origin })
      setLive(`${issue.key} kaldırıldı. ${describe(origin, issue)}. Sütun için sol sağ ok, sıra için yukarı aşağı ok, bırakmak için Boşluk, vazgeçmek için Esc.`)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      v.onOpen(issue.id)
    } else if (!customer && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const k = e.key.toLowerCase()
      const pick = k === 's' ? 'state' : k === 'p' ? 'priority' : k === 'a' ? 'assignee' : k === 'l' ? 'labels' : null
      if (pick) {
        const btn = e.currentTarget.querySelector<HTMLElement>(`[data-kb-pick="${pick}"] button`)
        if (btn) {
          e.preventDefault()
          btn.click()
        }
      }
    }
  }

  // Klavye taşıması sırasında odak kartta kalır; kart yerinde olduğu için odak kaybolmaz.
  const ci = useMemo(() => {
    const m = new Map<string, keyof typeof CI_LABEL>()
    for (const i of v.issues) {
      const pr = pullRequestsOfIssue(git.pullRequests, i.key)[0]
      if (pr && pr.ciStatus !== 'none') m.set(i.id, pr.ciStatus)
    }
    return m
  }, [v.issues, git.pullRequests])

  /* ---------- hızlı ekleme ---------- */

  const quickAdd = async (lane: Lane, col: Col, title: string, where: 'top' | 'bottom') => {
    const projectId = groupProject(ctx, display.group, col)
    const lg: Group | null = lane.id === 'all' ? null : { id: lane.id, label: lane.label, items: [] }
    const patch = { ...quickPatch(ctx, display.group, col, projectId), ...(lg ? quickPatch(ctx, display.subGroup, lg, projectId) : {}) }
    const r = await createIssue({ projectId, title, ...(patch as object) })
    if (!r.ok) return
    pushFlag({ channel: 'basari', title: `${r.data.key} oluşturuldu`, description: r.data.title })
    setLive(`${r.data.key} ${col.label} sütununa eklendi.`)
    if (where === 'top') {
      const first = col.items.find((i) => i.projectId === projectId)
      if (first) await updateIssue(r.data.id, { position: { after: null, before: first.id } })
    }
  }

  /* ---------- çizim ---------- */

  const hasGhost = drag?.mode === 'pointer'
  const dragged = drag ? find(drag.id) : undefined

  return (
    <div className={`kb${drag ? ' dragging' : ''}`}>
      <p id={hintId} className="sr-only">
        Kartı taşımak için Boşluk tuşuna basın, ok tuşlarıyla sütun ve sıra seçin, Boşluk ile bırakın, Esc ile vazgeçin. Enter ayrıntıyı açar. S durum, P öncelik, A atanan, L etiket menüsünü açar.
      </p>
      <div className="sr-only" role="status" aria-live="assertive" aria-atomic="true" data-testid="kb-live">{live}</div>
      <div className="kb-scroll" ref={rootRef} tabIndex={-1}>
        {lanes.map((lane) => (
          <section key={lane.id} className={`kb-lane${swim ? ' multi' : ''}`} aria-label={swim ? lane.label : 'Kanban panosu'}>
            {swim && (
              <h3 className="kb-lanehead">
                {lane.label} <span className="is-count">{lane.cols.reduce((n, c) => n + c.items.length, 0)}</span>
              </h3>
            )}
            <div className="kb-cols">
              {lane.cols.map((c) => {
                const ckey = `${lane.id}:${c.id}`
                const st = display.group === 'state' && soleProject ? ctx.states.find((s) => s.slug === c.id && s.projectId === soleProject) : undefined
                const limit = st?.wipLimit ?? undefined
                const total = v.colTotals && !swim ? (v.colTotals[c.id] ?? c.items.length) : c.items.length
                const over = wipExceeded(total, limit)
                const collapsed = !!prefs.collapsed[`${scopeKey}:${c.id}`]
                const stIcon = display.group === 'state' ? ctx.states.find((s) => s.slug === c.id) : undefined
                const tgt = drag && drag.target.lane === lane.id && drag.target.col === c.id ? drag.target : null
                const rows: React.ReactNode[] = []
                let seen = 0
                const placeholder = <div key="drop" className="kb-drop" aria-hidden="true" />
                c.items.forEach((i) => {
                  if (tgt && i.id !== drag?.id && seen === tgt.index) rows.push(placeholder)
                  if (i.id !== drag?.id) seen++
                  const lifted = drag?.id === i.id
                  rows.push(
                    <article
                      key={i.id}
                      className={`kb-card${lifted ? ` lifted ${drag.mode}` : ''}${customer ? ' ro' : ''}`}
                      data-kb-card={i.id}
                      data-issue={i.id}
                      tabIndex={0}
                      role="group"
                      aria-roledescription="sürüklenebilir kart"
                      aria-label={`${i.key} ${i.title}`}
                      aria-describedby={hintId}
                      aria-grabbed={lifted ? true : undefined}
                      onKeyDown={(e) => onCardKey(e, i)}
                      onPointerDown={(e) => onCardPointerDown(e, i)}
                      onClick={(e) => {
                        if (suppressClick.current) return
                        if ((e.target as HTMLElement).closest('button,a,input,select,textarea,.is-pick,[role="menu"]')) return
                        v.onOpen(i.id)
                      }}
                    >
                      <div className="kb-card-top">
                        <span className="is-key kb-key">{i.key}</span>
                        <ClaimBadge issueId={i.id} />
                        <span className="u-flex-1" />
                        {ci.has(i.id) && <span className={`loz ${CI_TONE[ci.get(i.id)!]}`} data-testid="kb-ci">CI: {CI_LABEL[ci.get(i.id)!]}</span>}
                        {(i.commentCount ?? i.comments.length) > 0 && (
                          <span className="kb-cm" title="Yorumlar">
                            <MessageSquare size={12} strokeWidth={1.75} aria-hidden="true" />
                            {i.commentCount ?? i.comments.length}
                          </span>
                        )}
                        {!customer && (
                          <Menu
                            label={`${i.key} taşı`}
                            align="right"
                            items={lane.cols.map((g) => ({ id: g.id, label: g.label || 'Tüm işler', checked: g.id === c.id, onSelect: () => void commit(i.id, { lane: lane.id, col: g.id, index: g.items.filter((x) => x.id !== i.id).length }) }))}
                            trigger={(pp) => (
                              <Button size="sm" variant="subtle" icon aria-label={`${i.key} taşı`} className="kb-mv" {...pp}>
                                <GripVertical size={14} strokeWidth={1.75} aria-hidden="true" />
                              </Button>
                            )}
                          />
                        )}
                      </div>
                      <div className="kb-card-title">{i.title}</div>
                      <KbChips issue={i} v={v} />
                    </article>,
                  )
                })
                if (tgt && seen <= tgt.index) rows.push(placeholder)
                return (
                  <section
                    key={ckey}
                    className={`kb-col${collapsed ? ' collapsed' : ''}${over ? ' wip-over' : ''}${tgt ? ' over' : ''}`}
                    data-kb-col={collapsed ? undefined : c.id}
                    data-kb-lane={lane.id}
                    aria-label={`${swim ? `${lane.label}: ` : ''}${c.label || 'Tüm işler'}`}
                  >
                    <header className="kb-colhead">
                      {stIcon ? <StateIcon group={stIcon.group} color={stIcon.color} /> : c.color ? <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': c.color })} aria-hidden="true" /> : null}
                      <strong className="kb-colname">{c.label || 'Tüm işler'}</strong>
                      <span className={`is-count kb-count${over ? ' over' : ''}`} title={limit ? `WIP sınırı ${limit}` : undefined}>
                        {limit ? `${total}/${limit}` : total}
                        {over && <span className="sr-only"> (WIP sınırı aşıldı)</span>}
                      </span>
                      <span className="u-flex-1" />
                      <Button size="sm" variant="subtle" icon aria-label={`${c.label} sütununu ${collapsed ? 'aç' : 'daralt'}`} aria-expanded={!collapsed} onClick={() => prefs.toggleCollapsed(`${scopeKey}:${c.id}`)}>
                        {collapsed ? <ChevronsRight size={14} strokeWidth={1.75} aria-hidden="true" /> : <ChevronsLeft size={14} strokeWidth={1.75} aria-hidden="true" />}
                      </Button>
                      {!customer && !collapsed && (
                        <>
                          {st && (
                            <Menu
                              label={`${c.label} sütun menüsü`}
                              align="right"
                              items={[{ id: 'wip', label: limit ? `WIP sınırı (${limit}) değiştir` : 'WIP sınırı belirle', onSelect: () => setWipEdit(ckey) }, ...(limit ? [{ id: 'wip-off', label: 'WIP sınırını kaldır', onSelect: () => void setWipLimit(st.projectId, st.id, null) }] : [])]}
                              trigger={(pp) => (
                                <Button size="sm" variant="subtle" icon aria-label={`${c.label} sütun menüsü`} {...pp}>
                                  <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
                                </Button>
                              )}
                            />
                          )}
                          <Button size="sm" variant="subtle" icon aria-label={`${c.label} sütununa iş ekle`} onClick={() => setAdding({ key: ckey, where: 'top' })}>
                            <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                          </Button>
                        </>
                      )}
                    </header>
                    {!collapsed && (
                      <>
                        {wipEdit === ckey && st && (
                          <form
                            className="kb-wip"
                            onSubmit={(e) => {
                              e.preventDefault()
                              const n = Number(new FormData(e.currentTarget).get('wip'))
                              void setWipLimit(st.projectId, st.id, Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 1000) : null)
                              setWipEdit(null)
                            }}
                          >
                            <label>
                              <span className="subtle small">WIP sınırı</span>
                              <input name="wip" className="is-num" type="number" min={0} defaultValue={limit ?? ''} aria-label="WIP sınırı" autoFocus />
                            </label>
                            <Button size="sm" type="submit">Kaydet</Button>
                            <Button size="sm" variant="subtle" type="button" onClick={() => setWipEdit(null)}>İptal</Button>
                          </form>
                        )}
                        {over && <p className="kb-wipmsg" role="status">WIP sınırı aşıldı: {total} / {limit}</p>}
                        <div className="kb-cards">
                          {adding?.key === ckey && adding.where === 'top' && <QuickAdd placeholder="Yeni iş başlığı" onAdd={(t) => void quickAdd(lane, c, t, 'top')} onCancel={() => setAdding(null)} />}
                          {rows}
                          {c.items.length === 0 && !tgt && <p className="kb-empty subtle small">İş yok</p>}
                          {adding?.key === ckey && adding.where === 'bottom' && <QuickAdd placeholder="Yeni iş başlığı" onAdd={(t) => void quickAdd(lane, c, t, 'bottom')} onCancel={() => setAdding(null)} />}
                          {v.colTotals && v.onMoreCol && !swim && c.items.length < (v.colTotals[c.id] ?? 0) && (
                            <Button size="sm" variant="subtle" onClick={() => v.onMoreCol?.(c.id)} aria-label={`${c.label} sütununda daha fazla iş göster`}>
                              Daha fazla ({(v.colTotals[c.id] ?? 0) - c.items.length})
                            </Button>
                          )}
                        </div>
                        {!customer && (
                          <button type="button" className="kb-add" onClick={() => setAdding({ key: ckey, where: 'bottom' })} aria-label={`${c.label} sütununa yeni iş`}>
                            <Plus size={14} strokeWidth={1.75} aria-hidden="true" /> Yeni iş
                          </button>
                        )}
                      </>
                    )}
                    {collapsed && <span className="kb-vlabel">{c.label}</span>}
                  </section>
                )
              })}
            </div>
          </section>
        ))}
      </div>
      <div className="kb-ghost" ref={ghostRef} hidden={!hasGhost} aria-hidden="true">
        {dragged && (
          <>
            <span className="is-key">{dragged.key}</span>
            <div className="kb-card-title">{dragged.title}</div>
          </>
        )}
      </div>
    </div>
  )
}

/** Kart özellik çipleri; hangilerinin görüneceği Görünüm menüsündeki "Görünen özellikler"den gelir. */
function KbChips({ issue, v }: { issue: Issue; v: ViewProps }) {
  const { ctx, display, customer } = v
  const p = display.props
  const on = (k: (typeof p)[number]) => p.includes(k)
  const sub = v.subs.get(issue.id)
  return (
    <>
      <div className="kb-card-props">
        {on('state') && display.group !== 'state' && <span data-kb-pick="state"><KbStateChip ctx={ctx} issue={issue} /></span>}
        {on('priority') && display.group !== 'priority' && <span data-kb-pick="priority"><KbPriorityChip issue={issue} /></span>}
        {(on('start') || on('due')) && <KbDateChip issue={issue} />}
        {on('assignee') && !customer && display.group !== 'assignee' && <span data-kb-pick="assignee"><KbAssigneeChip ctx={ctx} issue={issue} /></span>}
        {on('module') && display.group !== 'module' && <KbModuleChip ctx={ctx} issue={issue} />}
        {on('cycle') && display.group !== 'cycle' && <KbCycleChip ctx={ctx} issue={issue} />}
        {on('labels') && display.group !== 'label' && <span data-kb-pick="labels"><KbLabelsChip ctx={ctx} issue={issue} /></span>}
        {on('sub') && <SubChip counts={sub} />}
      </div>
      {on('sub') && sub && sub[1] > 0 && (
        <div className="is-bar kb-bar" role="progressbar" aria-label={`Alt iş ilerlemesi ${sub[0]}/${sub[1]}`} aria-valuenow={Math.round((sub[0] / sub[1]) * 100)} aria-valuemin={0} aria-valuemax={100}>
          <i className="dv-w" ref={dyn({ '--dv-w': `${(sub[0] / sub[1]) * 100}%` })} />
        </div>
      )}
    </>
  )
}
