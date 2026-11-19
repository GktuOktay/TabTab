import { CalendarDays, Circle, CircleCheck, CircleDashed, CircleDotDashed, CircleX, Layers, SignalHigh, SignalLow, SignalMedium, TriangleAlert, Minus, X, type LucideIcon } from 'lucide-react'
import { Avatar, DatePicker, Popover } from '../../../ui'
import { dyn } from '../../../ui/dyn'
import { useActions } from '../../../data'
import type { Issue, Priority } from '@tabtab/domain'
import { PRIORITY_COLOR, PRIORITY_LABEL, moduleIdsOf, personOf, stateOf, todayStr, type Ctx } from '../model'
import { MultiPicker, SinglePicker, cycleOptions, labelOptions, moduleOptions, peopleOptions, priorityOptions, stateOptions } from '../pickers'

const STATE_ICON: Record<string, LucideIcon> = { backlog: CircleDashed, unstarted: Circle, started: CircleDotDashed, completed: CircleCheck, canceled: CircleX }

/** Durum grubuna göre simge (boş daire / yarım daire / onay), durum renginde. */
export function StateIcon({ group, color, size = 14 }: { group?: string | undefined; color?: string | undefined; size?: number }) {
  const I = STATE_ICON[group ?? 'backlog'] ?? Circle
  return (
    <span className="kb-ico dv-c" ref={dyn({ '--dv-c': color ?? 'var(--text-subtlest)' })} aria-hidden="true">
      <I size={size} strokeWidth={1.75} />
    </span>
  )
}

const PRIORITY_ICON: Record<Priority, LucideIcon> = { urgent: TriangleAlert, high: SignalHigh, medium: SignalMedium, low: SignalLow, none: Minus }
export function PriorityIcon({ priority, size = 14 }: { priority: Priority; size?: number }) {
  const I = PRIORITY_ICON[priority]
  return (
    <span className="kb-ico dv-c" ref={dyn({ '--dv-c': PRIORITY_COLOR[priority] })} aria-hidden="true">
      <I size={size} strokeWidth={1.75} />
    </span>
  )
}

export function KbStateChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const st = stateOf(ctx, issue)
  return (
    <SinglePicker label="Durum" className="kb-chip" options={stateOptions(ctx, issue.projectId)} value={issue.status} onChange={(v) => void update(issue.id, { status: v as Issue['status'] })}>
      <StateIcon group={st?.group} color={st?.color} />
      <span className="kb-chip-t">{st?.name ?? issue.status}</span>
    </SinglePicker>
  )
}

export function KbPriorityChip({ issue }: { issue: Issue }) {
  const { updateIssue: update } = useActions()
  return (
    <SinglePicker label="Öncelik" className="kb-chip" options={priorityOptions} value={issue.priority} onChange={(v) => void update(issue.id, { priority: v as Priority })}>
      <PriorityIcon priority={issue.priority} />
      {issue.priority !== 'none' && <span className="kb-chip-t">{PRIORITY_LABEL[issue.priority]}</span>}
    </SinglePicker>
  )
}

export function KbAssigneeChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const p = issue.assignees[0] ? personOf(ctx, issue.assignees[0]) : null
  return (
    <SinglePicker label="Atanan" className="kb-chip" options={[...peopleOptions(ctx), { value: '', label: 'Atamayı kaldır' }]} value={issue.assignees[0] ?? ''} onChange={(v) => void update(issue.id, { assignees: v ? [v] : [] })}>
      {p ? <Avatar size="sm" label={p.short} color={p.color} title={p.name} /> : <Avatar size="sm" label="?" color="var(--text-subtlest)" />}
    </SinglePicker>
  )
}

export function KbModuleChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const ids = moduleIdsOf(issue)
  return (
    <MultiPicker label="Modül" className="kb-chip" options={moduleOptions(ctx, issue.projectId)} value={ids} onChange={(v) => void update(issue.id, { moduleIds: v })}>
      <Layers size={12} strokeWidth={1.75} aria-hidden="true" />
      <span className="kb-chip-t">{ids.length} Modül</span>
    </MultiPicker>
  )
}

export function KbCycleChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const c = ctx.cycles.find((x) => x.id === issue.cycleId)
  return (
    <SinglePicker label="Cycle" className="kb-chip" options={cycleOptions(ctx, issue.projectId)} value={issue.cycleId ?? ''} onChange={(v) => void update(issue.id, { cycleId: v || null })}>
      <span className="kb-chip-t">{c?.name ?? 'Cycle yok'}</span>
    </SinglePicker>
  )
}

/** Etiket çipleri: renkli nokta + ad; en çok 2 görünür, kalanı "+n". Tıklayınca çoklu seçici. */
export function KbLabelsChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const { updateIssue: update } = useActions()
  const ls = ctx.labels.filter((l) => issue.labelIds.includes(l.id))
  return (
    <MultiPicker label="Etiket" className="kb-chip" options={labelOptions(ctx, issue.projectId)} value={issue.labelIds} onChange={(v) => void update(issue.id, { labelIds: v })}>
      {ls.length === 0 ? (
        <span className="kb-chip-t subtle">Etiket</span>
      ) : (
        <>
          {ls.slice(0, 2).map((l) => (
            <span key={l.id} className="kb-lbl">
              <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': l.color })} aria-hidden="true" />
              <span className="kb-chip-t">{l.name}</span>
            </span>
          ))}
          {ls.length > 2 && <span className="kb-more">+{ls.length - 2}</span>}
        </>
      )}
    </MultiPicker>
  )
}

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })

/** Tarih aralığı çipi (başlangıç – bitiş). Bitiş geçmişse kırmızı. Seçici içinde tek tek temizlenir. */
export function KbDateChip({ issue }: { issue: Issue }) {
  const { updateIssue: update } = useActions()
  const late = !!issue.dueDate && issue.dueDate < todayStr() && issue.status !== 'done' && issue.status !== 'canceled'
  const text = issue.startDate && issue.dueDate ? `${fmt(issue.startDate)} – ${fmt(issue.dueDate)}` : issue.dueDate ? fmt(issue.dueDate) : issue.startDate ? `${fmt(issue.startDate)} –` : 'Tarih'
  return (
    <span className="is-pick" onClick={(e) => e.stopPropagation()}>
      <Popover
        label="Tarihler"
        panelClassName="fpop is-pop"
        trigger={(p) => (
          <button type="button" className={`is-chip kb-chip${late ? ' late' : ''}`} {...p}>
            <CalendarDays size={12} strokeWidth={1.75} aria-hidden="true" />
            <span className="kb-chip-t">{text}</span>
            <span className="sr-only">, Tarihler</span>
          </button>
        )}
      >
        <div className="kb-dates">
          <label>
            <span className="subtle small">Başlangıç</span>
            <DatePicker aria-label="Başlangıç" value={issue.startDate ?? ''} onChange={(e) => void update(issue.id, { startDate: e.target.value || null })} />
          </label>
          <label>
            <span className="subtle small">Bitiş</span>
            <DatePicker aria-label="Bitiş" value={issue.dueDate ?? ''} onChange={(e) => void update(issue.id, { dueDate: e.target.value || null })} />
          </label>
          {(issue.startDate || issue.dueDate) && (
            <button type="button" className="is-opt" onClick={() => void update(issue.id, { startDate: null, dueDate: null })}>
              <X size={14} strokeWidth={1.75} aria-hidden="true" /> Tarihleri temizle
            </button>
          )}
        </div>
      </Popover>
    </span>
  )
}
