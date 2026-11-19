import { useState, type ReactNode } from 'react'
import { Archive, CalendarDays, ChartGantt, Kanban, Link2, List, Pause, Play, SlidersHorizontal, Table2, type LucideIcon } from 'lucide-react'
import { Button, Popover, Segmented, Select, Toggle, ProjectBadge } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useActions, useIssue, useIssueChoices, useRecords } from '../../data'
import type { Issue } from '@tabtab/domain'
import { GROUP_OPTIONS, LAYOUTS, PROP_OPTIONS, type Ctx, type DisplayLike, type PropKey } from './model'
import { AssigneeChip, CycleChip, DateChip, LabelsChip, ModuleChip, MultiPicker, PriorityChip, SinglePicker, StateChip, labelOptions, peopleOptions, priorityOptions, stateOptions } from './pickers'
import type { Issue as I } from '@tabtab/domain'

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="is-prop">
    <span className="is-prop-l">{label}</span>
    <span className="is-prop-v">{children}</span>
  </div>
)

/** Özellik paneli: peek çekmecesi ve detay sağ paneli ortak kullanır. */
export function PropertyPanel({ issue, ctx, customer, full = false }: { issue: Issue; ctx: Ctx; customer: boolean; full?: boolean }) {
  const { updateIssue: update, setIssueParent: setParent } = useActions()
  const [est, setEst] = useState(String(issue.estimate))
  // Seçici adayları (projenin işleri) seçici açılınca çekilir; mevcut üst iş ayrı okunur (WP-18: sayfa yüklenince tüm işler gelmez).
  const [armed, setArmed] = useState(false)
  const choices = useIssueChoices(issue.projectId, armed)
  const parent = useIssue(issue.parentId ?? undefined).data
  const candidates = [...(parent && !choices.some((x) => x.id === parent.id) ? [parent] : []), ...choices].filter((x) => x.id !== issue.id && (!customer || x.visibility === 'customer'))
  return (
    <div className="is-props-panel">
      <Row label="Durum"><StateChip ctx={ctx} issue={issue} /></Row>
      <Row label="Öncelik"><PriorityChip issue={issue} label /></Row>
      {!customer && <Row label="Atananlar"><AssigneeChip ctx={ctx} issue={issue} /></Row>}
      <Row label="Etiketler"><LabelsChip ctx={ctx} issue={issue} /></Row>
      <Row label="Cycle"><CycleChip ctx={ctx} issue={issue} /></Row>
      <Row label="Modül"><ModuleChip ctx={ctx} issue={issue} /></Row>
      {!customer && (
        <Row label="Tahmin (saat)">
          <input
            className="is-num"
            type="number"
            min={0}
            aria-label="Tahmin (saat)"
            value={est}
            onChange={(e) => setEst(e.target.value)}
            onBlur={() => update(issue.id, { estimate: Math.max(0, Number(est) || 0) })}
          />
        </Row>
      )}
      <Row label="Başlangıç"><DateChip issue={issue} field="startDate" /></Row>
      <Row label="Bitiş"><DateChip issue={issue} field="dueDate" /></Row>
      {full && (
        <Row label="Üst iş">
          <Select
            aria-label="Üst iş"
            value={issue.parentId ?? ''}
            onFocus={() => setArmed(true)}
            onMouseDown={() => setArmed(true)}
            onChange={(e) => {
              void setParent(issue.id, e.target.value || null).then((r) => {
                if (!r.ok) pushFlag({ channel: 'hata', title: 'Üst iş atanamadı', description: 'Kendisi, kendi alt işi ya da başka proje olamaz.' })
              })
            }}
            options={[{ value: '', label: 'Yok' }, ...candidates.map((x) => ({ value: x.id, label: `${x.key} · ${x.title}` }))]}
          />
        </Row>
      )}
      {!customer && (
        <>
          <Row label="Görünürlük">
            <Toggle size="sm" label={issue.visibility === 'customer' ? 'Müşteriye açık' : 'İç (müşteriden gizli)'} checked={issue.visibility === 'customer'} onChange={(on) => update(issue.id, { visibility: on ? 'customer' : 'internal' })} />
          </Row>
          <Row label="Duraklat">
            <Button size="sm" onClick={() => update(issue.id, { paused: !issue.paused })} aria-pressed={issue.paused}>
              {issue.paused ? <Play size={14} strokeWidth={1.75} aria-hidden="true" /> : <Pause size={14} strokeWidth={1.75} aria-hidden="true" />}
              {issue.paused ? 'Devam ettir' : 'Duraklat'}
            </Button>
          </Row>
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
        {display.layout === 'kanban' && <p className="subtle small">Kanban: sütun içi sıra elle belirlenir (kartı sürükleyin). Yüzme şeridi için Alt gruplama: Atanan ya da Modül.</p>}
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

/* ---------- toplu seçim çubuğu ---------- */

/** `pool`: seçilebilir (ekrandaki) işler; verilirse tüm işler çekilmez. */
export function BulkBar({ ids, ctx, pool, onClear, onDone }: { ids: string[]; ctx: Ctx; pool?: Issue[]; onClear: () => void; onDone?: () => void }) {
  const { bulkUpdateIssues: bulk, updateIssue: update, archiveIssue: archive } = useActions()
  const all = useRecords('issues', !pool && ids.length > 0).data
  const issues = pool ?? all
  if (ids.length === 0) return null
  const label = (id: string) => ctx.labels.find((l) => l.id === id)
  const done = (n: number, what: string) => {
    pushFlag({ channel: 'basari', title: `${n} iş güncellendi`, description: what })
    onDone?.()
  }
  const addLabel = async (name: string) => {
    let n = 0
    for (const id of ids) {
      const i = issues.find((x) => x.id === id)
      const l = i && ctx.labels.find((x) => x.projectId === i.projectId && x.name === name)
      if (i && l && !i.labelIds.includes(l.id) && (await update(id, { labelIds: [...i.labelIds, l.id] })).ok) n++
    }
    done(n, `Etiket: ${name}`)
  }
  const bulkDone = async (patch: Parameters<typeof bulk>[1], what: string) => {
    const r = await bulk(ids, patch)
    if (r.ok) done(r.data, what)
  }
  const labelNames = [...new Set(ctx.labels.map((l) => l.name))]
  void label
  return (
    <div className="is-bulk" role="region" aria-label="Toplu işlem">
      <strong>{ids.length} seçili</strong>
      <SinglePicker label="Toplu durum" options={stateOptions(ctx)} value={null} onChange={(v) => void bulkDone({ status: v as I['status'] }, 'Durum değişti')}>Durum</SinglePicker>
      <SinglePicker label="Toplu öncelik" options={priorityOptions} value={null} onChange={(v) => void bulkDone({ priority: v as I['priority'] }, 'Öncelik değişti')}>Öncelik</SinglePicker>
      <SinglePicker label="Toplu atanan" options={[...peopleOptions(ctx), { value: '', label: 'Atamayı kaldır' }]} value={null} onChange={(v) => void bulkDone({ assignees: v ? [v] : [] }, 'Atanan değişti')}>Atanan</SinglePicker>
      <SinglePicker label="Toplu etiket" options={labelNames.map((n) => ({ value: n, label: n }))} value={null} onChange={(n) => void addLabel(n)}>Etiket ekle</SinglePicker>
      <Button
        size="sm"
        onClick={async () => {
          let n = 0
          for (const id of ids) if ((await archive(id)).ok) n++
          pushFlag({ channel: 'basari', title: `${n} iş arşivlendi`, description: 'Silinmedi; arşivden geri alınabilir.' })
          onClear()
        }}
      >
        <Archive size={14} strokeWidth={1.75} aria-hidden="true" />
        Arşivle
      </Button>
      <span className="u-flex-1" />
      <Button size="sm" variant="subtle" onClick={onClear}>Seçimi temizle</Button>
    </div>
  )
}

export { MultiPicker, labelOptions }
