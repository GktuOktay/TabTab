import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, DataTable, EmptyState, ProjectBadge, RelativeTime, type Column, type SortState } from '../../ui'
import { useActions } from '../../data'
import type { Issue } from '@tabtab/domain'
import { PRIORITY_COLOR, PRIORITY_LABEL, PRIORITY_RANKS, addDays, diffDays, moduleIdsOf, pad, parseYmd, personOf, stateOf, todayStr, ymd, type Ctx } from './model'
import { AssigneeChip, CycleChip, DateChip, LabelsChip, ModuleChip, PriorityChip, StateChip } from './pickers'
import { useProject, type ViewProps } from './cards'
import { dyn, pc } from '../../ui/dyn'
import { ClaimBadge } from '../work/ClaimBadge'

/* ---------- tablo ---------- */

export function TableView(v: ViewProps & { sort: SortState; onSort: (s: SortState | null) => void }) {
  const { ctx, display, customer } = v
  const p = display.props
  const cols: Column<Issue>[] = [
    { key: 'key', header: 'Anahtar', width: 96, sortValue: (i) => i.sequence, render: (i) => <><span className="is-key">{i.key}</span><ClaimBadge issueId={i.id} /></> },
    { key: 'name', header: 'Başlık', sortValue: (i) => i.title, render: (i) => (
      <button type="button" className="is-title" onClick={() => v.onOpen(i.id)} aria-label={`${i.key} ${i.title}, önizle`}>{i.title}</button>
    ) },
  ]
  if (ctx.multi) cols.splice(1, 0, { key: 'project', header: 'Proje', width: 80, sortValue: (i) => i.projectId, render: (i) => { const pr = ctx.projects.find((x) => x.id === i.projectId); return pr ? <ProjectBadge short={pr.short} color={pr.color} size="sm" title={pr.title} /> : null } })
  if (p.includes('state')) cols.push({ key: 'state', header: 'Durum', sortValue: (i) => stateOf(ctx, i)?.order ?? 0, render: (i) => <StateChip ctx={ctx} issue={i} /> })
  if (p.includes('priority')) cols.push({ key: 'priority', header: 'Öncelik', sortValue: (i) => PRIORITY_RANKS[i.priority], render: (i) => <PriorityChip issue={i} /> })
  if (p.includes('assignee') && !customer) cols.push({ key: 'assignee', header: 'Atanan', sortValue: (i) => i.assignees[0] ?? '', render: (i) => <AssigneeChip ctx={ctx} issue={i} /> })
  if (p.includes('labels')) cols.push({ key: 'labels', header: 'Etiket', hideOnSmall: true, render: (i) => <LabelsChip ctx={ctx} issue={i} /> })
  if (p.includes('cycle')) cols.push({ key: 'cycle', header: 'Cycle', hideOnSmall: true, sortValue: (i) => i.cycleId ?? '', render: (i) => <CycleChip ctx={ctx} issue={i} /> })
  if (p.includes('module')) cols.push({ key: 'module', header: 'Modül', hideOnSmall: true, sortValue: (i) => moduleIdsOf(i)[0] ?? '', render: (i) => <ModuleChip ctx={ctx} issue={i} /> })
  if (p.includes('estimate') && !customer) cols.push({ key: 'estimate', header: 'Tahmin', align: 'right', sortValue: (i) => i.estimate, render: (i) => (i.estimate ? `${i.estimate} sa` : '—') })
  if (p.includes('start')) cols.push({ key: 'start', header: 'Başlangıç', hideOnSmall: true, sortValue: (i) => i.startDate ?? '9999', render: (i) => <DateChip issue={i} field="startDate" /> })
  if (p.includes('due')) cols.push({ key: 'due', header: 'Bitiş', sortValue: (i) => i.dueDate ?? '9999', render: (i) => <DateChip issue={i} field="dueDate" /> })
  cols.push({ key: 'updated', header: 'Güncellenme', hideOnSmall: true, sortValue: (i) => i.updatedAt, render: (i) => <RelativeTime value={i.updatedAt} /> })
  return (
    <DataTable
      caption="İşler tablosu"
      columns={cols}
      rows={v.issues}
      getRowId={(i) => i.id}
      selectable
      selected={v.selected}
      onSelectedChange={v.onSelect}
      sort={v.sort}
      onSortChange={v.onSort}
      pageSizeKey="isler-tablo"
      empty={<EmptyState title="İş yok" description="Süzgeci değiştirin ya da yeni iş oluşturun." />}
    />
  )
}

/* ---------- takvim ---------- */

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const DOW = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']

export function CalendarView(v: ViewProps) {
  const { updateIssue: update } = useActions()
  const [cur, setCur] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [over, setOver] = useState<string | null>(null)
  const days = useMemo(() => {
    const first = new Date(cur.getFullYear(), cur.getMonth(), 1)
    const lead = (first.getDay() + 6) % 7
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - lead)
    const total = Math.ceil((lead + new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate()) / 7) * 7
    return Array.from({ length: total }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
  }, [cur])
  const byDay = useMemo(() => {
    const m = new Map<string, Issue[]>()
    for (const i of v.issues) if (i.dueDate) m.set(i.dueDate, [...(m.get(i.dueDate) ?? []), i])
    return m
  }, [v.issues])
  const undated = v.issues.filter((i) => !i.dueDate)
  const today = todayStr()
  const step = (n: number) => setCur(new Date(cur.getFullYear(), cur.getMonth() + n, 1))
  const chip = (i: Issue) => {
    const proj = v.ctx.projects.find((x) => x.id === i.projectId)
    return (
      <button
        key={i.id}
        type="button"
        className="is-cal-chip dv-bcl"
        draggable
        ref={dyn({ '--dv-bcl': stateOf(v.ctx, i)?.color })}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', i.id)}
        onClick={() => v.onOpen(i.id)}
        aria-label={`${i.key} ${i.title}, önizle`}
      >
        {v.ctx.multi && proj && <span className="is-pj dv-bg" ref={dyn({ '--dv-bg': proj.color })} aria-hidden="true" />}
        {i.key} {i.title}
      </button>
    )
  }
  return (
    <div className="is-cal">
      <div className="is-cal-bar">
        <Button size="sm" icon aria-label="Önceki ay" onClick={() => step(-1)}><ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" /></Button>
        <strong aria-live="polite">{MONTHS[cur.getMonth()]} {cur.getFullYear()}</strong>
        <Button size="sm" icon aria-label="Sonraki ay" onClick={() => step(1)}><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" /></Button>
        <Button size="sm" onClick={() => setCur(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Bugün</Button>
        <span className="subtle">Bitiş tarihine göre; kartı başka güne sürükleyin.</span>
      </div>
      <div className="is-cal-scroll">
        <div className="is-cal-grid" role="grid" aria-label="Takvim">
          {DOW.map((d) => <div key={d} className="is-cal-dow" role="columnheader">{d}</div>)}
          {days.map((d) => {
            const key = ymd(d)
            const list = byDay.get(key) ?? []
            return (
              <div
                key={key}
                role="gridcell"
                aria-label={`${d.getDate()} ${MONTHS[d.getMonth()]}, ${list.length} iş`}
                className={`is-cal-day${d.getMonth() !== cur.getMonth() ? ' out' : ''}${key === today ? ' today' : ''}${over === key ? ' over' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setOver(key) }}
                onDragLeave={() => setOver((o) => (o === key ? null : o))}
                onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) update(id, { dueDate: key }) }}
              >
                <span className="is-cal-n">{d.getDate()}</span>
                {list.slice(0, 4).map(chip)}
                {list.length > 4 && <span className="subtle is-more">+{list.length - 4} iş daha</span>}
              </div>
            )
          })}
        </div>
      </div>
      {undated.length > 0 && (
        <details className="is-undated">
          <summary>Bitiş tarihi olmayan {undated.length} iş</summary>
          <div className="is-undated-list">{undated.map(chip)}</div>
        </details>
      )}
    </div>
  )
}

/* ---------- zaman çizelgesi ---------- */

export function TimelineView(v: ViewProps) {
  const rows = useMemo(
    () => v.issues.filter((i) => i.startDate || i.dueDate).map((i) => ({ i, s: i.startDate ?? (i.dueDate as string), e: i.dueDate ?? (i.startDate as string) })).map((r) => (r.e < r.s ? { ...r, e: r.s } : r)).sort((a, b) => a.s.localeCompare(b.s)),
    [v.issues],
  )
  const unscheduled = v.issues.length - rows.length
  if (rows.length === 0) return <EmptyState title="Tarihli iş yok" description="Zaman çizelgesi başlangıç ve bitiş tarihli işleri gösterir." />
  const today = todayStr()
  const min = addDays([today, ...rows.map((r) => r.s)].sort()[0], -2)
  const max = addDays([today, ...rows.map((r) => r.e)].sort().slice(-1)[0], 3)
  const span = Math.max(1, diffDays(min, max))
  const pct = (d: string) => (diffDays(min, d) / span) * 100
  const ticks: string[] = []
  for (let d = min; d <= max; d = addDays(d, 7)) ticks.push(d)
  return (
    <div className="is-tl" aria-label="Zaman çizelgesi">
      <div className="is-tl-in">
        <div className="is-tl-row head">
          <div className="is-tl-label">İş</div>
          <div className="is-tl-track">
            {ticks.map((t) => <span key={t} className="is-tl-tick dv-l" ref={dyn({ '--dv-l': pc(pct(t)) })}>{pad(parseYmd(t).getDate())} {MONTHS[parseYmd(t).getMonth()].slice(0, 3)}</span>)}
          </div>
        </div>
        {rows.map(({ i, s, e }) => (
          <div key={i.id} className="is-tl-row">
            <div className="is-tl-label"><span className="is-key">{i.key}</span> {i.title}</div>
            <div className="is-tl-track">
              {ticks.map((t) => <span key={t} className="is-tl-grid dv-l" ref={dyn({ '--dv-l': pc(pct(t)) })} aria-hidden="true" />)}
              <button
                type="button"
                className="is-tl-bar dv-l dv-w dv-bg"
                ref={dyn({ '--dv-l': pc(pct(s)), '--dv-w': pc(Math.max(1.5, pct(addDays(e, 1)) - pct(s))), '--dv-bg': stateOf(v.ctx, i)?.color ?? 'var(--brand)' })}
                onClick={() => v.onOpen(i.id)}
                aria-label={`${i.key} ${i.title}: ${s} - ${e}, önizle`}
                title={`${PRIORITY_LABEL[i.priority]} · ${personNames(v.ctx, i)}`}
              />
            </div>
          </div>
        ))}
        <span className="is-tl-today dv-l" ref={dyn({ '--dv-l': `calc(var(--tl-label) + (100% - var(--tl-label)) * ${pct(today) / 100})` })} aria-hidden="true"><i>Bugün</i></span>
      </div>
      {unscheduled > 0 && <p className="subtle is-tl-note">Tarihi olmayan {unscheduled} iş gösterilmiyor.</p>}
    </div>
  )
}

function personNames(ctx: Ctx, i: Issue) {
  return i.assignees.map((a) => personOf(ctx, a).name).join(', ') || 'atanmamış'
}

export { useProject, PRIORITY_COLOR }
