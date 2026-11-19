import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCheck, FileBarChart, HelpCircle, ListPlus } from 'lucide-react'
import { useActions, useAgentList, useCustomerView, useQuickRequest } from '../../data'
import { GenerateDigestButton } from '../digest/GenerateDigestButton'
import { planDates, useHttpPlanRows, type PlanListRows } from '../../data/planRows'
import { csv, onlySortable, sortParam, type Params } from '../../data/serverFilter'
import { DATA_SOURCE } from '../../repo'
import { useScope, useScopedRecords } from '../../mocks/scope'
import type { Report } from '@tabtab/domain'
import { applyFilter, Button, DataTable, Drawer, EmptyState, FilterBar, Lozenge, Menu, PageHeader, RelativeTime, sortRows, SortMenu, useUrlFilter, useUrlSort, type Column, type FilterSpec, type FilterState, type SortState } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { mdToHtml } from './md'
import './specs.css'
import { projectColumn, REPORT_SORT, reportAccessors, sortKeys } from './scoped'

const SPEC: FilterSpec<Report> = {
  search: (r) => `${r.key} ${r.title} ${r.body}`,
  facets: { yazar: (r) => r.authorId, project: (r) => r.projectId },
  date: (r) => r.createdAt,
  quick: {},
}

const REPORT_SERVER_SORT = ['updated', 'created', 'name']

export function reportParams(f: FilterState, sort: SortState | null, scope: readonly string[], unreadOnly: boolean, digestOnly = false): Params {
  const projects = f.facets.project?.length ? f.facets.project : [...scope]
  return { project: csv(projects), 'f.q': f.q.trim() || undefined, 'f.author': csv(f.facets.yazar), 'f.status': unreadOnly ? 'unread' : undefined, 'f.kind': digestOnly ? 'haftalik_ozet' : undefined, ...planDates(f), sort: sortParam(sort, { updated: 'updated', created: 'created', name: 'title' }) }
}

function useMockReportRows(f: FilterState, sort: SortState, unreadOnly: boolean, digestOnly: boolean): PlanListRows<Report> {
  const all = useScopedRecords('reports')
  const rows = useMemo(() => sortRows(applyFilter(all, f, SPEC).filter((r) => (!unreadOnly || r.status !== 'read') && (!digestOnly || r.kind === 'haftalik_ozet')), sort, reportAccessors), [all, f, unreadOnly, digestOnly, sort])
  return { rows, total: rows.length, all, status: 'ready', fetching: false, hasMore: false, loadMore: () => undefined }
}
function useHttpReportRows(f: FilterState, sort: SortState, unreadOnly: boolean, digestOnly: boolean): PlanListRows<Report> {
  const { scope } = useScope()
  const params = useMemo(() => reportParams(f, sort, scope, unreadOnly, digestOnly), [f, sort, scope, unreadOnly, digestOnly])
  return useHttpPlanRows('reports', params) as PlanListRows<Report>
}
const useReportRows: (f: FilterState, sort: SortState, unreadOnly: boolean, digestOnly: boolean) => PlanListRows<Report> = DATA_SOURCE === 'http' ? useHttpReportRows : useMockReportRows

export function ReportsPage() {
  const [params, setParams] = useSearchParams()
  const { projects, multi } = useScope()
  const [sort, setSort] = useUrlSort(undefined, sortKeys(REPORT_SORT, ['author', 'status', 'project']))
  const actions = useActions()
  const createQuick = useQuickRequest()
  const [filter, setFilter] = useUrlFilter()
  const [unreadOnly, setUnreadOnly] = useState(false)
  const navigate = useNavigate()
  const customerView = useCustomerView()
  // Haftalık özet süzgeci adreste durur (Pano kartı ve bildirim bağlantısı `?k=haftalik` ile gelir).
  const digestOnly = params.get('k') === 'haftalik'
  const setDigestOnly = (on: boolean) =>
    setParams((p) => {
      const n = new URLSearchParams(p)
      if (on) n.set('k', 'haftalik')
      else n.delete('k')
      return n
    })

  const isRead = (r: Report) => r.status === 'read'
  const data = useReportRows(filter, sort, unreadOnly, digestOnly)
  const rows = data.rows
  const http = DATA_SOURCE === 'http'
  const agents = useAgentList()
  const openId = params.get('r')
  const open = rows.find((r) => r.id === openId) ?? null
  const setOpen = (id: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p)
      if (id) n.set('r', id)
      else n.delete('r')
      return n
    })

  const spawn = (r: Report, what: 'soru' | 'iş') => {
    createQuick?.({ text: `[${what === 'soru' ? 'Soru' : 'İş'}] ${r.key} raporundan: ${r.title}`, projectId: r.projectId, lane: 'auto' })
    pushFlag({ channel: 'basari', title: what === 'soru' ? 'Soru açma isteği gönderildi' : 'İş açma isteği gönderildi', description: `${r.key} bağlam olarak eklendi.` })
  }

  const columns: Column<Report>[] = [
    {
      key: 'name',
      header: 'Rapor',
      sortValue: (r) => r.title,
      render: (r) => (
        <span className={isRead(r) ? undefined : 'rp-unread'}>
          {!isRead(r) && <span className="sr-only">Okunmadı: </span>}
          {r.title}
        </span>
      ),
    },
    ...projectColumn<Report>(projects, multi),
    { key: 'author', header: 'Yazan', sortValue: (r) => r.authorId, render: (r) => r.authorId, hideOnSmall: true },
    { key: 'status', header: 'Durum', sortValue: (r) => (isRead(r) ? 1 : 0), render: (r) => <Lozenge tone={isRead(r) ? 'def' : 'q'}>{isRead(r) ? 'Okundu' : 'Okunmadı'}</Lozenge> },
    { key: 'created', header: 'Yayın', sortValue: (r) => r.createdAt, render: (r) => <RelativeTime value={r.createdAt} /> },
  ]

  // http: tüm raporlar çekilmez; yazar listesi ajan hesaplarından (+ CEO).
  const authors = http ? ['ceo', ...agents.map((a) => a.id)] : [...new Set((data.all ?? rows).map((r) => r.authorId))]

  return (
    <>
      <PageHeader
        title="Raporlar"
        description="Ajanların düzenli ve olay raporları, haftalık CEO özeti. Okuyunca işaretleyin; gerekirse bundan soru ya da iş açın."
        actions={http && !customerView ? <GenerateDigestButton /> : undefined}
      />
      <FilterBar
        value={filter}
        onChange={setFilter}
        searchLabel="Rapor ara"
        dateFilter
        projects={projects}
        sort={<SortMenu value={sort} onChange={setSort} options={REPORT_SORT} />}
        facets={[{ key: 'yazar', label: 'Yazan', options: authors.map((a) => ({ value: a, label: a })) }]}
      />
      <div className="u-margin-12-0">
        <Button size="sm" selected={unreadOnly} aria-pressed={unreadOnly} onClick={() => setUnreadOnly((v) => !v)}>Yalnız okunmamışlar</Button>
        <Button size="sm" selected={digestOnly} aria-pressed={digestOnly} onClick={() => setDigestOnly(!digestOnly)}>Haftalık özet</Button>
      </div>
      <DataTable
        caption="Raporlar"
        columns={http ? onlySortable(columns, REPORT_SERVER_SORT) : columns}
        rows={rows}
        totalCount={http ? data.total : undefined}
        serverSort={http}
        loading={data.status === 'loading' && rows.length === 0}
        error={data.status === 'error' ? data.error : undefined}
        fetching={data.fetching}
        hasMore={data.hasMore}
        onLoadMore={data.loadMore}
        getRowId={(r) => r.id}
        sort={sort}
        onSortChange={setSort}
        pageSizeKey="raporlar"
        onRowClick={(r) => (r.kind === 'haftalik_ozet' ? navigate(`/raporlar/haftalik/${r.id}`) : setOpen(r.id))}
        empty={<EmptyState icon={FileBarChart} title="Rapor yok" description="Ajanlar rapor yazınca burada görünür." />}
      />
      <Drawer
        open={!!open}
        onClose={() => setOpen(null)}
        title={open?.title ?? 'Rapor'}
        width={560}
        actions={
          open && createQuick && (
            <Menu
              label="Bundan aç"
              trigger={(p) => <Button {...p} size="sm"><ListPlus size={16} strokeWidth={1.75} aria-hidden="true" /> Bundan aç</Button>}
              items={[
                { id: 'q', label: 'Soru aç', icon: HelpCircle, onSelect: () => spawn(open, 'soru') },
                { id: 'w', label: 'İş aç', icon: ListPlus, onSelect: () => spawn(open, 'iş') },
              ]}
            />
          )
        }
      >
        {open && (
          <div className="rp-read">
            <div className="rp-meta">
              <span>{open.key}</span>
              <span>{open.authorId}</span>
              <span><RelativeTime value={open.createdAt} /></span>
              <Lozenge tone={isRead(open) ? 'def' : 'q'}>{isRead(open) ? 'Okundu' : 'Okunmadı'}</Lozenge>
            </div>
            <div className="sp-prose u-padding-right-0" dangerouslySetInnerHTML={{ __html: mdToHtml(open.body) }} />
            {open.attachments.length > 0 && (
              <>
                <h2>Ekler</h2>
                <ul>{open.attachments.map((a) => <li key={a}>{a}</li>)}</ul>
              </>
            )}
            <div className="u-margin-top-16">
              <Button variant="primary" disabled={isRead(open)} onClick={() => { void actions.markReportRead(open.id).then((r) => { if (r.ok) pushFlag({ channel: 'basari', title: 'Okundu olarak işaretlendi', description: open.title }) }) }}>
                <CheckCheck size={16} strokeWidth={1.75} aria-hidden="true" /> {isRead(open) ? 'Okundu' : 'Okudum'}
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </>
  )
}
