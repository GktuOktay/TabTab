import { useMemo } from 'react'
import { useAudit, useAuditVerify } from '../../data'
import type { AuditEvent } from '@tabtab/domain'
import { applyFilter, DataTable, FilterBar, Lozenge, SortMenu, sortRows, useUrlFilter, useUrlSort, type Column, type FacetDef, type FilterSpec } from '../../ui'
import type { SortOption } from '../../ui'
import { fullDate } from '../../mocks/format'

const AUDIT_SORT: SortOption[] = [
  { key: 'at', label: 'Zaman' },
  { key: 'actor', label: 'Aktör' },
  { key: 'action', label: 'Eylem' },
  { key: 'result', label: 'Sonuç' },
]
const ACC = {
  at: (e: AuditEvent) => e.at,
  actor: (e: AuditEvent) => e.actor,
  action: (e: AuditEvent) => e.action,
  result: (e: AuditEvent) => e.result,
}
const SPEC: FilterSpec<AuditEvent> = {
  search: (e) => `${e.actor} ${e.action} ${e.recordType} ${e.recordId} ${e.summary}`,
  facets: { actor: (e) => e.actor, action: (e) => e.action, result: (e) => e.result },
  date: (e) => e.at,
}
const DEFAULT = { key: 'at', dir: 'desc' } as const

/** Ayarlar > Denetim: genel denetim kaydı (salt okunur; eklenir, değiştirilmez, silinmez). */
export function AuditTab() {
  const audit = useAudit().data
  const verify = useAuditVerify().data
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort({ ...DEFAULT }, AUDIT_SORT.map((o) => o.key))
  const facets = useMemo<FacetDef[]>(() => {
    const uniq = (f: (e: AuditEvent) => string) => [...new Set(audit.map(f))].sort((a, b) => a.localeCompare(b, 'tr')).map((value) => ({ value }))
    return [
      { key: 'actor', label: 'Aktör', options: uniq((e) => e.actor) },
      { key: 'action', label: 'Eylem', options: uniq((e) => e.action) },
      { key: 'result', label: 'Sonuç', options: [{ value: 'başarılı' }, { value: 'reddedildi' }] },
    ]
  }, [audit])
  const rows = useMemo(() => sortRows(applyFilter(audit, filter, SPEC), sort, ACC), [audit, filter, sort])
  const cols: Column<AuditEvent>[] = [
    { key: 'at', header: 'Zaman', sortValue: (e) => e.at, render: (e) => fullDate(e.at) },
    { key: 'actor', header: 'Aktör', sortValue: (e) => e.actor, render: (e) => e.actor },
    { key: 'action', header: 'Eylem', sortValue: (e) => e.action, render: (e) => e.action },
    { key: 'rec', header: 'Kayıt', render: (e) => `${e.recordType} · ${e.recordId}` },
    { key: 'summary', header: 'Özet', hideOnSmall: true, render: (e) => (e.before !== null || e.after !== null ? `${e.summary} (${e.before ?? '—'} → ${e.after ?? '—'})` : e.summary) },
    { key: 'result', header: 'Sonuç', sortValue: (e) => e.result, render: (e) => <Lozenge tone={e.result === 'başarılı' ? 'done' : 'err'}>{e.result}</Lozenge> },
  ]
  return (
    <>
      <p className="subtle">Her CEO ve ajan eylemi burada kayıtlıdır; kayıtlar yalnız eklenir, değiştirilemez ve silinemez.</p>
      <p className={verify.ok ? 'subtle' : 'dash-warn'} role="status">
        {verify.ok ? `Zincir doğrulandı (${verify.checked} kayıt).` : `Zincir uyuşmazlığı: ${verify.brokenAtSeq ? `#${verify.brokenAtSeq} kaydında` : 'tespit edildi'}.`}
      </p>
      <FilterBar value={filter} onChange={setFilter} facets={facets} dateFilter searchLabel="Denetim kaydında ara" sort={<SortMenu value={sort} onChange={setSort} options={AUDIT_SORT} />} />
      <div className="u-margin-top-8">
        <DataTable
          caption="Denetim kaydı"
          columns={cols}
          rows={rows}
          getRowId={(e) => e.id}
          totalCount={audit.length}
          sort={sort}
          onSortChange={(s) => setSort(s)}
          pageSizeKey="denetim"
          empty={<p className="subtle u-padding-16">Kayıt yok.</p>}
        />
      </div>
    </>
  )
}
