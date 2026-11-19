import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { CsvExportButton, DataTable, Drawer, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, RelativeTime, SortMenu, applyFilter, useUrlFilter, useUrlSort, type Column, type CsvColumn, type FilterSpec } from '../../ui'
import { SavedViewsMenu } from '../views/SavedViewsMenu'
import { ChatWithClaudeButton } from '../chatdock/RecordChat'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { usePlanRecords } from '../../data'
import type { Requirement } from '@tabtab/domain'
import { REQUIREMENT_SORT, SORT_KEYS } from './hooks'
import { REQUIREMENT_STATUS, keyNumber } from './labels'
import './questions.css'

export function RequirementsPage() {
  const { projects, multi } = useScope()
  const all = useScopedRecords('requirements') as Requirement[]
  const goals = usePlanRecords('goals')
  const deliveries = usePlanRecords('deliveries')
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, SORT_KEYS)
  const projectOf = (id: string) => projects.find((p) => p.id === id)
  const [openId, setOpenId] = useState<string | null>(null)

  const goalOf = (r: Requirement) => goals.find((g) => g.id === r.goalId)
  const deliveryOf = (r: Requirement) => deliveries.find((d) => d.id === r.deliveryId)
  const spec: FilterSpec<Requirement> = useMemo(
    () => ({
      search: (r) => `${r.key} ${r.title}`,
      facets: { status: (r) => r.status, project: (r) => r.projectId },
      date: (r) => r.createdAt,
      fields: { title: (r) => r.title, key: (r) => r.key },
    }),
    [],
  )
  const rows = useMemo(() => applyFilter(all, filter, spec), [all, filter, spec])
  const open = all.find((r) => r.id === openId) ?? null
  const csvColumns: CsvColumn<Requirement>[] = [
    { header: 'No', value: (r) => r.key },
    { header: 'İster', value: (r) => r.title },
    { header: 'Durum', value: (r) => REQUIREMENT_STATUS[r.status].label },
    { header: 'Hedef', value: (r) => goalOf(r)?.title ?? '' },
    { header: 'Teslim', value: (r) => deliveryOf(r)?.key ?? '' },
    { header: 'Oluşturma', value: (r) => r.createdAt },
    { header: 'Güncellenme', value: (r) => r.updatedAt },
  ]

  const columns: Column<Requirement>[] = [
    {
      key: 'key',
      header: 'No',
      width: 90,
      sortValue: (r) => keyNumber(r.key),
      render: (r) => <span className="mono">{r.key}</span>,
    },
    ...(multi
      ? [
          {
            key: 'project',
            header: 'Proje',
            width: 70,
            sortValue: (r: Requirement) => projectOf(r.projectId)?.short ?? '',
            render: (r: Requirement) => {
              const p = projectOf(r.projectId)
              return p ? <ProjectBadge short={p.short} color={p.color} title={p.title} /> : '—'
            },
          } as Column<Requirement>,
        ]
      : []),
    {
      key: 'name',
      header: 'İster',
      sortValue: (r) => r.title,
      render: (r) => <span className="qa-title">{r.title}</span>,
    },
    {
      key: 'status',
      header: 'Durum',
      sortValue: (r) => REQUIREMENT_STATUS[r.status].label,
      render: (r) => <Lozenge tone={REQUIREMENT_STATUS[r.status].tone}>{REQUIREMENT_STATUS[r.status].label}</Lozenge>,
    },
    {
      key: 'goal',
      header: 'Hedef',
      hideOnSmall: true,
      sortValue: (r) => goalOf(r)?.title ?? '',
      render: (r) => goalOf(r)?.title ?? '—',
    },
    {
      key: 'delivery',
      header: 'Teslim',
      hideOnSmall: true,
      sortValue: (r) => deliveryOf(r)?.key ?? '',
      render: (r) => deliveryOf(r)?.key ?? '—',
    },
    {
      key: 'created',
      header: 'Oluşturma',
      align: 'right',
      hideOnSmall: true,
      sortValue: (r) => r.createdAt,
      render: (r) => <RelativeTime value={r.createdAt} />,
    },
    {
      key: 'updated',
      header: 'Güncellenme',
      align: 'right',
      sortValue: (r) => r.updatedAt,
      render: (r) => <RelativeTime value={r.updatedAt} />,
    },
  ]

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Müşteri isterleri' }]}
        title="Müşteri isterleri"
        description="Her istek için durum, bağlı hedef ve hangi teslimde olduğu. Satıra tıklayınca kabul ölçütleri açılır."
      />
      <FilterBar
        value={filter}
        onChange={setFilter}
        searchLabel="İsterlerde ara"
        projects={projects}
        sort={<SortMenu value={sort} onChange={setSort} options={REQUIREMENT_SORT} />}
        facets={[
          {
            key: 'status',
            label: 'Durum',
            options: (Object.keys(REQUIREMENT_STATUS) as Requirement['status'][]).map((v) => ({
              value: v,
              label: REQUIREMENT_STATUS[v].label,
              count: all.filter((r) => r.status === v).length,
            })),
          },
        ]}
        dateFilter
      />
      <div className="list-tools">
        <SavedViewsMenu list="isterler" />
        <CsvExportButton filename="isterler" columns={csvColumns} rows={rows} />
      </div>
      <DataTable
        caption="Müşteri isterleri"
        columns={columns}
        rows={rows}
        totalCount={all.length}
        getRowId={(r) => r.id}
        sort={sort}
        onSortChange={setSort}
        pageSizeKey="isterler"
        onRowClick={(r) => setOpenId(r.id)}
        empty={<EmptyState title="İster yok" description="Müşteri bir istek ilettiğinde burada görünür." />}
      />
      <Drawer open={!!open} onClose={() => setOpenId(null)} title={open ? `${open.key} · kabul ölçütleri` : 'Kabul ölçütleri'}>
        {open && (
          <div className="qa-req">
            <h3>{open.title}</h3>
            <ChatWithClaudeButton recordType="requirement" recordId={open.id} onOpened={() => setOpenId(null)} />
            <p>
              <Lozenge tone={REQUIREMENT_STATUS[open.status].tone}>{REQUIREMENT_STATUS[open.status].label}</Lozenge>
            </p>
            <dl className="qa-dl">
              <dt>Bağlı hedef</dt>
              <dd>{goalOf(open) ? <Link to={`/projeler/${open.projectId}?t=amac`}>{goalOf(open)!.title}</Link> : '—'}</dd>
              <dt>Teslim</dt>
              <dd>
                {deliveryOf(open) ? (
                  <Link to={`/teslimler?p=${open.projectId}`}>
                    {deliveryOf(open)!.key} · {deliveryOf(open)!.title}
                  </Link>
                ) : (
                  'Henüz teslim edilmedi'
                )}
              </dd>
              <dt>İsteyen</dt>
              <dd>{open.requestedBy === 'ceo' ? 'Müşteri' : open.requestedBy}</dd>
            </dl>
            <h4>Kabul ölçütleri</h4>
            <ul className="qa-accept">
              {open.acceptance.map((a) => (
                <li key={a}>
                  <Check size={14} strokeWidth={1.75} aria-hidden="true" className={open.status === 'delivered' ? 'ok' : 'todo'} /> {a}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Drawer>
    </>
  )
}
