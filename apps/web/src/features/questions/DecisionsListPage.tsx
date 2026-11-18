import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { DataTable, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, RelativeTime, SortMenu, applyFilter, useUrlFilter, useUrlSort, type Column } from '../../ui'
import { useScope, useScopedRecords, useScopedTo } from '../../mocks/scope'
import { useStore } from '../../mocks/store'
import type { Decision } from '../../mocks/types'
import { DECISION_SORT, DECISION_SPEC, SORT_KEYS, useCarrySearch } from './hooks'
import { DECISION_KIND, DECISION_STATUS, keyNumber } from './labels'
import './questions.css'

export function DecisionsListPage() {
  const navigate = useNavigate()
  const search = useCarrySearch()
  const scopedTo = useScopedTo()
  const { projects, multi } = useScope()
  const all = useScopedRecords('decisions') as Decision[]
  const questions = useStore((s) => s.questions)
  const customerView = useStore((s) => s.customerView)
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, SORT_KEYS)
  const projectOf = (id: string) => projects.find((p) => p.id === id)
  const rows = useMemo(() => applyFilter(all, filter, DECISION_SPEC), [all, filter])
  const count = (f: (d: Decision) => string) => (v: string) => all.filter((d) => f(d) === v).length
  const byStatus = count((d) => d.status)
  const byKind = count((d) => d.kind)

  const columns: Column<Decision>[] = [
    {
      key: 'key',
      header: 'No',
      width: 90,
      sortValue: (d) => keyNumber(d.key),
      render: (d) => <span className="mono">{d.key}</span>,
    },
    ...(multi
      ? [
          {
            key: 'project',
            header: 'Proje',
            width: 70,
            sortValue: (d: Decision) => projectOf(d.projectId)?.short ?? '',
            render: (d: Decision) => {
              const p = projectOf(d.projectId)
              return p ? <ProjectBadge short={p.short} color={p.color} title={p.title} /> : '—'
            },
          } as Column<Decision>,
        ]
      : []),
    {
      key: 'name',
      header: 'Karar',
      sortValue: (d) => d.title,
      render: (d) => <span className="qa-title">{d.title}</span>,
    },
    {
      key: 'status',
      header: 'Durum',
      sortValue: (d) => DECISION_STATUS[d.status].label,
      render: (d) => <Lozenge tone={DECISION_STATUS[d.status].tone}>{DECISION_STATUS[d.status].label}</Lozenge>,
    },
    ...(customerView
      ? []
      : [
          {
            key: 'kind',
            header: 'Tür',
            hideOnSmall: true,
            sortValue: (d: Decision) => d.kind,
            render: (d: Decision) => DECISION_KIND[d.kind],
          } as Column<Decision>,
        ]),
    {
      key: 'source',
      header: 'Kaynak soru',
      hideOnSmall: true,
      render: (d) => {
        const q = questions.find((x) => x.id === d.sourceQuestionId)
        return q ? (
          <Link to={scopedTo(`/sorular/${q.id}`)} onClick={(e) => e.stopPropagation()}>
            {q.key}
          </Link>
        ) : (
          '—'
        )
      },
    },
    {
      key: 'created',
      header: 'Karar tarihi',
      align: 'right',
      hideOnSmall: true,
      sortValue: (d) => d.createdAt,
      render: (d) => <RelativeTime value={d.createdAt} />,
    },
    {
      key: 'updated',
      header: 'Güncellenme',
      align: 'right',
      sortValue: (d) => d.updatedAt,
      render: (d) => <RelativeTime value={d.updatedAt} />,
    },
  ]

  return (
    <>
      <PageHeader crumbs={[{ label: 'Kararlar' }]} title="Kararlar" description="Karar Kaydı yalnız eklenir; yerini alan karar eskisine bağlanır, eskisi silinmez." />
      <FilterBar
        value={filter}
        onChange={setFilter}
        searchLabel="Kararlarda ara"
        projects={projects}
        sort={<SortMenu value={sort} onChange={setSort} options={DECISION_SORT} />}
        facets={[
          {
            key: 'status',
            label: 'Durum',
            options: (Object.keys(DECISION_STATUS) as Decision['status'][]).map((v) => ({
              value: v,
              label: DECISION_STATUS[v].label,
              count: byStatus(v),
            })),
          },
          ...(customerView
            ? []
            : [
                {
                  key: 'kind',
                  label: 'Tür',
                  options: (Object.keys(DECISION_KIND) as Decision['kind'][]).map((v) => ({
                    value: v,
                    label: DECISION_KIND[v],
                    count: byKind(v),
                  })),
                },
              ]),
        ]}
        dateFilter
        advancedFields={[
          { key: 'title', label: 'Başlık' },
          { key: 'key', label: 'No' },
        ]}
      />
      <DataTable
        caption="Kararlar"
        columns={columns}
        rows={rows}
        totalCount={all.length}
        getRowId={(d) => d.id}
        sort={sort}
        onSortChange={setSort}
        pageSizeKey="kararlar"
        onRowClick={(d) => navigate(`/kararlar/${d.id}${search}`)}
        empty={<EmptyState title="Karar yok" description="Cevapladığınız bir soruyu karara dönüştürünce burada görünür." />}
      />
    </>
  )
}
