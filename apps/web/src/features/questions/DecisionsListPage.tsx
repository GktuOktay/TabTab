import { Link, useNavigate } from 'react-router-dom'
import { CsvExportButton, DataTable, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, RelativeTime, SortMenu, useUrlFilter, useUrlSort, type Column, type CsvColumn, buttonClass } from '../../ui'
import { SavedViewsMenu } from '../views/SavedViewsMenu'
import { useScope, useScopedTo } from '../../mocks/scope'
import { useCustomerView, useQuestions } from '../../data'
import { onlySortable } from '../../data/serverFilter'
import { DATA_SOURCE } from '../../repo'
import type { Decision } from '@tabtab/domain'
import { DECISION_SORT, SORT_KEYS, useCarrySearch } from './hooks'
import { RECORD_SERVER_SORT, useDecisionRows } from './rows'
import { DECISION_KIND, DECISION_STATUS, keyNumber } from './labels'
import './questions.css'
import { PageGuideButton } from '../tour/PageGuideButton'

const NO_ROWS: Decision[] = []

export function DecisionsListPage() {
  const navigate = useNavigate()
  const search = useCarrySearch()
  const scopedTo = useScopedTo()
  const { projects, multi } = useScope()
  const http = DATA_SOURCE === 'http'
  // http: kaynak soru anahtarı kararın kendisinden gelir (`sourceQuestionKey`); tüm sorular çekilmez.
  const questions = useQuestions(!http).data
  const customerView = useCustomerView()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, SORT_KEYS)
  const projectOf = (id: string) => projects.find((p) => p.id === id)
  const data = useDecisionRows(filter, sort)
  const rows = data.rows
  const all = data.all ?? NO_ROWS
  const count = (f: (d: Decision) => string) => (v: string) => (http ? undefined : all.filter((d) => f(d) === v).length)
  const byStatus = count((d) => d.status)
  const byKind = count((d) => d.kind)
  const csvColumns: CsvColumn<Decision>[] = [
    { header: 'No', value: (d) => d.key },
    { header: 'Karar', value: (d) => d.title },
    { header: 'Durum', value: (d) => DECISION_STATUS[d.status].label },
    ...(customerView ? [] : [{ header: 'Tür', value: (d: Decision) => DECISION_KIND[d.kind] }]),
    { header: 'Kaynak soru', value: (d: Decision) => questions.find((x) => x.id === d.sourceQuestionId)?.key ?? '' },
    { header: 'Karar tarihi', value: (d: Decision) => d.createdAt },
    { header: 'Güncellenme', value: (d: Decision) => d.updatedAt },
  ]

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
    ...(customerView || http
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
        const qKey = d.sourceQuestionKey ?? questions.find((x) => x.id === d.sourceQuestionId)?.key
        return d.sourceQuestionId && qKey ? (
          <Link to={scopedTo(`/sorular/${d.sourceQuestionId}`)} onClick={(e) => e.stopPropagation()}>
            {qKey}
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
      <PageHeader meta={<PageGuideButton id="kararlar" />} crumbs={[{ label: 'Kararlar' }]} title="Kararlar" description="Karar Kaydı yalnız eklenir; yerini alan karar eskisine bağlanır, eskisi silinmez." actions={<Link className={buttonClass({ variant: 'link' })} to="/kararlar/zaman">Zaman çizelgesi</Link>} />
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
          ...(customerView || http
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
      <div className="list-tools">
        <SavedViewsMenu list="kararlar" />
        <CsvExportButton filename="kararlar" columns={csvColumns} rows={rows} />
      </div>
      <DataTable
        caption="Kararlar"
        columns={http ? onlySortable(columns, RECORD_SERVER_SORT) : columns}
        rows={rows}
        totalCount={http ? data.total : all.length}
        serverSort={http}
        loading={data.status === 'loading' && rows.length === 0}
        error={data.status === 'error' ? data.error : undefined}
        fetching={data.fetching}
        hasMore={data.hasMore}
        onLoadMore={data.loadMore}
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
