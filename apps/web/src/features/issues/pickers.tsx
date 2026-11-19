import { useState, type ReactNode } from 'react'
import { Check, Plus } from 'lucide-react'
import { Avatar, DatePicker, Popover, RelativeTime } from '../../ui'
import { useActions } from '../../data'
import type { Issue, Priority } from '@tabtab/domain'
import { PRIORITIES, PRIORITY_COLOR, PRIORITY_LABEL, personOf, peopleOf, stateOf, moduleIdsOf, type Ctx } from './model'
import { dyn } from '../../ui/dyn'

export interface Opt {
  value: string
  label: string
  color?: string
  avatar?: { short: string; color: string }
}

/** Tetikleyicinin erişilebilir adı görünen metinle başlar; alan adı (ör. "Durum") sona eklenir. */
const SrLabel = ({ label }: { label: string }) => <span className="sr-only">, {label}</span>

const Dot = ({ color }: { color?: string }) => <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': color ?? 'var(--text-subtlest)' })} aria-hidden="true" />

function OptLabel({ o }: { o: Opt }) {
  return (
    <>
      {o.avatar ? <Avatar size="sm" label={o.avatar.short} color={o.avatar.color} /> : <Dot color={o.color} />}
      <span className="is-opt-l">{o.label}</span>
    </>
  )
}

interface BaseProps {
  /** Erişilebilir ad ("Durum"). */
  label: string
  options: Opt[]
  /** Tetikleyici içeriği. */
  children: ReactNode
  disabled?: boolean
  className?: string
}

/** Tekli seçim: seçince kapanır. Satır içi özellik düzenleme. */
export function SinglePicker({ label, options, value, onChange, children, disabled, className }: BaseProps & { value: string | null; onChange: (v: string) => void }) {
  return (
    <span className="is-pick" onClick={(e) => e.stopPropagation()}>
      <Popover
        label={label}
        panelClassName="fpop is-pop"
        trigger={(p) => (
          <button type="button" className={`is-chip ${className ?? ''}`} {...p} disabled={disabled}>
            {children}
            <SrLabel label={label} />
          </button>
        )}
      >
        {({ close }) => (
          <div role="listbox" aria-label={label} className="is-opts">
            {options.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={o.value === value} className="is-opt" onClick={() => { onChange(o.value); close() }}>
                <OptLabel o={o} />
                {o.value === value && <Check size={14} strokeWidth={1.75} aria-hidden="true" />}
              </button>
            ))}
          </div>
        )}
      </Popover>
    </span>
  )
}

/** Çoklu seçim: açık kalır. */
export function MultiPicker({ label, options, value, onChange, children, disabled, className }: BaseProps & { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <span className="is-pick" onClick={(e) => e.stopPropagation()}>
      <Popover
        label={label}
        panelClassName="fpop is-pop"
        trigger={(p) => (
          <button type="button" className={`is-chip ${className ?? ''}`} {...p} disabled={disabled}>
            {children}
            <SrLabel label={label} />
          </button>
        )}
      >
        <div role="group" aria-label={label} className="is-opts">
          {options.map((o) => {
            const on = value.includes(o.value)
            return (
              <label key={o.value} className="is-opt">
                <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])} />
                <OptLabel o={o} />
              </label>
            )
          })}
          {options.length === 0 && <span className="subtle is-empty">Seçenek yok.</span>}
        </div>
      </Popover>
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

/* ---------- çip biçimleri ---------- */

export function StateChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const st = stateOf(ctx, issue)
  return (
    <SinglePicker label="Durum" options={stateOptions(ctx, issue.projectId)} value={issue.status} onChange={(v) => update(issue.id, { status: v as Issue['status'] })}>
      <Dot color={st?.color} />
      {st?.name ?? issue.status}
    </SinglePicker>
  )
}

export function PriorityChip({ issue, label = false }: { issue: Issue; label?: boolean }) {
  const { updateIssue: update } = useActions()
  return (
    <SinglePicker label="Öncelik" options={priorityOptions} value={issue.priority} onChange={(v) => update(issue.id, { priority: v as Priority })}>
      <Dot color={PRIORITY_COLOR[issue.priority]} />
      {label || issue.priority !== 'none' ? PRIORITY_LABEL[issue.priority] : 'Öncelik'}
    </SinglePicker>
  )
}

export function AssigneeChip({ ctx, issue, customer = false }: { ctx: Ctx; issue: Issue; customer?: boolean }) {
  const { updateIssue: update } = useActions()
  const people = issue.assignees.map((id) => personOf(ctx, id))
  return (
    // §20.9: tek atanan (sunucu `assignee` tek değer); çoklu seçim yok.
    <SinglePicker label="Atanan" options={[...peopleOptions(ctx), { value: '', label: 'Atamayı kaldır' }]} value={issue.assignees[0] ?? ''} onChange={(v) => update(issue.id, { assignees: v ? [v] : [] })} disabled={customer}>
      {people.length === 0 ? <span className="subtle">Atanmamış</span> : people.map((p) => <Avatar key={p.id} size="sm" label={p.short} color={p.color} title={p.name} />)}
    </SinglePicker>
  )
}

export function LabelsChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const ls = ctx.labels.filter((l) => issue.labelIds.includes(l.id))
  return (
    <MultiPicker label="Etiket" options={labelOptions(ctx, issue.projectId)} value={issue.labelIds} onChange={(v) => update(issue.id, { labelIds: v })}>
      {ls.length === 0 ? <span className="subtle">Etiket</span> : ls.map((l) => (<span key={l.id} className="is-lbl"><Dot color={l.color} />{l.name}</span>))}
    </MultiPicker>
  )
}

export function CycleChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const c = ctx.cycles.find((x) => x.id === issue.cycleId)
  return (
    <SinglePicker label="Cycle" options={cycleOptions(ctx, issue.projectId)} value={issue.cycleId ?? ''} onChange={(v) => update(issue.id, { cycleId: v || null })}>
      {c?.name ?? <span className="subtle">Cycle yok</span>}
    </SinglePicker>
  )
}

/** Çoklu modül (Plane gibi): küme sıralı, ilk öğe birincil; seçim `moduleIds` tam kümesini gönderir, diğer modüller silinmez. */
export function ModuleChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const ids = moduleIdsOf(issue)
  const ms = ids.map((id) => ctx.modules.find((x) => x.id === id)).filter((m): m is NonNullable<typeof m> => !!m)
  return (
    <MultiPicker label="Modül" options={moduleOptions(ctx, issue.projectId)} value={ids} onChange={(v) => update(issue.id, { moduleIds: v })}>
      {ms.length === 0 ? <span className="subtle">Modül yok</span> : ms.map((m) => <span key={m.id} className="is-lbl">{m.name}</span>)}
    </MultiPicker>
  )
}

/** Tarih çipi: tıklayınca yerel tarih seçici. */
export function DateValue({ label, value, onChange, overdue }: { label: string; value: string | null; onChange: (v: string | null) => void; overdue?: boolean }) {
  return (
    <span className="is-pick" onClick={(e) => e.stopPropagation()}>
      <Popover
        label={label}
        panelClassName="fpop is-pop"
        trigger={(p) => (
          <button type="button" className={`is-chip ${overdue ? 'late' : ''}`} {...p}>
            {value ? <RelativeTime value={value} /> : <span className="subtle">{label}</span>}
            <SrLabel label={label} />
          </button>
        )}
      >
        <DatePicker aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />
        {value && (
          <button type="button" className="is-opt" onClick={() => onChange(null)}>
            Tarihi temizle
          </button>
        )}
      </Popover>
    </span>
  )
}

export function DateChip({ issue, field }: { issue: Issue; field: 'startDate' | 'dueDate' }) {
  const { updateIssue: update } = useActions()
  const late = field === 'dueDate' && !!issue.dueDate && issue.dueDate < new Date().toISOString().slice(0, 10) && issue.status !== 'done' && issue.status !== 'canceled'
  return <DateValue label={field === 'dueDate' ? 'Bitiş' : 'Başlangıç'} value={issue[field]} onChange={(v) => update(issue.id, { [field]: v })} overdue={late} />
}

/** Satır sonu hızlı iş ekleme alanı. */
export function QuickAdd({ placeholder = 'İş başlığı', onAdd, onCancel }: { placeholder?: string; onAdd: (title: string) => void; onCancel: () => void }) {
  const [v, setV] = useState('')
  return (
    <form
      className="is-quick"
      onSubmit={(e) => {
        e.preventDefault()
        if (v.trim()) {
          onAdd(v.trim())
          setV('')
        }
      }}
    >
      <input
        className="input"
        aria-label={placeholder}
        placeholder={`${placeholder} (Enter)`}
        value={v}
        autoFocus
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
        }}
      />
    </form>
  )
}

export const PlusIcon = () => <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
