import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, DataTable, EmptyState, FilterBar, Lozenge, PageHeader, RelativeTime, SortMenu, TabPanel, Tabs, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type FacetDef, type FilterSpec } from '../../ui'
import { useStore } from '../../mocks/store'
import { useScope } from '../../mocks/scope'
import type { AppNotification } from '@tabtab/domain'
import { useDashData } from './mocks'
import { NotificationPrefs } from './settings'
import { ProjectDot } from './parts'
import './dashboard.css'

const KIND = { soru: 'Soru', onay: 'Onay', bildirim: 'Bildirim' } as const
const TONE = { soru: 'q', onay: 'warn', bildirim: 'prog' } as const
const SPEC: FilterSpec<AppNotification> = {
  search: (n) => `${n.title} ${n.meta}`,
  facets: { kind: (n) => n.kind, read: (n) => (n.read ? 'read' : 'unread'), project: (n) => n.projectId },
  date: (n) => n.createdAt,
  quick: { urgent: (n) => n.urgent },
}
const ACC = { updated: (n: AppNotification) => n.createdAt, created: (n: AppNotification) => n.createdAt, due: () => undefined, priority: (n: AppNotification) => (n.urgent ? 1 : 0), name: (n: AppNotification) => n.title }

export function NotificationsPage() {
  const d = useDashData()
  const nav = useNavigate()
  const markRead = useStore((s) => s.markNotificationRead)
  const markAll = useStore((s) => s.markAllNotificationsRead)
  const { projects, multi } = useScope()
  const [tab, setTab] = useState('liste')
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort()
  const rows = useMemo(() => sortRows(applyFilter(d.notifications, filter, SPEC), sort, ACC), [d.notifications, filter, sort])
  const facets: FacetDef[] = [
    { key: 'kind', label: 'Tür', options: Object.entries(KIND).map(([value, label]) => ({ value, label })) },
    { key: 'read', label: 'Durum', options: [{ value: 'unread', label: 'Okunmamış' }, { value: 'read', label: 'Okunmuş' }] },
  ]
  const cols: Column<AppNotification>[] = [
    ...(multi ? [{ key: 'project', header: 'Proje', sortValue: (n: AppNotification) => n.projectId, render: (n: AppNotification) => <ProjectDot projectId={n.projectId} /> }] : []),
    { key: 'k', header: 'Tür', sortValue: (n) => n.kind, render: (n) => <Lozenge tone={TONE[n.kind]}>{KIND[n.kind]}</Lozenge> },
    { key: 'name', header: 'Bildirim', sortValue: (n) => n.title, render: (n) => <span className={n.read ? 'u-font-weight-400' : 'u-font-weight-600'}>{n.urgent && <Lozenge tone="err">Acil</Lozenge>} <Link to={n.to} onClick={() => markRead(n.id)}>{n.title}</Link><div className="m subtle">{n.meta}</div></span> },
    { key: 'updated', header: 'Zaman', hideOnSmall: true, sortValue: (n) => n.createdAt, render: (n) => <RelativeTime value={n.createdAt} /> },
    { key: 'r', header: '', render: (n) => (n.read ? <span className="subtle m">Okundu</span> : <Button size="sm" variant="subtle" aria-label={`${n.title} okundu işaretle`} onClick={() => markRead(n.id)}>Okundu</Button>) },
  ]
  return (
    <>
      <PageHeader title="Bildirimler" description="Sorular, onaylar ve bilgi mesajları ayrı durur." actions={tab === 'liste' ? <Button onClick={markAll}>Tümünü okundu say</Button> : undefined} />
      <Tabs aria-label="Bildirim bölümleri" idPrefix="bld" value={tab} onChange={setTab} items={[{ id: 'liste', label: 'Liste', count: d.notifications.filter((n) => !n.read).length, countTone: 'e' }, { id: 'ayar', label: 'Ayarlar' }]} />
      <TabPanel idPrefix="bld" id="liste" value={tab}>
        <div className="u-margin-top-12">
          <FilterBar value={filter} onChange={setFilter} facets={facets} projects={projects} quick={[{ key: 'urgent', label: 'Acil' }]} dateFilter searchLabel="Bildirimlerde ara" sort={<SortMenu value={sort} onChange={setSort} />} />
          <div className="u-margin-top-8">
            <DataTable caption="Bildirimler" columns={cols} rows={rows} getRowId={(n) => n.id} totalCount={d.notifications.length} sort={sort} onSortChange={(s) => setSort(s)} pageSizeKey="bildirimler" onRowClick={(n) => { markRead(n.id); nav(n.to) }} empty={<EmptyState title="Bildirim yok" description="Süzgeci değiştirin; yeni bildirimler burada görünür." />} />
          </div>
        </div>
      </TabPanel>
      <TabPanel idPrefix="bld" id="ayar" value={tab}><div className="u-margin-top-12"><NotificationPrefs /></div></TabPanel>
    </>
  )
}
