import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Card, DataTable, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, RelativeTime, Segmented, SortMenu, TabPanel, Tabs, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type FilterSpec, type SortState } from '../../ui'
import { useCustomerView, usePlanRows } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { CustomerPlanHttp, TechnicalLinksHttp } from './CustomerPlanHttp'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { fullDate } from '../../mocks/format'
import type { Cycle, Module, Phase, Project, Task } from '@tabtab/domain'
import { moduleIdsOf } from '../issues/model'
import { axisScale, axisTicks, barPx, completion, cycleHref, isOverdue, labelFits, moduleHref, monthSegments, pxPerDay, roadmapRange, toMs, type RoadZoom } from './model'
import { PhaseSummary } from './PhaseSummary'
import './work.css'
import { dyn, px, pc } from '../../ui/dyn'
import { PageGuideButton } from '../tour/PageGuideButton'

const todayIso = () => new Date().toISOString().slice(0, 10)
const STATUS_LABEL = { planned: 'Planlandı', active: 'Devam ediyor', done: 'Tamamlandı', upcoming: 'Yaklaşan', completed: 'Tamamlandı' } as const
const tone = (s: string) => (s === 'done' || s === 'completed' ? 'done' : s === 'active' ? 'prog' : 'def')
const DEFAULT_PLAN_SORT: SortState = { key: 'due', dir: 'asc' }

/** WP-8 (F-97): iki ayrı plan sekmesi; seçim adreste (`?plan=musteri|teknik`) durur, kapsam (`?p=`) korunur. */
type PlanMode = 'teknik' | 'musteri'

export function PlanPage() {
  const customerView = useCustomerView()
  const [params, setParams] = useSearchParams()
  const mode: PlanMode = params.get('plan') === 'musteri' ? 'musteri' : 'teknik'
  const setMode = (m: string) =>
    setParams(
      (cur) => {
        const n = new URLSearchParams(cur)
        n.set('plan', m)
        return n
      },
      { replace: true },
    )
  const [tab, setTab] = useState('yol')
  const showCustomer = customerView || mode === 'musteri'
  const customerBody = DATA_SOURCE === 'http' ? <CustomerPlanHttp /> : <CustomerPlan />

  return (
    <>
      <PageHeader meta={<PageGuideButton id="plan" />}
        crumbs={[{ label: 'Çalışma' }, { label: 'Plan' }]}
        title="Plan"
        description={showCustomer ? 'Müşteri planı: ne teslim edilecek, ne zaman, hangi aşamada.' : 'Teknik plan: kapsamdaki projelerin fazları ve cycle\'ları. İşler için fazı ya da cycle\'ı açın.'}
        actions={customerView ? <Lozenge tone="q">Müşteri görünümü</Lozenge> : undefined}
      />
      {customerView ? (
        customerBody
      ) : (
        <>
          <Tabs
            aria-label="Plan türü"
            idPrefix="plantur"
            value={mode}
            onChange={setMode}
            items={[
              { id: 'musteri', label: 'Müşteri planı' },
              { id: 'teknik', label: 'Teknik plan' },
            ]}
          />
          <div className="u-margin-top-16">
            <TabPanel idPrefix="plantur" id="musteri" value={mode}>
              {customerBody}
            </TabPanel>
            <TabPanel idPrefix="plantur" id="teknik" value={mode}>
              <Tabs aria-label="Plan görünümleri" idPrefix="plan" value={tab} onChange={setTab} items={[{ id: 'yol', label: 'Yol haritası' }, { id: 'liste', label: 'Liste' }]} />
              <div className="u-margin-top-16">
                <TabPanel idPrefix="plan" id="yol" value={tab}>
                  <Roadmap />
                </TabPanel>
                <TabPanel idPrefix="plan" id="liste" value={tab}>
                  <ListView />
                </TabPanel>
              </div>
              {DATA_SOURCE === 'http' && <TechnicalLinksHttp onOpenCustomer={() => setMode('musteri')} />}
            </TabPanel>
          </div>
        </>
      )}
    </>
  )
}

/* ---------- yol haritası ---------- */


interface RoadRow {
  id: string
  kind: 'faz' | 'cycle'
  projectId: string
  name: string
  start: string
  end: string
  status: string
  progress: number
  href: string
  late: boolean
  /** Bağlı iş sayısı. */
  items: number
}

function useMockRoadRows(): { rows: RoadRow[] } {
  const modules = useScopedRecords('modules') as Module[]
  const cycles = useScopedRecords('cycles') as Cycle[]
  const issues = useScopedRecords('issues') as Task[]
  const phases = useScopedRecords('phases') as Phase[]
  const today = todayIso()
  const rows = useMemo(() => {
    const mods: RoadRow[] = modules.map((m) => {
      const progress = completion(issues.filter((t) => moduleIdsOf(t).includes(m.id)), phases.find((p) => p.id === m.phaseId)?.progress ?? 0)
      return { id: m.id, kind: 'faz', projectId: m.projectId, name: m.name, start: m.start, end: m.end, status: m.status, progress, href: moduleHref(m.projectId, m.id), late: isOverdue(m.end, m.status, today), items: issues.filter((t) => moduleIdsOf(t).includes(m.id)).length }
    })
    const cys: RoadRow[] = cycles.map((c) => ({
      id: c.id,
      kind: 'cycle',
      projectId: c.projectId,
      name: c.name,
      start: c.start,
      end: c.end,
      status: c.status,
      progress: completion(issues.filter((t) => t.cycleId === c.id)),
      href: cycleHref(c.projectId, c.id),
      late: isOverdue(c.end, c.status, today),
      items: issues.filter((t) => t.cycleId === c.id).length,
    }))
    return [...mods, ...cys]
  }, [modules, cycles, issues, phases, today])
  return { rows }
}

/** http: satırlar sunucu özetinden (`GET /plan/summary`, SQL toplamı); iş/faz/cycle/modül listeleri çekilmez. */
function useHttpRoadRows(): { rows: RoadRow[] } {
  const { scope } = useScope()
  const sum = usePlanRows(scope).data
  const today = todayIso()
  const rows = useMemo(
    () =>
      sum.map((r): RoadRow => {
        const progress = r.live === 0 ? (r.phaseProgress ?? 0) : Math.round((r.done / r.live) * 100)
        return { id: r.id, kind: r.kind, projectId: r.projectId, name: r.name, start: r.start, end: r.end, status: r.status, progress, href: r.kind === 'faz' ? moduleHref(r.projectId, r.id) : cycleHref(r.projectId, r.id), late: isOverdue(r.end, r.status, today), items: r.total }
      }),
    [sum, today],
  )
  return { rows }
}
const useRoadRows: () => { rows: RoadRow[] } = DATA_SOURCE === 'http' ? useHttpRoadRows : useMockRoadRows

const monthFmt = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const LABEL_COL = 220
const ZOOM_OPTS: Array<{ value: RoadZoom; label: string }> = [
  { value: 'hafta', label: 'Hafta' },
  { value: 'ay', label: 'Ay' },
  { value: 'ceyrek', label: 'Çeyrek' },
]

function Roadmap() {
  const { projects, multi } = useScope()
  const { rows } = useRoadRows()
  const [zoom, setZoom] = useState<RoadZoom>('ay')
  const [vw, setVw] = useState(900)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const set = () => setVw(el.clientWidth)
    set()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [rows.length])
  // Açılışta ve yakınlaştırma değişince bugünü görünür alanın ilk üçte birine getir.
  useEffect(() => {
    const el = box.current
    if (!el || rows.length === 0) return
    const t = toMs(todayIso())
    const r = roadmapRange(rows, t)
    const x = ((t - r.start) / 86_400_000) * pxPerDay(Math.max(vw - LABEL_COL, 320), zoom)
    el.scrollLeft = Math.max(0, x - (el.clientWidth - LABEL_COL) / 3)
  }, [zoom, vw, rows])
  const now = toMs(todayIso())
  if (rows.length === 0) return <EmptyState title="Yol haritası boş" description="Kapsamdaki projelerde faz ya da cycle yok. İşler modülünde faz ve cycle açın." />
  const range = roadmapRange(rows, now)
  const ppd = pxPerDay(Math.max(vw - LABEL_COL, 320), zoom)
  const trackW = Math.round(range.days * ppd)
  const scale = axisScale(range.days)
  const months = monthSegments(range, ppd)
  const ticks = axisTicks(range, ppd, scale)
  const todayX = ((now - range.start) / 86_400_000) * ppd
  return (
    <>
      <div className="wk-bar">
        <Segmented aria-label="Yakınlaştırma" value={zoom} onChange={setZoom} options={ZOOM_OPTS} />
      </div>
      <div className="wk-gantt" ref={box} role="group" aria-label="Yol haritası, kaydırılabilir">
        <div className="wk-gantt-in dv-w" ref={dyn({ '--dv-w': px(LABEL_COL + trackW) })}>
          <div className="wk-overlay dv-w" aria-hidden="true" ref={dyn({ '--dv-w': px(trackW) })}>
            <div className="wk-today dv-l" ref={dyn({ '--dv-l': px(todayX) })} />
          </div>
          <div className="wk-grow wk-ghead wk-axis">
            <div className="wk-glabel wk-sticky">Faz / cycle</div>
            <div className="wk-track wk-axis-track dv-w" ref={dyn({ '--dv-w': px(trackW) })}>
              <div className="wk-axis-today">
                <span className="dv-l" ref={dyn({ '--dv-l': px(todayX) })}>Bugün</span>
              </div>
              <div className="wk-axis-months">
                {months.map((m) => (
                  <span key={m.ms} className="wk-month dv-l dv-w" ref={dyn({ '--dv-l': px(m.x), '--dv-w': px(m.width) })}>
                    {m.width >= 90 ? monthFmt.format(m.ms) : ''}
                  </span>
                ))}
              </div>
              <div className="wk-axis-ticks">
                {ticks.map((t) => (
                  <span key={t.ms} className="wk-tick dv-l" ref={dyn({ '--dv-l': px(t.x) })}>
                    {dayFmt.format(t.ms)}
                  </span>
                ))}
              </div>
            </div>
          </div>
          {projects.map((p) => (
            <ProjectLane key={p.id} project={p} showHead={multi} rows={rows.filter((r) => r.projectId === p.id)} range={range} ppd={ppd} trackW={trackW} />
          ))}
        </div>
      </div>
    </>
  )
}

function ProjectLane({ project, showHead, rows, range, ppd, trackW }: { project: Project; showHead: boolean; rows: RoadRow[]; range: ReturnType<typeof roadmapRange>; ppd: number; trackW: number }) {
  if (rows.length === 0) return null
  const ordered = [...rows.filter((r) => r.kind === 'faz').sort((a, b) => a.start.localeCompare(b.start)), ...rows.filter((r) => r.kind === 'cycle').sort((a, b) => a.start.localeCompare(b.start))]
  return (
    <section aria-label={`${project.title} yol haritası`}>
      {showHead && (
        <div className="wk-grow wk-prow">
          <div className="wk-glabel wk-sticky">
            <ProjectBadge short={project.short} color={project.color} name={project.title} />
          </div>
          <div className="wk-track dv-w" ref={dyn({ '--dv-w': px(trackW) })} />
        </div>
      )}
      {ordered.map((r) => {
        const box = barPx(range, r.start, r.end, ppd)
        const inner = `${r.name} · %${r.progress}`
        const fits = labelFits(inner, box.width)
        const label = `${project.short} · ${r.kind === 'faz' ? 'Faz' : 'Cycle'} ${r.name}: ${fullDate(r.start)} – ${fullDate(r.end)}, %${r.progress}, işleri aç`
        return (
          <div className="wk-grow" key={r.id}>
            <div className="wk-glabel sub wk-sticky" title={r.name}>
              {!showHead && <ProjectBadge short={project.short} color={project.color} size="sm" />} {r.kind === 'cycle' ? 'Cycle · ' : ''}
              {r.name} {r.late && <Lozenge tone="err">Gecikti</Lozenge>}
            </div>
            <div className="wk-track dv-w" ref={dyn({ '--dv-w': px(trackW) })}>
              <Link to={r.href} className={`wk-gbar ${r.kind === 'faz' ? 'phase' : 'cycle'}${r.late ? ' late' : ''} dv-l dv-w`} ref={dyn({ '--dv-l': px(box.left), '--dv-w': px(box.width) })} aria-label={label}>
                <i className="wk-fill dv-w" ref={dyn({ '--dv-w': pc(r.progress) })} aria-hidden="true" />
                {fits ? <span className="wk-gtxt">{inner}</span> : null}
              </Link>
              {!fits && (
                <span className="wk-gout dv-l" ref={dyn({ '--dv-l': px(box.left + box.width + 6) })} aria-hidden="true">
                  {inner}
                </span>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}

/* ---------- liste ---------- */

function ListView() {
  const { projects, multi } = useScope()
  const { rows: all } = useRoadRows()
  const navigate = useNavigate()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(DEFAULT_PLAN_SORT)
  const spec: FilterSpec<RoadRow> = {
    search: (r) => r.name,
    facets: { project: (r) => r.projectId, tur: (r) => r.kind, durum: (r) => r.status },
    date: (r) => r.end,
  }
  const projectOf = (id: string) => projects.find((p) => p.id === id)
  const filtered = useMemo(
    () => sortRows(applyFilter(all, filter, spec), sort, { name: (r) => r.name, due: (r) => r.end, created: (r) => r.start, updated: (r) => r.end }),
    [all, filter, sort], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const count = (r: RoadRow) => r.items
  const columns: Column<RoadRow>[] = [
    ...(multi
      ? [{ key: 'project', header: 'Proje', width: 90, sortValue: (r: RoadRow) => projectOf(r.projectId)?.short ?? '', render: (r: RoadRow) => { const p = projectOf(r.projectId); return p ? <ProjectBadge short={p.short} color={p.color} /> : null } } satisfies Column<RoadRow>]
      : []),
    {
      key: 'name',
      header: 'Faz / cycle',
      sortValue: (r) => r.name,
      render: (r) => (
        <Link to={r.href} onClick={(e) => e.stopPropagation()}>
          {r.name}
        </Link>
      ),
    },
    { key: 'kind', header: 'Tür', render: (r) => (r.kind === 'faz' ? 'Faz' : 'Cycle'), hideOnSmall: true },
    { key: 'status', header: 'Durum', render: (r) => <Lozenge tone={r.late ? 'err' : tone(r.status)}>{r.late ? 'Gecikti' : STATUS_LABEL[r.status as keyof typeof STATUS_LABEL] ?? r.status}</Lozenge> },
    { key: 'progress', header: 'İlerleme', sortValue: (r) => r.progress, render: (r) => `%${r.progress}`, hideOnSmall: true },
    { key: 'items', header: 'İş', sortValue: count, render: (r) => count(r), align: 'right', hideOnSmall: true },
    { key: 'created', header: 'Başlangıç', sortValue: (r) => r.start, render: (r) => <RelativeTime value={r.start} />, hideOnSmall: true },
    { key: 'due', header: 'Bitiş', sortValue: (r) => r.end, render: (r) => <RelativeTime value={r.end} /> },
  ]
  return (
    <>
      <FilterBar
        value={filter}
        onChange={setFilter}
        projects={projects}
        searchLabel="Faz ara"
        dateFilter
        facets={[
          { key: 'tur', label: 'Tür', options: [{ value: 'faz', label: 'Faz' }, { value: 'cycle', label: 'Cycle' }] },
          { key: 'durum', label: 'Durum', options: [{ value: 'planned', label: 'Planlandı' }, { value: 'upcoming', label: 'Yaklaşan' }, { value: 'active', label: 'Devam ediyor' }, { value: 'done', label: 'Tamamlandı' }, { value: 'completed', label: 'Tamamlandı (cycle)' }] },
        ]}
        sort={<SortMenu value={sort} onChange={setSort} />}
      />
      <DataTable
        caption="Fazlar ve kilometre taşları"
        columns={columns}
        rows={filtered}
        totalCount={all.length}
        getRowId={(r) => r.id}
        sort={sort}
        onSortChange={(s) => setSort(s)}
        pageSizeKey="plan-faz"
        onRowClick={(r) => navigate(r.href)}
        empty={<EmptyState title="Faz bulunamadı" description="Süzgeçleri gevşetin ya da İşler'de faz açın." />}
      />
    </>
  )
}

/* ---------- müşteri planı ---------- */

const CUSTOMER_STATUS: Record<Task['status'], string> = { todo: 'Planlandı', doing: 'Yapılıyor', review: 'Kontrol ediliyor', done: 'Tamamlandı', blocked: 'Yapılıyor', backlog: 'Planlandı', canceled: 'İptal' }

function CustomerPlan() {
  const { projects, multi } = useScope()
  const phases = useScopedRecords('phases') as Phase[]
  const allTasks = useScopedRecords('issues') as Task[]
  const deliveries = useScopedRecords('deliveries')
  const tasks = allTasks.filter((t) => t.visibility === 'customer')
  const today = todayIso()
  if (phases.length === 0) return <EmptyState title="Müşteri planı henüz yok" description="Faz eklenince müşteri diliyle burada görünür." />
  return (
    <div>
      <PhaseSummary phases={phases} />
      {phases.map((p) => {
        const pr = projects.find((x) => x.id === p.projectId)
        const mine = tasks.filter((t) => t.phaseId === p.id)
        const progress = completion(mine, p.progress)
        const late = isOverdue(p.end, p.status, today)
        const sent = deliveries.filter((d) => d.phaseId === p.id && d.status === 'delivered')
        return (
          <Card key={p.id} className="wk-phase">
            <h3>
              {multi && pr && <ProjectBadge short={pr.short} color={pr.color} />}
              {p.title}
              <Lozenge tone={p.status === 'done' ? 'done' : p.status === 'active' ? 'prog' : 'def'}>{p.status === 'done' ? 'Tamamlandı' : p.status === 'active' ? 'Yapılıyor' : 'Planlandı'}</Lozenge>
              {late && <Lozenge tone="err">Gecikti</Lozenge>}
            </h3>
            <p className="wk-note u-margin-0">
              {p.customerSummary} · {fullDate(p.start)} – {fullDate(p.end)}
            </p>
            <div className={`wk-prog${late ? ' late' : ''}`} role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.title} ilerleme`}>
              <i className="dv-w" ref={dyn({ '--dv-w': pc(progress) })} />
            </div>
            {mine.length > 0 && (
              <ul className="wk-ul" aria-label={`${p.title} işleri`}>
                {mine.map((t) => (
                  <li key={t.id}>
                    <Link to={`/isler/${t.id}`}>{t.title}</Link>
                    <Lozenge tone={t.status === 'done' ? 'done' : t.status === 'todo' ? 'def' : 'prog'}>{CUSTOMER_STATUS[t.status]}</Lozenge>
                  </li>
                ))}
              </ul>
            )}
            {sent.length > 0 && <p className="wk-note">Teslim edilenler: {sent.map((d) => d.title).join(', ')}</p>}
          </Card>
        )
      })}
    </div>
  )
}
