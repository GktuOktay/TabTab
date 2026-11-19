import { useMemo, useState } from 'react'
import { CsvExportButton, DataTable, Drawer, EmptyState, FilterBar, Lozenge, PageHeader, RelativeTime, SortMenu, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type CsvColumn, type FacetDef, type FilterSpec } from '../../ui'
import { SavedViewsMenu } from '../views/SavedViewsMenu'
import type { Risk } from '@tabtab/domain'
import { riskLevel } from './mocks'
import './dashboard.css'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { ProjectDot } from './parts'

const STATUS = { open: 'Açık', mitigating: 'Önlem sürüyor', accepted: 'Kabul edildi', closed: 'Kapandı' } as const
const TONE = { Yüksek: 'err', Orta: 'warn', Düşük: 'def' } as const
const SPEC: FilterSpec<Risk> = { search: (r) => `${r.key} ${r.title} ${r.mitigation}`, facets: { status: (r) => r.status, level: (r) => riskLevel(r), project: (r) => r.projectId }, date: (r) => r.createdAt }
const ACC = { updated: (r: Risk) => r.updatedAt, created: (r: Risk) => r.createdAt, due: () => undefined, priority: (r: Risk) => r.probability * r.impact, name: (r: Risk) => r.title }
const FACETS: FacetDef[] = [
  { key: 'status', label: 'Durum', options: Object.entries(STATUS).map(([value, label]) => ({ value, label })) },
  { key: 'level', label: 'Seviye', options: ['Yüksek', 'Orta', 'Düşük'].map((v) => ({ value: v, label: v })) },
]

export function RisksPage() {
  const { multi, projects } = useScope()
  const all = useScopedRecords('risks')
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort()
  const [open, setOpen] = useState<string | null>(null)
  const rows = useMemo(() => sortRows(applyFilter(all, filter, SPEC), sort, ACC), [all, filter, sort])
  const sel = all.find((r) => r.id === open) ?? null
  const csvColumns: CsvColumn<Risk>[] = [
    { header: 'No', value: (r) => r.key },
    { header: 'Risk', value: (r) => r.title },
    { header: 'Seviye', value: (r) => riskLevel(r) },
    { header: 'Olasılık', value: (r) => r.probability },
    { header: 'Etki', value: (r) => r.impact },
    { header: 'Durum', value: (r) => STATUS[r.status] },
    { header: 'Önlem', value: (r) => r.mitigation },
    { header: 'Güncellenme', value: (r) => r.updatedAt },
  ]
  const cols: Column<Risk>[] = [
    ...(multi ? [{ key: 'project', header: 'Proje', sortValue: (r: Risk) => r.projectId, render: (r: Risk) => <ProjectDot projectId={r.projectId} /> }] : []),
    { key: 'k', header: 'No', sortValue: (r) => r.key, render: (r) => r.key },
    { key: 'name', header: 'Risk', sortValue: (r) => r.title, render: (r) => r.title },
    { key: 'priority', header: 'Seviye', sortValue: (r) => r.probability * r.impact, render: (r) => <Lozenge tone={TONE[riskLevel(r)]}>{riskLevel(r)}</Lozenge> },
    { key: 'pe', header: 'Olasılık × etki', hideOnSmall: true, sortValue: (r) => r.probability * r.impact, render: (r) => `${r.probability} × ${r.impact}` },
    { key: 's', header: 'Durum', hideOnSmall: true, sortValue: (r) => r.status, render: (r) => STATUS[r.status] },
    { key: 'updated', header: 'Güncellenme', hideOnSmall: true, sortValue: (r) => r.updatedAt, render: (r) => <RelativeTime value={r.updatedAt} /> },
  ]
  return (
    <>
      <PageHeader title="Riskler" description="Olasılık ve etkiye göre; satıra tıklayınca ayrıntı açılır." />
      <FilterBar value={filter} onChange={setFilter} facets={FACETS} projects={projects} dateFilter searchLabel="Risklerde ara" sort={<SortMenu value={sort} onChange={setSort} />} />
      <div className="list-tools">
        <SavedViewsMenu list="riskler" />
        <CsvExportButton filename="riskler" columns={csvColumns} rows={rows} />
      </div>
      <div className="dash-grid dash-2 u-margin-top-12_grid-template-columns-minmax-0-3fr-minmax-0-2fr">
        <DataTable caption="Riskler" columns={cols} rows={rows} getRowId={(r) => r.id} totalCount={all.length} sort={sort} onSortChange={(s) => setSort(s)} pageSizeKey="riskler" onRowClick={(r) => setOpen(r.id)} empty={<EmptyState title="Risk yok" description="Süzgeci temizleyin ya da kapsamdaki projelerde risk kaydı bulunmuyor (müşteri görünümünde riskler gizlidir)." />} />
        <div>
          <h2 className="dash-sec u-margin-top-0">Olasılık × etki matrisi</h2>
          <div className="dash-matrix" role="group" aria-label="Olasılık ve etki matrisi">
            {[5, 4, 3, 2, 1].map((p) => (
              <div key={p} className="u-display-contents">
                <span className="lab">O{p}</span>
                {[1, 2, 3, 4, 5].map((i) => {
                  const here = rows.filter((r) => r.probability === p && r.impact === i)
                  const v = p * i
                  return (
                    <div key={i} className={`cell ${v >= 15 ? 'h' : v >= 8 ? 'm' : 'l'}`}>
                      {here.map((r) => <button key={r.id} aria-label={`${r.key} ${r.title} ayrıntısı`} onClick={() => setOpen(r.id)}>{r.key.replace('RİSK-', 'R')}</button>)}
                    </div>
                  )
                })}
              </div>
            ))}
            <span />
            {[1, 2, 3, 4, 5].map((i) => <span key={i} className="lab">E{i}</span>)}
          </div>
          <p className="subtle m">O = olasılık, E = etki (1-5).</p>
        </div>
      </div>
      <Drawer open={!!sel} onClose={() => setOpen(null)} title={sel ? `${sel.key} · ${sel.title}` : 'Risk'}>
        {sel && (
          <dl className="dash-dl">
            {multi && (<><dt>Proje</dt><dd><ProjectDot projectId={sel.projectId} name /></dd></>)}
            <dt>Seviye</dt><dd><Lozenge tone={TONE[riskLevel(sel)]}>{riskLevel(sel)}</Lozenge> ({sel.probability} × {sel.impact})</dd>
            <dt>Durum</dt><dd>{STATUS[sel.status]}</dd>
            <dt>Önlem</dt><dd>{sel.mitigation}</dd>
            <dt>Sahip</dt><dd>{sel.ownerId ?? 'Atanmadı'}</dd>
            <dt>Güncellenme</dt><dd><RelativeTime value={sel.updatedAt} /></dd>
          </dl>
        )}
      </Drawer>
    </>
  )
}
