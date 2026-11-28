import { useMemo, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { Link } from 'react-router-dom'
import { CsvExportButton, DataTable, Drawer, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, RelativeTime, Segmented, SortMenu, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type CsvColumn, type FilterSpec, type SortOption, type SortState, type FilterState } from '../../ui'
import { SavedViewsMenu } from '../views/SavedViewsMenu'
import { useCustomerView, useDeliveryContext, useGit, useIssues, useSource } from '../../data'
import { useHttpPlanRows, type PlanListRows } from '../../data/planRows'
import { csv, onlySortable, sortParam, type Params } from '../../data/serverFilter'
import { DATA_SOURCE } from '../../repo'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { pullRequestOfDelivery } from '../../mocks/selectors'
import type { Delivery } from '@tabtab/domain'
import { MiniDonut, StackedBar } from '../../ui/charts'
import './work.css'
import { PageGuideButton } from '../tour/PageGuideButton'

const DELIVERY_SORT: SortState = { key: 'due', dir: 'desc' }
const DELIVERY_SORT_OPTIONS: SortOption[] = [
  { key: 'due', label: 'Teslim tarihi' },
  { key: 'created', label: 'Oluşturma' },
  { key: 'name', label: 'Ad' },
]

const STATUS: Record<Delivery['status'], string> = { planned: 'Planlandı', in_review: 'İncelemede', delivered: 'Teslim edildi', failed: 'Başarısız' }
const CI: Record<Delivery['ci'], string> = { passed: 'Geçti', failed: 'Kaldı', running: 'Çalışıyor', none: 'Yok' }
const ciTone = (c: Delivery['ci']) => (c === 'passed' ? 'done' : c === 'failed' ? 'err' : c === 'running' ? 'prog' : 'def')

const SPEC: FilterSpec<Delivery> = {
  search: (d) => `${d.key} ${d.title} ${d.version} ${d.pr ?? ''}`,
  facets: { project: (d) => d.projectId, durum: (d) => d.status, ci: (d) => d.ci },
  date: (d) => d.updatedAt,
}

const DELIVERY_SERVER_SORT = ['due', 'created', 'name']

export function deliveryParams(f: FilterState, sort: SortState | null, scope: readonly string[], customerView: boolean): Params | null {
  const st = (f.facets.durum ?? []).filter((s) => s in STATUS)
  const ci = customerView ? [] : (f.facets.ci ?? []).filter((s) => s in CI)
  if (((f.facets.durum ?? []).length && !st.length) || (!customerView && (f.facets.ci ?? []).length && !ci.length)) return null
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  return { project: csv(projects), 'f.q': f.q.trim() || undefined, 'f.status': csv(st), 'f.ci': csv(ci), sort: sortParam(sort, { due: 'updated', created: 'created', name: 'title' }) }
}

function useMockDeliveryRows(f: FilterState, sort: SortState): PlanListRows<Delivery> {
  const all = useScopedRecords('deliveries') as Delivery[]
  const rows = useMemo(() => sortRows(applyFilter(all, f, SPEC), sort, { due: (d) => d.updatedAt, created: (d) => d.createdAt, name: (d) => d.title }), [all, f, sort])
  return { rows, total: rows.length, all, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
}
function useHttpDeliveryRows(f: FilterState, sort: SortState): PlanListRows<Delivery> {
  const { scope } = useScope()
  const cv = useCustomerView()
  const params = useMemo(() => deliveryParams(f, sort, scope, cv), [f, sort, scope, cv])
  return useHttpPlanRows('deliveries', params) as PlanListRows<Delivery>
}
const useDeliveryRows: (f: FilterState, sort: SortState) => PlanListRows<Delivery> = DATA_SOURCE === 'http' ? useHttpDeliveryRows : useMockDeliveryRows

export function DeliveriesPage() {
  const { projects, multi } = useScope()
  const customerView = useCustomerView()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(DELIVERY_SORT, DELIVERY_SORT_OPTIONS.map((o) => o.key))
  const [open, setOpen] = useState<string | null>(null)
  const data = useDeliveryRows(filter, sort)
  const filtered = data.rows
  const http = DATA_SOURCE === 'http'
  const csvColumns: CsvColumn<Delivery>[] = [
    { header: 'Teslim', value: (d) => `${d.key} · ${d.title}` },
    { header: 'Sürüm', value: (d) => d.version },
    { header: 'PR', value: (d) => d.pr ?? '' },
    ...(customerView ? [] : [{ header: 'CI', value: (d: Delivery) => CI[d.ci] }]),
    { header: 'Durum', value: (d: Delivery) => STATUS[d.status] },
    { header: 'Teslim tarihi', value: (d: Delivery) => d.updatedAt },
  ]
  const cols: Column<Delivery>[] = [
    ...(multi
      ? [{ key: 'project', header: 'Proje', width: 90, sortValue: (d: Delivery) => projects.find((p) => p.id === d.projectId)?.short ?? '', render: (d: Delivery) => { const p = projects.find((x) => x.id === d.projectId); return p ? <ProjectBadge short={p.short} color={p.color} /> : null } } satisfies Column<Delivery>]
      : []),
    { key: 'name', header: 'Teslim', render: (d) => `${d.key} · ${d.title}`, sortValue: (d) => d.title },
    { key: 'version', header: 'Sürüm', render: (d) => d.version, hideOnSmall: true },
    { key: 'pr', header: 'PR', render: (d) => <PrLink d={d} />, hideOnSmall: true },
    { key: 'ci', header: 'CI', render: (d) => <Lozenge tone={ciTone(d.ci)}>{CI[d.ci]}</Lozenge>, sortValue: (d) => d.ci },
    { key: 'status', header: 'Durum', render: (d) => <Lozenge tone={d.status === 'delivered' ? 'done' : d.status === 'failed' ? 'err' : 'def'}>{STATUS[d.status]}</Lozenge>, sortValue: (d) => d.status },
    { key: 'due', header: 'Teslim tarihi', render: (d) => <RelativeTime value={d.updatedAt} />, sortValue: (d) => d.updatedAt },
  ]
  return (
    <>
      <PageHeader meta={<PageGuideButton id="teslimler" />} crumbs={[{ label: 'Müşteri' }, { label: 'Teslimler' }]} title="Teslimler" description="PR, CI sonucu, sürüm notu ve kanıt ekleri." />
      <FilterBar
        value={filter}
        onChange={setFilter}
        searchLabel="Teslim ara"
        projects={projects}
        sort={<SortMenu value={sort} onChange={setSort} options={DELIVERY_SORT_OPTIONS} />}
        facets={[
          { key: 'durum', label: 'Durum', options: (Object.keys(STATUS) as Delivery['status'][]).map((v) => ({ value: v, label: STATUS[v] })) },
          ...(customerView ? [] : [{ key: 'ci', label: 'CI', options: (Object.keys(CI) as Delivery['ci'][]).map((v) => ({ value: v, label: CI[v] })) }]),
        ]}
      />
      {filtered.length > 0 && (
        <div className="wk-viz">
          <div className="wk-viz-bar">
            <StackedBar
              label="Teslim durumları"
              segments={[
                { label: 'Teslim edildi', value: filtered.filter((d) => d.status === 'delivered').length, tone: 'success' },
                { label: 'İncelemede', value: filtered.filter((d) => d.status === 'in_review').length, tone: 'info' },
                { label: 'Planlandı', value: filtered.filter((d) => d.status === 'planned').length, tone: 'neutral' },
                { label: 'Başarısız', value: filtered.filter((d) => d.status === 'failed').length, tone: 'danger' },
              ]}
            />
          </div>
          {!customerView && (
            <MiniDonut
              label="CI sonuçları"
              caption="CI"
              size={64}
              stroke={9}
              segments={[
                { label: 'Geçti', value: filtered.filter((d) => d.ci === 'passed').length, tone: 'success' },
                { label: 'Kaldı', value: filtered.filter((d) => d.ci === 'failed').length, tone: 'danger' },
                { label: 'Çalışıyor', value: filtered.filter((d) => d.ci === 'running').length, tone: 'info' },
                { label: 'Yok', value: filtered.filter((d) => d.ci === 'none').length, tone: 'neutral' },
              ]}
            />
          )}
        </div>
      )}
      <div className="list-tools">
        <SavedViewsMenu list="teslimler" />
        <CsvExportButton filename="teslimler" columns={csvColumns} rows={filtered} />
      </div>
      <DataTable caption="Teslimler" columns={http ? onlySortable(cols, DELIVERY_SERVER_SORT) : cols} rows={filtered} totalCount={http ? data.total : (data.all ?? filtered).length} serverSort={http} loading={data.status === 'loading' && filtered.length === 0} error={data.status === 'error' ? data.error : undefined} fetching={data.fetching} hasMore={data.hasMore} onLoadMore={data.loadMore} getRowId={(d) => d.id} sort={sort} onSortChange={(x) => setSort(x)} pageSizeKey="teslimler" onRowClick={(d) => setOpen(d.id)} empty={<EmptyState title="Teslim bulunamadı" description="İşler tamamlanınca teslimler burada listelenir." />} />
      <DeliveryDrawer d={filtered.find((x) => x.id === open) ?? null} onClose={() => setOpen(null)} />
    </>
  )
}

/** Teslimin PR numarası: depodaki PR kaydı varsa oraya bağlanır (müşteri görünümünde düz metin). */
function PrLink({ d }: { d: Delivery }) {
  const { pullRequests: prs, repositories: repos } = useGit()
  const customerView = useCustomerView()
  if (!d.pr) return <>—</>
  const pr = pullRequestOfDelivery(prs, repos, d)
  if (!pr || customerView) return <>{d.pr}</>
  return (
    <a href={pr.url} target="_blank" rel="noreferrer noopener" aria-label={`Pull request ${d.pr}: ${pr.title}`} onClick={(e) => e.stopPropagation()}>
      {d.pr}
    </a>
  )
}

type DrawerData = { linked: Array<{ id: string; key: string; title: string }>; customerNotes: string[]; evidence: string[] }

/** mock: tüm iş/ister/rapor listelerinden; http: tek istek (`GET /deliveries/{id}/context`, sunucuda süzülür). */
function useMockDrawerData(d: Delivery | null): DrawerData {
  const reqs = useSource('requirements')
  const reports = useSource('reports')
  const customerView = useCustomerView()
  const issues = useIssues().data
  if (!d) return { linked: [], customerNotes: [], evidence: [] }
  const vis = (t: { visibility: string; archived: boolean }) => !t.archived && (!customerView || t.visibility === 'customer')
  const explicit = issues.filter((t) => vis(t) && t.refs.some((r) => r.kind === 'delivery' && r.id === d.id) || d.links.from.includes(t.id) || d.links.to.includes(t.id))
  const linked = explicit.length ? explicit : issues.filter((t) => vis(t) && t.projectId === d.projectId && d.phaseId && t.phaseId === d.phaseId && t.status === 'done')
  return { linked, customerNotes: reqs.filter((r) => r.deliveryId === d.id).map((r) => r.title), evidence: reports.filter((r) => r.projectId === d.projectId && r.phaseId === d.phaseId).flatMap((r) => r.attachments) }
}
function useHttpDrawerData(d: Delivery | null): DrawerData {
  const c = useDeliveryContext(d?.id ?? null).data
  return { linked: c?.issues ?? [], customerNotes: c?.requirements ?? [], evidence: c?.evidence ?? [] }
}
const useDrawerData: (d: Delivery | null) => DrawerData = DATA_SOURCE === 'http' ? useHttpDrawerData : useMockDrawerData

function DeliveryDrawer({ d, onClose }: { d: Delivery | null; onClose: () => void }) {
  const customerView = useCustomerView()
  const { linked, customerNotes, evidence } = useDrawerData(d)
  const [kind, setKind] = useState<'musteri' | 'teknik'>('musteri')
  if (!d) return null
  const view = customerView ? 'musteri' : kind
  return (
    <Drawer open onClose={onClose} title={`${d.key} · ${d.title}`} width={480}>
      <dl className="wk-dl">
        <dt>Sürüm</dt>
        <dd>{d.version}</dd>
        {!customerView && (
          <>
            <dt>PR</dt>
            <dd>{d.pr ? <PrLink d={d} /> : 'Yok'}</dd>
            <dt>CI</dt>
            <dd>
              <Lozenge tone={ciTone(d.ci)}>{CI[d.ci]}</Lozenge>
            </dd>
            <dt>Repo</dt>
            <dd>{d.repo}</dd>
          </>
        )}
        <dt>Durum</dt>
        <dd>{STATUS[d.status]}</dd>
      </dl>
      <div className="wk-sec">Bağlı işler</div>
      {linked.length === 0 ? (
        <p className="wk-note">Bu teslime bağlı iş yok.</p>
      ) : (
        <ul className="wk-sub">
          {linked.map((t) => (
            <li key={t.id}>
              <Link to={`/isler/${t.id}`}>
                {t.key} · {t.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="wk-sec">Sürüm notu</div>
      {!customerView && <Segmented aria-label="Sürüm notu türü" value={kind} onChange={setKind} options={[{ value: 'musteri', label: 'Müşteri' }, { value: 'teknik', label: 'Teknik' }]} />}
      <div className="u-margin-top-8">
        {view === 'teknik' ? (
          <pre className="wk-notes">{d.releaseNotes}</pre>
        ) : customerNotes.length > 0 ? (
          <ul className="wk-sub">
            {customerNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : (
          <p className="wk-note">Bu sürümde müşteriye görünen değişiklik yok.</p>
        )}
      </div>
      {!customerView && (
        <>
          <div className="wk-sec">Kanıt ekleri</div>
          {evidence.length === 0 ? (
            <p className="wk-note">Kanıt eki yok.</p>
          ) : (
            <ul className="wk-sub">
              {evidence.map((e) => (
                <li key={e}>
                  <Paperclip size={14} strokeWidth={1.75} aria-hidden="true" /> {e}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Drawer>
  )
}
