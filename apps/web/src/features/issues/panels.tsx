import type { ReactNode } from 'react'
import { CalendarDays, ChartGantt, Kanban, Link2, List, SlidersHorizontal, Table2, type LucideIcon } from 'lucide-react'
import { Button, Popover, Segmented, Select, Toggle, ProjectBadge } from '../../ui'
import { Link } from 'react-router-dom'
import { pushFlag } from '../../ui/flags'
import { useIssue } from '../../data'
import type { Issue } from '@tabtab/domain'
import { GROUP_OPTIONS, LAYOUTS, PROP_OPTIONS, type Ctx, type DisplayLike, type PropKey } from './model'
import { AssigneeChip, CycleChip, DateChip, LabelsChip, ModuleChip, PriorityChip, StateChip } from './pickers'

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="is-prop">
    <span className="is-prop-l">{label}</span>
    <span className="is-prop-v">{children}</span>
  </div>
)

/** Özellik paneli (salt okunur): peek çekmecesi ve detay sağ paneli ortak kullanır. */
export function PropertyPanel({ issue, ctx, customer, full = false }: { issue: Issue; ctx: Ctx; customer: boolean; full?: boolean }) {
  const parent = useIssue(issue.parentId ?? undefined).data
  return (
    <div className="is-props-panel">
      <Row label="Durum"><StateChip ctx={ctx} issue={issue} /></Row>
      <Row label="Öncelik"><PriorityChip issue={issue} label /></Row>
      {!customer && <Row label="Atananlar"><AssigneeChip ctx={ctx} issue={issue} /></Row>}
      <Row label="Etiketler"><LabelsChip ctx={ctx} issue={issue} /></Row>
      <Row label="Cycle"><CycleChip ctx={ctx} issue={issue} /></Row>
      <Row label="Modül"><ModuleChip ctx={ctx} issue={issue} /></Row>
      {!customer && <Row label="Tahmin (saat)"><span>{issue.estimate}</span></Row>}
      <Row label="Başlangıç"><DateChip issue={issue} field="startDate" /></Row>
      <Row label="Bitiş"><DateChip issue={issue} field="dueDate" /></Row>
      {full && (
        <Row label="Üst iş">
          {parent ? <Link to={`/isler/${parent.id}`}>{parent.key} · {parent.title}</Link> : <span className="subtle">Yok</span>}
        </Row>
      )}
      {!customer && (
        <>
          <Row label="Görünürlük"><span>{issue.visibility === 'customer' ? 'Müşteriye açık' : 'İç (müşteriden gizli)'}</span></Row>
          {issue.paused && <Row label="Durum notu"><span className="loz warn">Duraklatıldı</span></Row>}
        </>
      )}
    </div>
  )
}

export function KeyLine({ issue, ctx }: { issue: Issue; ctx: Ctx }) {
  const proj = ctx.projects.find((p) => p.id === issue.projectId)
  const copy = () => {
    const url = `${window.location.origin}/isler/${issue.id}`
    void navigator.clipboard?.writeText(url)
    pushFlag({ channel: 'basari', title: 'Bağlantı kopyalandı', description: url })
  }
  return (
    <span className="is-keyline">
      {proj && <ProjectBadge short={proj.short} color={proj.color} name={proj.title} />}
      <strong>{issue.key}</strong>
      <Button size="sm" variant="subtle" icon aria-label="Bağlantıyı kopyala" onClick={copy}>
        <Link2 size={14} strokeWidth={1.75} aria-hidden="true" />
      </Button>
    </span>
  )
}

/* ---------- Görünüm popover'ı ---------- */

const NONE_OK = (g: string) => g

export function ViewMenu({ display, set }: { display: DisplayLike; set: (p: Partial<DisplayLike>) => void }) {
  const toggleProp = (k: PropKey) => set({ props: display.props.includes(k) ? display.props.filter((x) => x !== k) : [...display.props, k] })
  return (
    <Popover
      label="Görünüm"
      align="right"
      panelClassName="fpop is-viewpop"
      trigger={(p) => (
        <Button size="sm" {...p}>
          <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
          Görünüm
        </Button>
      )}
    >
      <div className="is-view">
        <Select aria-label="Düzen" label="Düzen" value={display.layout} onChange={(e) => set({ layout: e.target.value as DisplayLike['layout'] })} options={LAYOUTS} />
        <Select aria-label="Gruplama" label="Gruplama" value={display.group} onChange={(e) => set({ group: NONE_OK(e.target.value) as DisplayLike['group'] })} options={GROUP_OPTIONS.filter((o) => o.value !== 'none' || display.layout === 'list')} />
        <Select aria-label="Alt gruplama" label="Alt gruplama" value={display.subGroup} onChange={(e) => set({ subGroup: e.target.value as DisplayLike['subGroup'] })} options={GROUP_OPTIONS.filter((o) => o.value !== display.group)} />
        <Toggle label="Alt işleri göster" checked={display.showSub} onChange={(on) => set({ showSub: on })} />
        {display.layout === 'kanban' && <p className="subtle small">Kanban: kartlar salt okunurdur. Yüzme şeridi için Alt gruplama: Atanan ya da Modül.</p>}
        <fieldset className="is-fs">
          <legend>Görünen özellikler</legend>
          <div className="is-propgrid">
            {PROP_OPTIONS.map((o) => (
              <button key={o.value} type="button" className={`chip${display.props.includes(o.value) ? ' on' : ''}`} aria-pressed={display.props.includes(o.value)} onClick={() => toggleProp(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
    </Popover>
  )
}

const LAYOUT_ICON: Record<DisplayLike['layout'], LucideIcon> = { list: List, kanban: Kanban, table: Table2, calendar: CalendarDays, timeline: ChartGantt }

/** Görünüm anahtarı: yalnız simge (adı ekran okuyucuya ve ipucuna yazılır). */
export const LayoutSwitch = ({ value, onChange }: { value: DisplayLike['layout']; onChange: (v: DisplayLike['layout']) => void }) => (
  <Segmented<DisplayLike['layout']>
    aria-label="Düzen"
    className="is-layouts"
    value={value}
    onChange={onChange}
    options={LAYOUTS.map((l) => {
      const I = LAYOUT_ICON[l.value]
      return { value: l.value, label: <span title={l.label}><I size={16} strokeWidth={1.75} aria-hidden="true" /><span className="sr-only">{l.label}</span></span> }
    })}
  />
)

