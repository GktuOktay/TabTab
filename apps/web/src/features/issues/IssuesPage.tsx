import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChartColumn, Plus } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Issue } from '@tabtab/domain'
import { Button, CsvExportButton, EmptyState, FilterBar, Input, Modal, PageHeader, Select, SortMenu, filterFromParams, filterToParams, formatSort, useUrlFilter, useUrlSort, type CsvColumn, type FacetDef, type FilterState, type SavedView } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useScope, useScopedTo } from '../../mocks/scope'
import { usePreferences } from '../../app/preferences'
import { useActions, useCustomerView } from '../../data'
import { CreateIssueModal } from './CreateIssueModal'
import { ListView, type ViewProps } from './cards'
import { KanbanView } from './kanban/KanbanView'
import { useCreateShortcut, useDisplay, useIssueCtx, useSavedViews, type SavedIssueView } from './hooks'
import { GROUP_NAME, GROUP_OPTIONS, LAYOUT_PARAM, PRIORITY_LABEL, PRIORITIES, layoutFromParam, normalizeLayout, peopleOf, type Layout } from './model'
import { useIssueRows } from './rows'
import { BulkBar, LayoutSwitch, ViewMenu } from './panels'
import { IssueTabs, PeekDrawer } from './shell'
import { saveIssuesView, useIssuesViewSync } from './viewPref'
import { CalendarView, TableView, TimelineView } from './views2'
import './issues.css'

const BUILTIN: SavedView[] = [
  { id: 'b-mine', label: 'Bana atanan', pinned: true, state: { q: '', facets: { assignee: ['ceo'] }, days: null, from: '', to: '', quick: [], conditions: [] } },
  { id: 'b-overdue', label: 'Geciken', pinned: true, state: { q: '', facets: {}, days: null, from: '', to: '', quick: ['overdue'], conditions: [] } },
  { id: 'b-sign', label: 'Spec/imza bekleyen', pinned: true, state: { q: '', facets: { status: ['blocked'] }, days: null, from: '', to: '', quick: [], conditions: [] } },
]

export function IssuesPage() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('t') === 'gorunumler' ? 'views' : 'issues'
  const ctx = useIssueCtx()
  const scope = useScope()
  const customer = useCustomerView()
  const display = useDisplay()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort()
  const [selected, setSelected] = useState<string[]>([])
  const [peek, setPeek] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState<FilterState | null>(null)
  const [viewName, setViewName] = useState('')
  const [activeView, setActiveView] = useState<string | undefined>()
  const saved = useSavedViews()
  const { createIssue } = useActions()
  const to = useScopedTo()
  const setIssuesView = usePreferences((p) => p.setIssuesView)

  // Düzen: adres (`?v=`, eski `pano` dahil) > kullanıcının son seçimi > tek proje kapsamında Kanban. Seçim hatırlanır.
  const vParam = layoutFromParam(params.get('v'))
  const single = scope.projects.length === 1
  const booted = useRef(false)
  const viewSynced = useIssuesViewSync()
  useEffect(() => {
    if (!viewSynced) return // son görünüm sunucudan gelene dek bekle (http); mock'ta hemen
    const first = !booted.current
    booted.current = true
    const last = usePreferences.getState().issuesView
    const target: Layout | null = vParam ?? (first ? (last ? normalizeLayout(last) : single ? 'kanban' : null) : null)
    if (target && target !== display.layout) display.set({ layout: target })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vParam, viewSynced])
  const chooseLayout = (l: Layout) => {
    display.set({ layout: l })
    setIssuesView(l)
    saveIssuesView(l)
    setParams((prev) => { const p = new URLSearchParams(prev); p.set('v', LAYOUT_PARAM[l]); return p }, { replace: true })
  }

  useCreateShortcut(useCallback(() => setCreating(true), []), tab === 'issues')

  // Plan sayfasından gelen ?module= ve ?cycle= anahtarlarını standart süzgece çevir.
  const mod = params.get('module')
  const cyc = params.get('cycle')
  useEffect(() => {
    if (!mod && !cyc) return
    setParams(
      (prev) => {
        const cur = filterFromParams(prev)
        const next = { ...cur, facets: { ...cur.facets, ...(mod ? { module: [mod] } : {}), ...(cyc ? { cycle: [cyc] } : {}) } }
        const p = filterToParams(next, new URLSearchParams(prev))
        p.delete('module')
        p.delete('cycle')
        return p
      },
      { replace: true },
    )
  }, [mod, cyc, setParams])

  const data = useIssueRows({ filter, sort, ctx, display })
  const shown = data.rows
  const subs = data.subs
  const sel = useMemo(() => selected.filter((id) => shown.some((i) => i.id === id)), [selected, shown])

  const facets = useMemo<FacetDef[]>(() => {
    const uniq = (xs: Array<{ value: string; label: string }>) => xs.filter((x, i) => xs.findIndex((y) => y.value === x.value) === i)
    const short = (pid: string) => ctx.projects.find((p) => p.id === pid)?.short
    return [
      { key: 'status', label: 'Durum', options: uniq(ctx.states.map((s) => ({ value: s.slug, label: s.name }))) },
      { key: 'group', label: 'Durum grubu', options: Object.entries(GROUP_NAME).map(([value, label]) => ({ value, label })) },
      { key: 'priority', label: 'Öncelik', options: PRIORITIES.map((p) => ({ value: p.value, label: p.label })) },
      { key: 'assignee', label: 'Atanan', options: [...peopleOf(ctx).map((p) => ({ value: p.id, label: p.name })), { value: 'none', label: 'Atanmamış' }] },
      { key: 'label', label: 'Etiket', options: [...uniq(ctx.labels.map((l) => ({ value: l.name, label: l.name }))), { value: 'none', label: 'Etiketsiz' }] },
      { key: 'cycle', label: 'Cycle', options: ctx.cycles.map((c) => ({ value: c.id, label: ctx.multi ? `${c.name} · ${short(c.projectId)}` : c.name })) },
      { key: 'module', label: 'Modül', options: ctx.modules.map((m) => ({ value: m.id, label: ctx.multi ? `${m.name} · ${short(m.projectId)}` : m.name })) },
    ].filter((f) => !(customer && f.key === 'assignee'))
  }, [ctx, customer])

  const views: SavedView[] = [...BUILTIN, ...saved.views.map((v) => ({ id: v.id, label: v.label, state: v.state }))]
  const applyView = (v: SavedIssueView | SavedView) => {
    setActiveView(v.id)
    const full = 'display' in v ? v : null
    if (full) display.set(full.display)
    setParams(
      (prev) => {
        const p = filterToParams(v.state, new URLSearchParams(prev))
        p.delete('t')
        if (full && full.sort) p.set('s', full.sort)
        return p
      },
      { replace: true },
    )
  }
  const saveView = () => {
    if (!saving || !viewName.trim()) return
    const v = saved.add({ label: viewName.trim(), state: saving, display: { layout: display.layout, group: display.group, subGroup: display.subGroup, showSub: display.showSub, props: display.props }, sort: formatSort(sort) })
    setActiveView(v.id)
    setSaving(null)
    setViewName('')
    pushFlag({ channel: 'basari', title: 'Görünüm kaydedildi', description: v.label })
  }

  const quickAdd = async (title: string, patch: Record<string, unknown>, projectId: string) => {
    const r = await createIssue({ projectId, title, ...patch })
    if (!r.ok) return
    const i = r.data
    pushFlag({ channel: 'basari', title: `${i.key} oluşturuldu`, description: i.title })
  }

  const v: ViewProps = { issues: shown, ctx, display, selected: sel, onSelect: setSelected, onOpen: setPeek, subs, customer, onQuickAdd: quickAdd, colTotals: data.columns?.totals, onMoreCol: data.columns?.more }
  const layout = display.layout

  const csvColumns: CsvColumn<Issue>[] = [
    { header: 'No', value: (i) => i.key },
    { header: 'Başlık', value: (i) => i.title },
    { header: 'Durum', value: (i) => ctx.states.find((s) => s.slug === i.status)?.name ?? i.status },
    { header: 'Öncelik', value: (i) => PRIORITY_LABEL[i.priority] },
    { header: 'Atanan', value: (i) => i.assignees[0] ?? '' },
    { header: 'Bitiş tarihi', value: (i) => i.dueDate ?? '' },
    { header: 'Güncellenme', value: (i) => i.updatedAt },
  ]

  const header = (
    <PageHeader
      crumbs={[{ label: single ? scope.projects[0]!.title : 'Çalışma' }, { label: 'İşler' }]}
      title="İşler"
      description={data.unfiltered !== undefined ? `${shown.length} iş${data.unfiltered !== shown.length ? ` (toplam ${data.unfiltered})` : ''}` : `${data.total} iş${shown.length < data.total && !data.columns ? ` (${shown.length} yüklü)` : ''}`}
      actions={
        <>
          <LayoutSwitch value={layout} onChange={chooseLayout} />
          {!customer && <Link className="btn" to={to('/raporlar')}><ChartColumn size={16} strokeWidth={1.75} aria-hidden="true" />Analitik</Link>}
          {!customer && (
            <Button variant="primary" onClick={() => setCreating(true)} aria-keyshortcuts="C">
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
              İş oluştur
              <kbd className="is-kbd">C</kbd>
            </Button>
          )}
        </>
      }
    />
  )

  if (tab === 'views')
    return (
      <>
        {header}
        <IssueTabs active="views" />
        <SavedViewsPanel views={saved.views} onOpen={applyView} onRemove={saved.remove} builtin={BUILTIN} />
        <CreateIssueModal open={creating} onClose={() => setCreating(false)} ctx={ctx} />
      </>
    )

  return (
    <>
      {header}
      <IssueTabs active="issues" />
      <div className={`is-toolbar${layout === 'kanban' ? ' compact' : ''}`}>
        <FilterBar
          compact
          value={filter}
          onChange={(f) => { setFilter(f); setActiveView(undefined) }}
          projects={scope.projects}
          facets={facets}
          quick={[{ key: 'mine', label: 'Bana atanan' }, { key: 'overdue', label: 'Geciken' }]}
          dateFilter
          advancedFields={[{ key: 'title', label: 'Başlık' }, { key: 'key', label: 'Anahtar' }]}
          views={views}
          activeViewId={activeView}
          onViewChange={(sv) => applyView(sv)}
          onSaveView={(st) => setSaving(st)}
          searchLabel="İşlerde ara"
          sort={layout === 'kanban' ? undefined : <SortMenu value={sort} onChange={(s) => setSort(s)} />}
        />
        <div className="is-toolbar-r">
          <CsvExportButton filename="isler" columns={csvColumns} rows={shown} />
          {layout === 'kanban' && (
            <Select aria-label="Grupla" label="Grupla" value={display.group} onChange={(e) => display.set({ group: e.target.value as typeof display.group })} options={GROUP_OPTIONS.filter((o) => o.value !== 'none')} boxClassName="is-grp" />
          )}
          <ViewMenu display={display} set={display.set} />
        </div>
      </div>
      <BulkBar ids={sel} ctx={ctx} pool={shown} onClear={() => setSelected([])} />
      <div className={`is-body${layout === 'kanban' ? ' kb-body' : ''}`}>
        {data.status === 'error' ? (
          <EmptyState title="Liste yüklenemedi" description={data.error ?? 'Sunucuya ulaşılamadı.'} />
        ) : data.status === 'loading' && shown.length === 0 ? (
          <p className="subtle" role="status">İşler yükleniyor…</p>
        ) : shown.length === 0 ? (
          <EmptyState title="İş bulunamadı" description="Süzgeci değiştirin ya da yeni bir iş oluşturun." action={!customer ? <Button variant="primary" onClick={() => setCreating(true)}>İş oluştur</Button> : undefined} />
        ) : layout === 'list' ? (
          <ListView {...v} />
        ) : layout === 'kanban' ? (
          <KanbanView {...v} />
        ) : layout === 'table' ? (
          <TableView {...v} sort={sort} onSort={(s) => setSort(s)} />
        ) : layout === 'calendar' ? (
          <CalendarView {...v} />
        ) : (
          <TimelineView {...v} />
        )}
        {data.hasMore && (
          <div className="is-more">
            <span className="subtle small" aria-live="polite">{shown.length} / {data.total} iş yüklendi</span>
            <Button onClick={data.loadMore} disabled={data.fetching}>{data.fetching ? 'Yükleniyor…' : 'Daha fazla yükle'}</Button>
          </div>
        )}
      </div>
      {peek && <PeekDrawer id={peek} onClose={() => setPeek(null)} customer={customer} />}
      <CreateIssueModal open={creating} onClose={() => setCreating(false)} ctx={ctx} />
      <Modal
        open={saving !== null}
        onClose={() => setSaving(null)}
        title="Görünümü kaydet"
        size="sm"
        footer={
          <>
            <Button onClick={() => setSaving(null)}>İptal</Button>
            <Button variant="primary" onClick={saveView}>Kaydet</Button>
          </>
        }
      >
        <Input label="Görünüm adı" value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder="Örn. Bu haftanın güvenlik işleri" />
        <p className="subtle">Süzgeç, düzen, gruplama ve sıralama birlikte kaydedilir.</p>
      </Modal>
    </>
  )
}

function SavedViewsPanel({ views, builtin, onOpen, onRemove }: { views: SavedIssueView[]; builtin: SavedView[]; onOpen: (v: SavedIssueView | SavedView) => void; onRemove: (id: string) => void }) {
  return (
    <div className="is-views">
      <h2 className="is-h3">Hazır görünümler</h2>
      <ul className="is-viewlist">
        {builtin.map((b) => (
          <li key={b.id}>
            <span>{b.label}</span>
            <Button size="sm" onClick={() => onOpen(b)}>Aç</Button>
          </li>
        ))}
      </ul>
      <h2 className="is-h3">Kayıtlı görünümlerim</h2>
      {views.length === 0 ? (
        <EmptyState title="Kayıtlı görünüm yok" description="İşler sayfasında süzgeç kurup Görünümler menüsünden “Bu görünümü kaydet” deyin." />
      ) : (
        <ul className="is-viewlist">
          {views.map((b) => (
            <li key={b.id}>
              <span>{b.label} <span className="subtle">· {b.display.layout}</span></span>
              <span>
                <Button size="sm" onClick={() => onOpen(b)}>Aç</Button>{' '}
                <Button size="sm" variant="subtle" onClick={() => onRemove(b.id)} aria-label={`${b.label} görünümünü sil`}>Sil</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

