import type { ReactNode } from 'react'
import { Avatar, RelativeTime } from '../../ui'
import type { Issue } from '@tabtab/domain'
import { PRIORITIES, PRIORITY_COLOR, PRIORITY_LABEL, personOf, peopleOf, stateOf, moduleIdsOf, type Ctx } from './model'
import { dyn } from '../../ui/dyn'

export interface Opt {
  value: string
  label: string
  color?: string
  avatar?: { short: string; color: string }
}

const Dot = ({ color }: { color?: string }) => <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': color ?? 'var(--text-subtlest)' })} aria-hidden="true" />

/** Salt okunur özellik çipi: insan arayüzü kayıt düzenlemez, değeri yalnız gösterir. */
function Chip({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <span className="is-pick">
      <span className={`is-chip static ${className ?? ''}`} role="group" aria-label={label}>{children}</span>
    </span>
  )
}

/* ---------- seçenek üreticiler ---------- */

export const stateOptions = (ctx: Ctx, projectId?: string): Opt[] => {
  const seen = new Set<string>()
  return ctx.states
    .filter((s) => (projectId ? s.projectId === projectId : true))
    .sort((a, b) => a.order - b.order)
    .filter((s) => (seen.has(s.slug) ? false : (seen.add(s.slug), true)))
    .map((s) => ({ value: s.slug, label: s.name, color: s.color }))
}
export const priorityOptions: Opt[] = PRIORITIES.map((p) => ({ value: p.value, label: p.label, color: p.color }))
export const peopleOptions = (ctx: Ctx): Opt[] => peopleOf(ctx).map((p) => ({ value: p.id, label: p.name, avatar: { short: p.short, color: p.color } }))
export const labelOptions = (ctx: Ctx, projectId: string): Opt[] => ctx.labels.filter((l) => l.projectId === projectId).map((l) => ({ value: l.id, label: l.name, color: l.color }))
export const cycleOptions = (ctx: Ctx, projectId: string): Opt[] => [{ value: '', label: 'Cycle yok' }, ...ctx.cycles.filter((c) => c.projectId === projectId).map((c) => ({ value: c.id, label: c.name }))]
export const moduleOptions = (ctx: Ctx, projectId: string): Opt[] => ctx.modules.filter((m) => m.projectId === projectId).map((m) => ({ value: m.id, label: m.name }))

/* ---------- çip biçimleri (salt okunur) ---------- */

export function StateChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const st = stateOf(ctx, issue)
  return (
    <Chip label="Durum">
      <Dot color={st?.color} />
      {st?.name ?? issue.status}
    </Chip>
  )
}

export function PriorityChip({ issue, label = false }: { issue: Issue; label?: boolean }) {
  return (
    <Chip label="Öncelik">
      <Dot color={PRIORITY_COLOR[issue.priority]} />
      {label || issue.priority !== 'none' ? PRIORITY_LABEL[issue.priority] : 'Öncelik'}
    </Chip>
  )
}

export function AssigneeChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const people = issue.assignees.map((id) => personOf(ctx, id))
  return (
    <Chip label="Atanan">
      {people.length === 0 ? <span className="subtle">Atanmamış</span> : people.map((p) => <Avatar key={p.id} size="sm" label={p.short} color={p.color} title={p.name} />)}
    </Chip>
  )
}

export function LabelsChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const ls = ctx.labels.filter((l) => issue.labelIds.includes(l.id))
  return (
    <Chip label="Etiket">
      {ls.length === 0 ? <span className="subtle">Etiket</span> : ls.map((l) => (<span key={l.id} className="is-lbl"><Dot color={l.color} />{l.name}</span>))}
    </Chip>
  )
}

export function CycleChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const c = ctx.cycles.find((x) => x.id === issue.cycleId)
  return <Chip label="Cycle">{c?.name ?? <span className="subtle">Cycle yok</span>}</Chip>
}

/** Çoklu modül: küme sıralı, ilk öğe birincil. */
export function ModuleChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const ms = moduleIdsOf(issue).map((id) => ctx.modules.find((x) => x.id === id)).filter((m): m is NonNullable<typeof m> => !!m)
  return (
    <Chip label="Modül">
      {ms.length === 0 ? <span className="subtle">Modül yok</span> : ms.map((m) => <span key={m.id} className="is-lbl">{m.name}</span>)}
    </Chip>
  )
}

export function DateChip({ issue, field }: { issue: Issue; field: 'startDate' | 'dueDate' }) {
  const label = field === 'dueDate' ? 'Bitiş' : 'Başlangıç'
  const value = issue[field]
  const late = field === 'dueDate' && !!issue.dueDate && issue.dueDate < new Date().toISOString().slice(0, 10) && issue.status !== 'done' && issue.status !== 'canceled'
  return <Chip label={label} className={late ? 'late' : ''}>{value ? <RelativeTime value={value} /> : <span className="subtle">{label}</span>}</Chip>
}
