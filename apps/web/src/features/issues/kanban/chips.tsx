import { CalendarDays, Circle, CircleCheck, CircleDashed, CircleDotDashed, CircleX, Layers, SignalHigh, SignalLow, SignalMedium, TriangleAlert, Minus, type LucideIcon } from 'lucide-react'
import { Avatar } from '../../../ui'
import { dyn } from '../../../ui/dyn'
import type { Issue, Priority } from '@tabtab/domain'
import type { ReactNode } from 'react'
import { PRIORITY_COLOR, PRIORITY_LABEL, moduleIdsOf, personOf, stateOf, todayStr, type Ctx } from '../model'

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

/** Kanban kartı çipi: salt okunur. */
function Chip({ label, children, late }: { label: string; children: ReactNode; late?: boolean }) {
  return (
    <span className="is-pick">
      <span className={`is-chip kb-chip static${late ? ' late' : ''}`} role="group" aria-label={label}>{children}</span>
    </span>
  )
}

export function KbStateChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const st = stateOf(ctx, issue)
  return (
    <Chip label="Durum">
      <StateIcon group={st?.group} color={st?.color} />
      <span className="kb-chip-t">{st?.name ?? issue.status}</span>
    </Chip>
  )
}

export function KbPriorityChip({ issue }: { issue: Issue }) {
  return (
    <Chip label="Öncelik">
      <PriorityIcon priority={issue.priority} />
      {issue.priority !== 'none' && <span className="kb-chip-t">{PRIORITY_LABEL[issue.priority]}</span>}
    </Chip>
  )
}

export function KbAssigneeChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const p = issue.assignees[0] ? personOf(ctx, issue.assignees[0]) : null
  return (
    <Chip label="Atanan">
      {p ? <Avatar size="sm" label={p.short} color={p.color} title={p.name} /> : <Avatar size="sm" label="?" color="var(--text-subtlest)" />}
    </Chip>
  )
}

export function KbModuleChip({ issue }: { ctx?: Ctx; issue: Issue }) {
  const ids = moduleIdsOf(issue)
  return (
    <Chip label="Modül">
      <Layers size={12} strokeWidth={1.75} aria-hidden="true" />
      <span className="kb-chip-t">{ids.length} Modül</span>
    </Chip>
  )
}

export function KbCycleChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const c = ctx.cycles.find((x) => x.id === issue.cycleId)
  return (
    <Chip label="Cycle">
      <span className="kb-chip-t">{c?.name ?? 'Cycle yok'}</span>
    </Chip>
  )
}

/** Etiket çipleri: renkli nokta + ad; en çok 2 görünür, kalanı "+n". */
export function KbLabelsChip({ ctx, issue }: { ctx: Ctx; issue: Issue }) {
  const ls = ctx.labels.filter((l) => issue.labelIds.includes(l.id))
  return (
    <Chip label="Etiket">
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
    </Chip>
  )
}

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })

/** Tarih aralığı çipi (başlangıç – bitiş). Bitiş geçmişse kırmızı. */
export function KbDateChip({ issue }: { issue: Issue }) {
  const late = !!issue.dueDate && issue.dueDate < todayStr() && issue.status !== 'done' && issue.status !== 'canceled'
  const text = issue.startDate && issue.dueDate ? `${fmt(issue.startDate)} – ${fmt(issue.dueDate)}` : issue.dueDate ? fmt(issue.dueDate) : issue.startDate ? `${fmt(issue.startDate)} –` : 'Tarih'
  return (
    <Chip label="Tarihler" late={late}>
      <CalendarDays size={12} strokeWidth={1.75} aria-hidden="true" />
      <span className="kb-chip-t">{text}</span>
    </Chip>
  )
}
