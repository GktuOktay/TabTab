import { useState } from 'react'
import { ChevronDown, ChevronRight, GitBranch } from 'lucide-react'
import { ProjectBadge } from '../../ui'
import type { Issue } from '@tabtab/domain'
import { groupIssues, type Ctx, type DisplayLike, type Group, type PropKey } from './model'
import { AssigneeChip, CycleChip, DateChip, LabelsChip, ModuleChip, PriorityChip, StateChip } from './pickers'
import { dyn } from '../../ui/dyn'
import { ClaimBadge } from '../work/ClaimBadge'

export interface ViewProps {
  issues: Issue[]
  ctx: Ctx
  display: DisplayLike
  onOpen: (id: string) => void
  subs: Map<string, [number, number]>
  customer: boolean
  /** Kanban sütunu başına sunucu toplamı ve "daha fazla" (yalnız http, durum grubu). */
  colTotals?: Record<string, number> | undefined
  onMoreCol?: ((id: string) => void) | undefined
}

export function useProject(ctx: Ctx, id: string) {
  return ctx.projects.find((p) => p.id === id)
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
  return (
    <li className="is-row">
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

function ListGroup({ g, depth, v }: { g: Group; depth: number; v: ViewProps }) {
  const [open, setOpen] = useState(true)
  const sub = v.display.subGroup !== 'none' && depth === 0 ? groupIssues(g.items, v.display.subGroup, v.ctx) : null
  return (
    <section className="is-group" aria-label={g.label}>
      <header className={`is-ghead d${depth}`}>
        <button type="button" className="is-gtoggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" /> : <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />}
          {g.color && <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': g.color })} aria-hidden="true" />}
          <strong>{g.label}</strong>
          <span className="is-count">{g.items.length}</span>
        </button>
      </header>
      {open && (
        <>
          {sub ? (
            sub.map((s) => <ListGroup key={s.id} g={s} depth={1} v={{ ...v, issues: s.items }} />)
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
        <ListGroup key={g.id} g={g} depth={0} v={v} />
      ))}
    </div>
  )
}
