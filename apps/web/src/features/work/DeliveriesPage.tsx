import { useMemo, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { Link } from 'react-router-dom'
import { CsvExportButton, DataTable, Drawer, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, RelativeTime, Segmented, SortMenu, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type CsvColumn, type FilterSpec, type SortOption, type SortState } from '../../ui'
import { SavedViewsMenu } from '../views/SavedViewsMenu'
import { useCustomerView, useGit, useIssues, useSource } from '../../data'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { pullRequestOfDelivery } from '../../mocks/selectors'
import type { Delivery } from '@tabtab/domain'
import './work.css'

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

export function DeliveriesPage() {
  const { projects, multi } = useScope()
  const customerView = useCustomerView()
  const rows = useScopedRecords('deliveries') as Delivery[]
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(DELIVERY_SORT, DELIVERY_SORT_OPTIONS.map((o) => o.key))
  const [open, setOpen] = useState<string | null>(null)
  const filtered = useMemo(
    () => sortRows(applyFilter(rows, filter, SPEC), sort, { due: (d) => d.updatedAt, created: (d) => d.createdAt, name: (d) => d.title }),
    [rows, filter, sort],
  )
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
      <PageHeader crumbs={[{ label: 'Müşteri' }, { label: 'Teslimler' }]} title="Teslimler" description="PR, CI sonucu, sürüm notu ve kanıt ekleri." />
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
      <div className="list-tools">
        <SavedViewsMenu list="teslimler" />
        <CsvExportButton filename="teslimler" columns={csvColumns} rows={filtered} />
      </div>
      <DataTable caption="Teslimler" columns={cols} rows={filtered} totalCount={rows.length} getRowId={(d) => d.id} sort={sort} onSortChange={(x) => setSort(x)} pageSizeKey="teslimler" onRowClick={(d) => setOpen(d.id)} empty={<EmptyState title="Teslim bulunamadı" description="İşler tamamlanınca teslimler burada listelenir." />} />
      <DeliveryDrawer id={open} onClose={() => setOpen(null)} />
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

function DeliveryDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const deliveries = useSource('deliveries')
  const d = deliveries.find((x) => x.id === id)
  const reqs = useSource('requirements')
  const reports = useSource('reports')
  const customerView = useCustomerView()
  const issues = useIssues().data
  const [kind, setKind] = useState<'musteri' | 'teknik'>('musteri')
  if (!d) return null
  const view = customerView ? 'musteri' : kind
  const vis = (t: { visibility: string; archived: boolean }) => !t.archived && (!customerView || t.visibility === 'customer')
  const explicit = issues.filter((t) => vis(t) && t.refs.some((r) => r.kind === 'delivery' && r.id === d.id) || d.links.from.includes(t.id) || d.links.to.includes(t.id))
  const linked = explicit.length ? explicit : issues.filter((t) => vis(t) && t.projectId === d.projectId && d.phaseId && t.phaseId === d.phaseId && t.status === 'done')
  const customerNotes = reqs.filter((r) => r.deliveryId === d.id).map((r) => r.title)
  const evidence = reports.filter((r) => r.projectId === d.projectId && r.phaseId === d.phaseId).flatMap((r) => r.attachments)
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
