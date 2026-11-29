import { Link, useNavigate } from 'react-router-dom'
import { FileSignature } from 'lucide-react'
import type { Spec } from '@tabtab/domain'
import { useScope, useScopedTo } from '../../mocks/scope'
import { DataTable, EmptyState, FilterBar, Lozenge, PageHeader, RelativeTime, SortMenu, useUrlFilter, useUrlSort, type Column } from '../../ui'
import { onlySortable } from '../../data/serverFilter'
import { DATA_SOURCE } from '../../repo'
import { SPEC_STATUS } from './mocks'
import { ExternalSignedBadge } from './externalSigned'
import { projectColumn, SPEC_SORT, sortKeys } from './scoped'
import { SPEC_SERVER_SORT, useSpecRows } from './rows'
import './specs.css'
import { PageGuideButton } from '../tour/PageGuideButton'

const gateSummary = (s: Spec) => {
  const need = s.gates.filter((g) => g.status !== 'na')
  return `${need.filter((g) => g.status === 'passed').length}/${need.length} kapı`
}

export function SpecsListPage() {
  const navigate = useNavigate()
  const to = useScopedTo()
  const { projects, multi } = useScope()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, sortKeys(SPEC_SORT, ['project', 'status', 'lane', 'open']))
  const data = useSpecRows(filter, sort)
  const rows = data.rows
  const all = data.all ?? []
  const http = DATA_SOURCE === 'http'
  const href = (s: Spec) => to(`/specler/${s.id}`)

  const columns: Column<Spec>[] = [
    {
      key: 'name',
      header: 'Spec',
      sortValue: (s) => s.title,
      render: (s) => (
        <Link to={href(s)} onClick={(e) => e.stopPropagation()} className="u-font-weight-500">
          <span className="subtlest">{s.key}</span> · {s.title}
        </Link>
      ),
    },
    ...projectColumn<Spec>(projects, multi),
    { key: 'status', header: 'Durum', sortValue: (s) => s.status, render: (s) => <><Lozenge tone={SPEC_STATUS[s.status].tone}>{SPEC_STATUS[s.status].label}</Lozenge>{s.externalSigned && <> <ExternalSignedBadge spec={s} /></>}</> },
    { key: 'version', header: 'Sürüm', render: (s) => `v${s.version}`, hideOnSmall: true },
    { key: 'lane', header: 'Hat', sortValue: (s) => s.lane, render: (s) => `Lane ${s.lane}`, hideOnSmall: true },
    { key: 'gates', header: 'Kapılar', render: gateSummary, hideOnSmall: true },
    { key: 'open', header: 'Açık bulgu', sortValue: (s) => s.findings.filter((f) => f.open).length, render: (s) => s.findings.filter((f) => f.open).length || '–', align: 'right', hideOnSmall: true },
    { key: 'signed', header: 'İmza', sortValue: (s) => s.signature?.at ?? '', render: (s) => (s.signature ? <RelativeTime value={s.signature.at} /> : '–'), hideOnSmall: true },
    { key: 'updated', header: 'Güncellenme', sortValue: (s) => s.updatedAt, render: (s) => <RelativeTime value={s.updatedAt} /> },
  ]

  return (
    <>
      <PageHeader meta={<PageGuideButton id="specler" />}
        title="Spec'ler"
        description="Taslak, kapı incelemeleri, imza bekliyor, imzalandı. İmza yalnız bu ekrandan, oturumlu süper admin tarafından atılır."
      />
      <FilterBar
        value={filter}
        onChange={setFilter}
        searchLabel="Spec ara"
        dateFilter
        projects={projects}
        sort={<SortMenu value={sort} onChange={setSort} options={SPEC_SORT} />}
        quick={[{ key: 'imza', label: 'İmza bekleyen' }, { key: 'bulgu', label: 'Açık bulgulu' }]}
        facets={[
          { key: 'durum', label: 'Durum', options: Object.entries(SPEC_STATUS).map(([value, v]) => ({ value, label: v.label, count: http ? undefined : all.filter((s) => s.status === value).length })) },
          { key: 'lane', label: 'Hat', options: ['1', '2', '3'].map((v) => ({ value: v, label: `Lane ${v}`, count: http ? undefined : all.filter((s) => String(s.lane) === v).length })) },
        ]}
      />
      <div className="u-margin-top-16">
        <DataTable
          caption="Spec'ler"
          columns={http ? onlySortable(columns, SPEC_SERVER_SORT) : columns}
          rows={rows}
          totalCount={http ? data.total : undefined}
          serverSort={http}
          loading={data.status === 'loading' && rows.length === 0}
          error={data.status === 'error' ? data.error : undefined}
          fetching={data.fetching}
          hasMore={data.hasMore}
          onLoadMore={data.loadMore}
          getRowId={(s) => s.id}
          sort={sort}
          onSortChange={setSort}
          pageSizeKey="specler"
          onRowClick={(s) => navigate(href(s))}
          empty={<EmptyState icon={FileSignature} title="Spec yok" description="Soru cevaplanıp karar verilince business-analyst spec taslağı açar." />}
        />
      </div>
    </>
  )
}
