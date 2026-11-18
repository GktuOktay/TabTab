import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCheck, FileBarChart, HelpCircle, ListPlus } from 'lucide-react'
import { useActions, useQuickRequest } from '../../data'
import { useScope, useScopedRecords } from '../../mocks/scope'
import type { Report } from '@tabtab/domain'
import { applyFilter, Button, DataTable, Drawer, EmptyState, FilterBar, Lozenge, Menu, PageHeader, RelativeTime, sortRows, SortMenu, useUrlFilter, useUrlSort, type Column, type FilterSpec } from '../../ui'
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

export function ReportsPage() {
  const [params, setParams] = useSearchParams()
  const { projects, multi } = useScope()
  const all = useScopedRecords('reports')
  const [sort, setSort] = useUrlSort(undefined, sortKeys(REPORT_SORT, ['author', 'status', 'project']))
  const actions = useActions()
  const createQuick = useQuickRequest()
  const [filter, setFilter] = useUrlFilter()
  const [unreadOnly, setUnreadOnly] = useState(false)

  const isRead = (r: Report) => r.status === 'read'
  const rows = useMemo(() => sortRows(applyFilter(all, filter, SPEC).filter((r) => !unreadOnly || r.status !== 'read'), sort, reportAccessors), [all, filter, unreadOnly, sort])
  const openId = params.get('r')
  const open = all.find((r) => r.id === openId) ?? null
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

  const authors = [...new Set(all.map((r) => r.authorId))]

  return (
    <>
      <PageHeader
        title="Raporlar"
        description="Ajanların düzenli ve olay raporları. Okuyunca işaretleyin; gerekirse bundan soru ya da iş açın."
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
      </div>
      <DataTable
        caption="Raporlar"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        sort={sort}
        onSortChange={setSort}
        pageSizeKey="raporlar"
        onRowClick={(r) => setOpen(r.id)}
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
