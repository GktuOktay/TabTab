import { useState, type DragEvent } from 'react'
import { ChevronDown, ChevronRight, GitBranch, MoveRight, Plus } from 'lucide-react'
import { Button, Checkbox, Menu, ProjectBadge } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useActions, type Actions } from '../../data'
import type { Issue } from '@tabtab/domain'
import { dropPatch, groupIssues, type Ctx, type DisplayLike, type Group, type GroupKey, type PropKey } from './model'
import { AssigneeChip, CycleChip, DateChip, LabelsChip, ModuleChip, PlusIcon, PriorityChip, QuickAdd, StateChip } from './pickers'
import { dyn } from '../../ui/dyn'
import { ClaimBadge } from '../work/ClaimBadge'

export interface ViewProps {
  issues: Issue[]
  ctx: Ctx
  display: DisplayLike
  selected: string[]
  onSelect: (ids: string[]) => void
  onOpen: (id: string) => void
  subs: Map<string, [number, number]>
  customer: boolean
  onQuickAdd: (title: string, patch: Record<string, unknown>, projectId: string) => void
  /** Pano sütunu başına sunucu toplamı ve "daha fazla" (yalnız http, durum grubu). */
  colTotals?: Record<string, number> | undefined
  onMoreCol?: ((id: string) => void) | undefined
}

export function useProject(ctx: Ctx, id: string) {
  return ctx.projects.find((p) => p.id === id)
}

/** Bir işi (grup anahtarı + grup id) hedefine taşır; olmazsa hata flag'i. Proje değişimi reddedilir. */
export async function applyDrop(ctx: Ctx, issue: Issue, moves: Array<[GroupKey, string]>, update: Actions['updateIssue']): Promise<boolean> {
  let patch: Record<string, unknown> = {}
  for (const [k, id] of moves) {
    const d = dropPatch(k, id, issue, ctx)
    if (!d.ok) {
      pushFlag({ channel: 'hata', title: `${issue.key} taşınamadı`, description: d.reason })
      return false
    }
    patch = { ...patch, ...d.patch }
  }
  return (await update(issue.id, patch)).ok
}

const show = (props: PropKey[], k: PropKey) => props.includes(k)

export function SubChip({ counts }: { counts?: [number, number] }) {
  if (!counts) return null
  return (
    <span className="is-sub" title="Alt işler">
      <GitBranch size={12} strokeWidth={1.75} aria-hidden="true" />
      {counts[0]}/{counts[1]}
    </span>
  )
}

export function IssueRow({ issue, v }: { issue: Issue; v: ViewProps }) {
  const { ctx, display, customer } = v
  const p = display.props
  const proj = useProject(ctx, issue.projectId)
  const on = v.selected.includes(issue.id)
  return (
    <li className={`is-row${on ? ' sel' : ''}`}>
      <Checkbox label={<span className="sr-only">{issue.key} seç</span>} checked={on} onChange={(e) => v.onSelect(e.target.checked ? [...v.selected, issue.id] : v.selected.filter((x) => x !== issue.id))} />
      {ctx.multi && proj && <ProjectBadge short={proj.short} color={proj.color} size="sm" title={proj.title} />}
      {show(p, 'key') && <span className="is-key">{issue.key}</span>}
      <ClaimBadge issueId={issue.id} />
      <button type="button" className="is-title" onClick={() => v.onOpen(issue.id)} aria-label={`${issue.key} ${issue.title}, önizle`}>
        {issue.title}
      </button>
      <SubChip counts={v.subs.get(issue.id)} />
      <span className="is-props">
        {show(p, 'state') && <StateChip ctx={ctx} issue={issue} />}
        {show(p, 'priority') && <PriorityChip issue={issue} />}
        {show(p, 'assignee') && !customer && <AssigneeChip ctx={ctx} issue={issue} />}
        {show(p, 'labels') && <LabelsChip ctx={ctx} issue={issue} />}
        {show(p, 'cycle') && <CycleChip ctx={ctx} issue={issue} />}
        {show(p, 'module') && <ModuleChip ctx={ctx} issue={issue} />}
        {show(p, 'start') && <DateChip issue={issue} field="startDate" />}
        {show(p, 'due') && <DateChip issue={issue} field="dueDate" />}
        {show(p, 'estimate') && !customer && <span className="is-est">{issue.estimate ? `${issue.estimate} sa` : '—'}</span>}
      </span>
    </li>
  )
}

/** Bir grubun yanındaki "+" ile hızlı iş. */
export function groupProject(ctx: Ctx, key: GroupKey, g: Group): string {
  return key === 'project' ? g.id : (ctx.projects[0]?.id ?? '')
}

export function quickPatch(ctx: Ctx, key: GroupKey, g: Group, projectId: string): Record<string, unknown> {
  const fake = { projectId, status: 'backlog' } as Issue
  const d = key === 'none' ? null : dropPatch(key, g.id, fake, ctx)
  return d && d.ok ? d.patch : {}
}

function ListGroup({ g, depth, v, gkey }: { g: Group; depth: number; v: ViewProps; gkey: GroupKey }) {
  const [open, setOpen] = useState(true)
  const [adding, setAdding] = useState(false)
  const sub = v.display.subGroup !== 'none' && depth === 0 ? groupIssues(g.items, v.display.subGroup, v.ctx) : null
  const projectId = groupProject(v.ctx, gkey, g)
  return (
    <section className="is-group" aria-label={g.label}>
      <header className={`is-ghead d${depth}`}>
        <button type="button" className="is-gtoggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" /> : <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />}
          {g.color && <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': g.color })} aria-hidden="true" />}
          <strong>{g.label}</strong>
          <span className="is-count">{g.items.length}</span>
        </button>
        {gkey !== 'none' || depth === 0 ? (
          <Button size="sm" variant="subtle" icon aria-label={`${g.label} grubuna iş ekle`} onClick={() => { setOpen(true); setAdding(true) }}>
            <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          </Button>
        ) : null}
      </header>
      {open && (
        <>
          {adding && <QuickAdd onAdd={(t) => v.onQuickAdd(t, quickPatch(v.ctx, gkey, g, projectId), projectId)} onCancel={() => setAdding(false)} />}
          {sub ? (
            sub.map((s) => <ListGroup key={s.id} g={s} depth={1} v={{ ...v, issues: s.items }} gkey={v.display.subGroup} />)
          ) : (
            <ul className="is-rows">
              {g.items.map((i) => (
                <IssueRow key={i.id} issue={i} v={v} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

export function ListView(v: ViewProps) {
  const groups = groupIssues(v.issues, v.display.group, v.ctx)
  return (
    <div className="is-list">
      {groups.map((g) => (
        <ListGroup key={g.id} g={g} depth={0} v={v} gkey={v.display.group} />
      ))}
    </div>
  )
}

/* ---------- pano ---------- */

function BoardCard({ issue, v, moves, groups, gkey, onDragId }: { issue: Issue; v: ViewProps; moves: Array<[GroupKey, string]>; groups: Group[]; gkey: GroupKey; onDragId: (id: string | null) => void }) {
  const { ctx, display, customer } = v
  const p = display.props
  const proj = useProject(ctx, issue.projectId)
  const { updateIssue } = useActions()
  const [drag, setDrag] = useState(false)
  const on = v.selected.includes(issue.id)
  const idx = groups.findIndex((g) => g.id === moves[0][1])
  const moveBy = (n: number) => {
    const t = groups[idx + n]
    if (t) void applyDrop(ctx, issue, [[gkey, t.id], ...moves.slice(1)], updateIssue)
  }
  return (
    <div
      className={`is-card${drag ? ' drag' : ''}${on ? ' sel' : ''}`}
      draggable
      data-issue={issue.id}
      onDragStart={(e: DragEvent) => {
        e.dataTransfer.setData('text/plain', issue.id)
        e.dataTransfer.effectAllowed = 'move'
        onDragId(issue.id)
        setDrag(true)
      }}
      onDragEnd={() => {
        setDrag(false)
        onDragId(null)
      }}
    >
      <div className="is-card-top">
        <Checkbox label={<span className="sr-only">{issue.key} seç</span>} checked={on} onChange={(e) => v.onSelect(e.target.checked ? [...v.selected, issue.id] : v.selected.filter((x) => x !== issue.id))} />
        {ctx.multi && proj && <ProjectBadge short={proj.short} color={proj.color} size="sm" title={proj.title} />}
        {show(p, 'key') && <span className="is-key">{issue.key}</span>}
        <ClaimBadge issueId={issue.id} />
        <span className="u-flex-1" />
        <Menu
          label={`${issue.key} taşı`}
          align="right"
          items={groups.map((g) => ({ id: g.id, label: g.label, checked: g.id === moves[0][1], onSelect: () => void applyDrop(ctx, issue, [[gkey, g.id], ...moves.slice(1)], updateIssue) }))}
          trigger={(pp) => (
            <Button size="sm" variant="subtle" icon aria-label={`${issue.key} taşı`} {...pp}>
              <MoveRight size={14} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          )}
        />
      </div>
      <button
        type="button"
        className="is-card-title"
        onClick={() => v.onOpen(issue.id)}
        aria-label={`${issue.key} ${issue.title}, önizle`}
        onKeyDown={(e) => {
          if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); moveBy(1) }
          if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); moveBy(-1) }
        }}
      >
        {issue.title}
      </button>
      <div className="is-card-props">
        {show(p, 'state') && gkey !== 'state' && <StateChip ctx={ctx} issue={issue} />}
        {show(p, 'priority') && gkey !== 'priority' && <PriorityChip issue={issue} />}
        {show(p, 'assignee') && !customer && gkey !== 'assignee' && <AssigneeChip ctx={ctx} issue={issue} />}
        {show(p, 'labels') && gkey !== 'label' && <LabelsChip ctx={ctx} issue={issue} />}
        {show(p, 'cycle') && <CycleChip ctx={ctx} issue={issue} />}
        {show(p, 'module') && <ModuleChip ctx={ctx} issue={issue} />}
        {show(p, 'start') && <DateChip issue={issue} field="startDate" />}
        {show(p, 'due') && <DateChip issue={issue} field="dueDate" />}
        <SubChip counts={v.subs.get(issue.id)} />
      </div>
    </div>
  )
}

function BoardColumns({ items, v, lane }: { items: Issue[]; v: ViewProps; lane: Group | null }) {
  const { ctx, display } = v
  const [over, setOver] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const { updateIssue } = useActions()
  const cols = groupIssues(items, display.group, ctx, true)
  const laneMove: Array<[GroupKey, string]> = lane ? [[display.subGroup, lane.id]] : []
  const drop = (e: DragEvent, col: Group) => {
    e.preventDefault()
    setOver(null)
    const id = e.dataTransfer.getData('text/plain') || dragId
    const issue = v.issues.find((x) => x.id === id)
    setDragId(null)
    if (issue) void applyDrop(ctx, issue, [[display.group, col.id], ...laneMove], updateIssue)
  }
  return (
    <div className="is-board">
      {cols.map((c) => {
        const projectId = groupProject(ctx, display.group, c)
        return (
          <section
            key={c.id}
            className={`is-col${over === c.id ? ' over' : ''}`}
            role="region"
            aria-label={lane ? `${lane.label}: ${c.label}` : c.label}
            onDragOver={(e) => { e.preventDefault(); setOver(c.id) }}
            onDragLeave={() => setOver((o) => (o === c.id ? null : o))}
            onDrop={(e) => drop(e, c)}
          >
            <header className="is-colhead">
              {c.color && <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': c.color })} aria-hidden="true" />}
              <strong>{c.label}</strong>
              <span className="is-count">{v.colTotals && !lane ? (v.colTotals[c.id] ?? c.items.length) : c.items.length}</span>
              <span className="u-flex-1" />
              <Button size="sm" variant="subtle" icon aria-label={`${c.label} sütununa iş ekle`} onClick={() => setAdding(c.id)}>
                <PlusIcon />
              </Button>
            </header>
            <div className="is-cards">
              {adding === c.id && <QuickAdd onAdd={(t) => v.onQuickAdd(t, { ...quickPatch(ctx, display.group, c, projectId), ...(lane ? quickPatch(ctx, display.subGroup, lane, projectId) : {}) }, projectId)} onCancel={() => setAdding(null)} />}
              {c.items.map((i) => (
                <BoardCard key={i.id} issue={i} v={v} gkey={display.group} groups={cols} moves={[[display.group, c.id], ...laneMove]} onDragId={setDragId} />
              ))}
              {v.colTotals && v.onMoreCol && !lane && c.items.length < (v.colTotals[c.id] ?? 0) && (
                <Button size="sm" variant="subtle" onClick={() => v.onMoreCol?.(c.id)} aria-label={`${c.label} sütununda daha fazla iş göster`}>
                  Daha fazla ({(v.colTotals[c.id] ?? 0) - c.items.length})
                </Button>
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function BoardView(v: ViewProps) {
  if (v.display.subGroup === 'none' || v.display.subGroup === v.display.group) return <div className="is-boardwrap"><BoardColumns items={v.issues} v={v} lane={null} /></div>
  const lanes = groupIssues(v.issues, v.display.subGroup, v.ctx)
  return (
    <div className="is-boardwrap">
      {lanes.map((l) => (
        <section key={l.id} className="is-lane" aria-label={l.label}>
          <h3 className="is-lanehead">{l.label} <span className="is-count">{l.items.length}</span></h3>
          <BoardColumns items={l.items} v={v} lane={l} />
        </section>
      ))}
    </div>
  )
}
