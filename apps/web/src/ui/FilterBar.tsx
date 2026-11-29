import { useState, type ReactNode } from 'react'
import { ChevronDown, Eye, Filter, Plus, Search, X, type LucideIcon } from 'lucide-react'
import { Button } from './Button'
import { Popover } from './Popover'
import { Menu } from './Menu'
import { Checkbox, DatePicker, Input, Select } from './Form'
import { ToggleChip } from './ToggleChip'
import { CONDITION_OPS, emptyFilter, isFilterActive, type Condition, type ConditionOp, type FilterState } from './filter'
import type { ScopeProject } from './ScopePicker'
import { cx } from './cx'

export interface FacetOption {
  value: string
  label?: string
  count?: number
}
export interface FacetDef {
  key: string
  label: string
  options: FacetOption[]
  /** Menü açılmak üzereyken (tıklama/odak) çağrılır: seçenekleri gerektiğinde yüklemek için. */
  onOpen?: () => void
}
export interface QuickDef {
  key: string
  label: string
  icon?: LucideIcon
}
export interface SavedView {
  id: string
  label: string
  /** Sabit görünüm: "sabit" etiketi gösterilir. */
  pinned?: boolean
  state: FilterState
}

export interface FilterBarProps {
  value: FilterState
  onChange: (next: FilterState) => void
  facets?: FacetDef[]
  quick?: QuickDef[]
  /** Tarih süzgeci (hazır aralık + özel aralık). */
  dateFilter?: boolean
  /** Gelişmiş koşul alanları; verilmezse "Gelişmiş" düğmesi görünmez. */
  advancedFields?: Array<{ key: string; label: string }>
  views?: SavedView[]
  activeViewId?: string
  onViewChange?: (view: SavedView) => void
  /** Verilirse menüde "Bu görünümü kaydet" çıkar. */
  onSaveView?: (state: FilterState) => void
  /** Kapsamdaki projeler. İkiden fazlaysa standart "Proje" çoklu süzgeci (anahtar `project`) eklenir; `applyFilter` için `facets: { project: (r) => r.projectId }` verin. */
  projects?: ScopeProject[]
  /** Sağ uç yuvası: genelde `<SortMenu />`. */
  sort?: ReactNode
  searchLabel?: string
  className?: string
  /** Tek satır: arama + "Filtreler" açılırı (tüm süzgeç kontrolleri içinde) + uygulanan süzgeçlerin kısa özeti. */
  compact?: boolean
}

const DATE_PRESETS = [
  { days: 1, label: 'Bugün' },
  { days: 7, label: 'Son 7 gün' },
  { days: 30, label: 'Son 30 gün' },
]

function FacetChip({ def, selected, onChange }: { def: FacetDef; selected: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState('')
  const shown = def.options.filter((o) => (o.label ?? o.value).toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr')))
  return (
    <Popover
      label={def.label}
      trigger={(p) => (
        <button type="button" className={cx('chip', selected.length > 0 && 'on')} {...p} onFocus={def.onOpen} onPointerDown={def.onOpen}>
          {def.label}
          {selected.length > 0 && ` (${selected.length})`}
          <ChevronDown className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
      panelClassName="fpop"
    >
      <Input aria-label={`${def.label} ara`} placeholder={`${def.label} ara`} value={q} onChange={(e) => setQ(e.target.value)} icon={<Search className="i" size={14} strokeWidth={1.75} aria-hidden="true" />} boxClassName="u-min-height-32" />
      <div className="list" role="group" aria-label={def.label}>
        {shown.map((o) => (
          <Checkbox
            key={o.value}
            checked={selected.includes(o.value)}
            onChange={(e) => onChange(e.target.checked ? [...selected, o.value] : selected.filter((v) => v !== o.value))}
            label={
              <>
                <span className="grow">{o.label ?? o.value}</span>
                {o.count !== undefined && <span className="subtlest small">{o.count}</span>}
              </>
            }
          />
        ))}
        {shown.length === 0 && <div className="subtle small u-padding-6">Eşleşme yok</div>}
      </div>
      <div className="sep" />
      <div className="row u-justify-content-space-between">
        <Button size="sm" variant="subtle" onClick={() => onChange([])} disabled={selected.length === 0}>
          Temizle
        </Button>
        <span className="subtlest small">{selected.length} seçili</span>
      </div>
    </Popover>
  )
}

function AdvancedPanel({ fields, initial, onApply }: { fields: Array<{ key: string; label: string }>; initial: Condition[]; onApply: (c: Condition[]) => void }) {
  const blank = (): Condition => ({ field: fields[0].key, op: 'contains', value: '' })
  const [rows, setRows] = useState<Condition[]>(initial.length ? initial : [blank()])
  const patch = (i: number, p: Partial<Condition>) => setRows((r) => r.map((c, j) => (j === i ? { ...c, ...p } : c)))
  return (
    <div className="adv-panel" role="group" aria-label="Gelişmiş filtre">
      <div className="row u-justify-content-space-between_margin-bottom-8">
        <b>Gelişmiş filtre</b>
        <span className="subtlest small">Tüm koşullar sağlanmalı (VE)</span>
      </div>
      {rows.map((c, i) => (
        <div className="cond" key={i}>
          <span className="subtle small">{i ? 'VE' : 'Eğer'}</span>
          <Select aria-label="Alan" value={c.field} options={fields.map((f) => ({ value: f.key, label: f.label }))} onChange={(e) => patch(i, { field: e.target.value })} boxClassName="u-min-height-32" />
          <Select aria-label="Koşul" value={c.op} options={CONDITION_OPS} onChange={(e) => patch(i, { op: e.target.value as ConditionOp })} boxClassName="u-min-height-32" />
          <Input aria-label="Değer" placeholder="değer" value={c.value} onChange={(e) => patch(i, { value: e.target.value })} boxClassName="u-min-height-32" />
          <Button size="sm" variant="subtle" icon aria-label="Koşulu kaldır" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </Button>
        </div>
      ))}
      <div className="row">
        <Button size="sm" variant="subtle" onClick={() => setRows((r) => [...r, blank()])}>
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          Koşul ekle
        </Button>
        <span className="grow" />
        <Button size="sm" variant="subtle" onClick={() => { setRows([]); onApply([]) }}>
          Temizle
        </Button>
        <Button size="sm" variant="primary" onClick={() => onApply(rows.filter((c) => c.value.trim()))}>
          Uygula
        </Button>
      </div>
    </div>
  )
}

/**
 * Her listede aynı süzgeç çubuğu: arama, çoklu seçim açılırları, tarih, hızlı çipler, gelişmiş koşullar,
 * kayıtlı görünümler ve uygulanan süzgeçlerin çipleri. Durumu `useUrlFilter` ile adreste tutun.
 */
export function FilterBar({ value, onChange, facets: facetsProp = [], quick = [], dateFilter, advancedFields, views, activeViewId, onViewChange, onSaveView, projects, sort, searchLabel = 'Bu listede ara', className, compact = false }: FilterBarProps) {
  const [advOpen, setAdvOpen] = useState(false)
  let facets = facetsProp
  const set = (p: Partial<FilterState>) => onChange({ ...value, ...p })
  const activeView = views?.find((v) => v.id === activeViewId)
  if (projects && projects.length > 1 && !facets.some((f) => f.key === 'project')) {
    facets = [{ key: 'project', label: 'Proje', options: projects.map((p) => ({ value: p.id, label: p.title })) }, ...facets]
  }

  const applied: Array<{ id: string; label: string; remove: () => void }> = []
  for (const f of facets) {
    for (const v of value.facets[f.key] ?? []) {
      const label = f.options.find((o) => o.value === v)?.label ?? v
      applied.push({ id: `f.${f.key}.${v}`, label: `${f.label}: ${label}`, remove: () => set({ facets: { ...value.facets, [f.key]: (value.facets[f.key] ?? []).filter((x) => x !== v) } }) })
    }
  }
  if (value.days) applied.push({ id: 'days', label: value.days === 1 ? 'Bugün' : `Son ${value.days} gün`, remove: () => set({ days: null }) })
  if (value.from || value.to) applied.push({ id: 'range', label: `Tarih: ${value.from || '…'} – ${value.to || '…'}`, remove: () => set({ from: '', to: '' }) })
  for (const k of value.quick) applied.push({ id: `q.${k}`, label: quick.find((q) => q.key === k)?.label ?? k, remove: () => set({ quick: value.quick.filter((x) => x !== k) }) })
  value.conditions.forEach((c, i) =>
    applied.push({
      id: `c.${i}`,
      label: `${advancedFields?.find((f) => f.key === c.field)?.label ?? c.field} ${CONDITION_OPS.find((o) => o.value === c.op)?.label} "${c.value}"`,
      remove: () => set({ conditions: value.conditions.filter((_, j) => j !== i) }),
    }),
  )

  const controls = (
    <>
        {facets.map((f) => (
          <FacetChip key={f.key} def={f} selected={value.facets[f.key] ?? []} onChange={(v) => set({ facets: { ...value.facets, [f.key]: v } })} />
        ))}
        {dateFilter && (
          <Popover
            label="Tarih"
            trigger={(p) => (
              <button type="button" className={cx('chip', Boolean(value.days || value.from || value.to) && 'on')} {...p}>
                Tarih
                <ChevronDown className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
            panelClassName="fpop"
          >
            {({ close }) => (
              <>
                <div className="mh u-padding-4-6">Hazır aralık</div>
                <div className="grid u-grid-template-columns-1fr-1fr_gap-6">
                  {DATE_PRESETS.map((d) => (
                    <Button key={d.days} size="sm" selected={value.days === d.days} onClick={() => { set({ days: d.days, from: '', to: '' }); close() }}>
                      {d.label}
                    </Button>
                  ))}
                  <Button size="sm" onClick={() => { set({ days: null, from: '', to: '' }); close() }}>Hepsi</Button>
                </div>
                <div className="sep" />
                <div className="row">
                  <DatePicker aria-label="Başlangıç" value={value.from} onChange={(e) => set({ from: e.target.value, days: null })} />
                  <span>–</span>
                  <DatePicker aria-label="Bitiş" value={value.to} onChange={(e) => set({ to: e.target.value, days: null })} />
                </div>
              </>
            )}
          </Popover>
        )}
        {quick.map((q) => {
          const on = value.quick.includes(q.key)
          const Icon = q.icon
          return (
            <ToggleChip key={q.key} pressed={on} onClick={() => set({ quick: on ? value.quick.filter((x) => x !== q.key) : [...value.quick, q.key] })}>
              {Icon && <Icon className="i" size={14} strokeWidth={1.75} aria-hidden="true" />}
              {q.label}
            </ToggleChip>
          )
        })}
        {advancedFields && advancedFields.length > 0 && (
          <Button variant="subtle" size="sm" aria-expanded={advOpen} onClick={() => setAdvOpen((o) => !o)}>
            <Filter size={16} strokeWidth={1.75} aria-hidden="true" />
            Gelişmiş
          </Button>
        )}
    </>
  )
  const activeCount = applied.length

  return (
    <div className={className} role="search" aria-label="Liste süzgeçleri">
      <div className="fbar">
        <Input aria-label={searchLabel} placeholder={searchLabel} type="search" value={value.q} onChange={(e) => set({ q: e.target.value })} icon={<Search className="i" size={16} strokeWidth={1.75} aria-hidden="true" />} boxClassName="u-width-220" />
        {compact && (
          <Popover
            label="Filtreler"
            panelClassName="fpop fbar-pop"
            trigger={(p) => (
              <Button size="sm" {...p}>
                <Filter size={16} strokeWidth={1.75} aria-hidden="true" />
                Filtreler{activeCount > 0 && <span className="fbar-n">{activeCount}</span>}
              </Button>
            )}
          >
            <div className="fbar fbar-pop-in">{controls}</div>
            {advOpen && advancedFields && <AdvancedPanel fields={advancedFields} initial={value.conditions} onApply={(conditions) => set({ conditions })} />}
          </Popover>
        )}
        {compact && applied.length > 0 && (
          <span className="fbar-sum" role="group" aria-label="Uygulanan süzgeçler">
            {applied.slice(0, 3).map((a) => (
              <span key={a.id} className="chip on">
                {a.label}
                <button type="button" className="x" aria-label={`${a.label} süzgecini kaldır`} onClick={a.remove}>
                  <X size={12} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </span>
            ))}
            {applied.length > 3 && <span className="chip">+{applied.length - 3}</span>}
            <Button size="sm" variant="subtle" onClick={() => onChange(emptyFilter())}>Temizle</Button>
          </span>
        )}
        {!compact && controls}
        {(sort || views) && (
          <div className="fbar-right">
            {sort}
            {views && (
            <Menu
              align="right"
              label="Kayıtlı görünümler"
              width={240}
              trigger={(p) => (
                <Button size="sm" {...p}>
                  <Eye size={16} strokeWidth={1.75} aria-hidden="true" />
                  Görünüm: {activeView?.label ?? 'Tümü'}
                  <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                </Button>
              )}
              items={[
                { type: 'header', id: 'h', label: 'Kayıtlı görünümler' },
                ...views.map((v) => ({ id: v.id, label: v.label, hint: v.pinned ? 'sabit' : undefined, onSelect: () => { onViewChange?.(v); onChange(v.state) } })),
                ...(onSaveView
                  ? [{ type: 'separator' as const, id: 's' }, { id: 'save', label: 'Bu görünümü kaydet', icon: Plus, onSelect: () => onSaveView(value) }]
                  : []),
              ]}
            />
            )}
          </div>
        )}
      </div>
      {!compact && advOpen && advancedFields && <AdvancedPanel fields={advancedFields} initial={value.conditions} onApply={(conditions) => set({ conditions })} />}
      {!compact && applied.length > 0 && (
        <div className="fbar u-margin-top-10" aria-label="Uygulanan süzgeçler" role="group">
          {applied.map((a) => (
            <span key={a.id} className="chip on">
              {a.label}
              <button type="button" className="x" aria-label={`${a.label} süzgecini kaldır`} onClick={a.remove}>
                <X size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </span>
          ))}
          <Button size="sm" variant="subtle" onClick={() => onChange(emptyFilter())}>
            Tümünü temizle
          </Button>
        </div>
      )}
      {!compact && !applied.length && isFilterActive(value) && (
        <div className="fbar u-margin-top-10">
          <Button size="sm" variant="subtle" onClick={() => onChange(emptyFilter())}>
            Tümünü temizle
          </Button>
        </div>
      )}
    </div>
  )
}
