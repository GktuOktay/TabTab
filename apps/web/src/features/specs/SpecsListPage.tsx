import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FileSignature } from 'lucide-react'
import type { Spec } from '@tabtab/domain'
import { useScope, useScopedRecords, useScopedTo } from '../../mocks/scope'
import { applyFilter, DataTable, EmptyState, FilterBar, Lozenge, PageHeader, RelativeTime, sortRows, SortMenu, useUrlFilter, useUrlSort, type Column, type FilterSpec } from '../../ui'
import { SPEC_STATUS } from './mocks'
import { projectColumn, SPEC_SORT, sortKeys, specAccessors } from './scoped'
import './specs.css'

const SPEC: FilterSpec<Spec> = {
  search: (s) => `${s.key} ${s.title}`,
  facets: { durum: (s) => s.status, lane: (s) => String(s.lane), project: (s) => s.projectId },
  date: (s) => s.updatedAt,
  quick: { imza: (s) => s.status === 'awaiting_signature', bulgu: (s) => s.findings.some((f) => f.open) },
}

const gateSummary = (s: Spec) => {
  const need = s.gates.filter((g) => g.status !== 'na')
  return `${need.filter((g) => g.status === 'passed').length}/${need.length} kapı`
}

export function SpecsListPage() {
  const navigate = useNavigate()
  const to = useScopedTo()
  const { projects, multi } = useScope()
  const all = useScopedRecords('specs')
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, sortKeys(SPEC_SORT, ['project', 'status', 'lane', 'open']))
  const rows = useMemo(() => sortRows(applyFilter(all, filter, SPEC), sort, specAccessors), [all, filter, sort])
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
    { key: 'status', header: 'Durum', sortValue: (s) => s.status, render: (s) => <Lozenge tone={SPEC_STATUS[s.status].tone}>{SPEC_STATUS[s.status].label}</Lozenge> },
    { key: 'version', header: 'Sürüm', render: (s) => `v${s.version}`, hideOnSmall: true },
    { key: 'lane', header: 'Hat', sortValue: (s) => s.lane, render: (s) => `Lane ${s.lane}`, hideOnSmall: true },
    { key: 'gates', header: 'Kapılar', render: gateSummary, hideOnSmall: true },
    { key: 'open', header: 'Açık bulgu', sortValue: (s) => s.findings.filter((f) => f.open).length, render: (s) => s.findings.filter((f) => f.open).length || '–', align: 'right', hideOnSmall: true },
    { key: 'signed', header: 'İmza', sortValue: (s) => s.signature?.at ?? '', render: (s) => (s.signature ? <RelativeTime value={s.signature.at} /> : '–'), hideOnSmall: true },
    { key: 'updated', header: 'Güncellenme', sortValue: (s) => s.updatedAt, render: (s) => <RelativeTime value={s.updatedAt} /> },
  ]

  return (
    <>
      <PageHeader
        title="Spec'ler"
        description="Taslak, kapı incelemeleri, imza bekliyor, imzalandı. İmza yalnız bu ekrandan, passkey ile atılır."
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
          { key: 'durum', label: 'Durum', options: Object.entries(SPEC_STATUS).map(([value, v]) => ({ value, label: v.label, count: all.filter((s) => s.status === value).length })) },
          { key: 'lane', label: 'Hat', options: ['1', '2', '3'].map((v) => ({ value: v, label: `Lane ${v}`, count: all.filter((s) => String(s.lane) === v).length })) },
        ]}
      />
      <div className="u-margin-top-16">
        <DataTable
          caption="Spec'ler"
          columns={columns}
          rows={rows}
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
