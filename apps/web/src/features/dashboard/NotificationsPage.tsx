import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, DataTable, EmptyState, FilterBar, Lozenge, PageHeader, RelativeTime, SortMenu, TabPanel, Tabs, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type FacetDef, type FilterSpec } from '../../ui'
import { useActions, useCounts, useExpectations, useQuestions } from '../../data'
import { useScope } from '../../mocks/scope'
import type { AppNotification, Expectation, NotificationAction, Question } from '@tabtab/domain'
import { useDashData } from './mocks'
import { useServerList } from '../../data'
import { DATA_SOURCE } from '../../repo'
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
/** Sunucu `actions` göndermediyse (mock) açık soru/beklenenden türetir. Onay için yalnız "aç": panelden asla onay verilmez. */
function actionsFor(n: AppNotification, questions: Question[], expectations: Expectation[]): NotificationAction[] {
  if (n.actions) return n.actions
  const open: NotificationAction = { type: 'open', to: n.to }
  const q = n.kind === 'soru' && n.recordId ? questions.find((x) => x.id === n.recordId && x.status === 'open') : undefined
  if (q) return [{ type: 'answer', questionId: q.id, options: q.options.slice(0, 6).map((o) => ({ id: o.id, label: o.label })) }, open]
  const e = n.recordId ? expectations.find((x) => x.id === n.recordId && x.status === 'open') : undefined
  return e ? [{ type: 'complete', expectationId: e.id }, open] : [open]
}

/** F-120: bildirimden doğrudan eylem. Soruda şık seç, beklenende tamam; onayda yalnız ekranı aç (otomatik onay yok). */
function NotificationActions({ n, actions }: { n: AppNotification; actions: NotificationAction[] }) {
  const { answerQuestion, completeExpectation, markNotificationRead } = useActions()
  const done = async (r: Promise<{ ok: boolean }>) => {
    if ((await r).ok) void markNotificationRead(n.id)
  }
  return (
    <span className="u-display-flex_gap-8_align-items-center_flex-wrap-wrap" data-testid="notif-actions" onClick={(e) => e.stopPropagation()}>
      {actions.map((a) => {
        if (a.type === 'answer') return a.options.map((o) => <Button key={o.id} size="sm" variant="subtle" aria-label={`${n.title}: ${o.label} şıkkını seç`} onClick={() => void done(answerQuestion(a.questionId, { optionId: o.id }))}>{o.label}</Button>)
        if (a.type === 'complete') return <Button key="c" size="sm" variant="subtle" aria-label={`${n.title}: tamamlandı`} onClick={() => void done(completeExpectation(a.expectationId, ''))}>Tamam</Button>
        return <Link key="o" to={a.to} onClick={() => void markNotificationRead(n.id)}>{n.kind === 'onay' ? 'Onayı aç' : 'Aç'}</Link>
      })}
    </span>
  )
}

/** Bildirim listesi: mock tüm pano verisinden (müşteri görünümü kuralı kayıt kimlikleriyle); http yalnız bildirimlerden (sunucu görünürlüğü süzer). */
function useMockNotificationData(): { notifications: AppNotification[] } {
  return useDashData()
}
type NotificationData = { notifications: AppNotification[]; unread: number; hasMore: boolean; loadMore: () => void; fetching: boolean; error?: string }
const NO_MORE = { hasMore: false, loadMore: () => undefined, fetching: false }
/** Tek sayfa (100) + "Daha fazla yükle": tam liste çekilmez (REQ-13). */
function useHttpNotificationData(): NotificationData {
  const { ids } = useScope()
  const l = useServerList('notifications', {}, { pageSize: 100 })
  const counts = useCounts()
  const notifications = useMemo(() => l.rows.filter((n) => ids.includes(n.projectId)), [l.rows, ids])
  // Okunmamış sayısı yüklenen sayfadan değil sunucu sayacından (`/counters`, kapsama uyar).
  return { notifications, unread: counts.notifications, hasMore: l.hasMore, loadMore: l.loadMore, fetching: l.fetching, ...(l.error ? { error: l.error } : {}) }
}
function useMockNotificationPage(): NotificationData {
  const d = useMockNotificationData()
  return { ...d, unread: d.notifications.filter((n) => !n.read).length, ...NO_MORE }
}
const useNotificationData: () => NotificationData = DATA_SOURCE === 'http' ? useHttpNotificationData : useMockNotificationPage

const ACC = { updated: (n: AppNotification) => n.createdAt, created: (n: AppNotification) => n.createdAt, due: () => undefined, priority: (n: AppNotification) => (n.urgent ? 1 : 0), name: (n: AppNotification) => n.title }

export function NotificationsPage() {
  const d = useNotificationData()
  // Sunucu bildirimle birlikte `actions` gönderir: http'de tüm sorular/beklenenler çekilmez (WP-18). Mock türetir.
  const http = DATA_SOURCE === 'http'
  const questions = useQuestions(!http).data
  const expectations = useExpectations(!http).data
  const nav = useNavigate()
  const { markNotificationRead: markRead, markAllNotificationsRead: markAll } = useActions()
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
    { key: 'name', header: 'Bildirim', sortValue: (n) => n.title, render: (n) => <span className={n.read ? 'u-font-weight-400' : 'u-font-weight-600'}>{n.urgent && <Lozenge tone="err">Acil</Lozenge>} <Link to={n.to} onClick={() => void markRead(n.id)}>{n.title}</Link><div className="m subtle">{n.meta}</div>{!n.read && <NotificationActions n={n} actions={actionsFor(n, questions, expectations)} />}</span> },
    { key: 'updated', header: 'Zaman', hideOnSmall: true, sortValue: (n) => n.createdAt, render: (n) => <RelativeTime value={n.createdAt} /> },
    { key: 'r', header: '', render: (n) => (n.read ? <span className="subtle m">Okundu</span> : <Button size="sm" variant="subtle" aria-label={`${n.title} okundu işaretle`} onClick={() => void markRead(n.id)}>Okundu</Button>) },
  ]
  return (
    <>
      <PageHeader title="Bildirimler" description="Sorular, onaylar ve bilgi mesajları ayrı durur." actions={tab === 'liste' ? <Button onClick={() => void markAll()}>Tümünü okundu say</Button> : undefined} />
      <Tabs aria-label="Bildirim bölümleri" idPrefix="bld" value={tab} onChange={setTab} items={[{ id: 'liste', label: 'Liste', count: d.unread, countTone: 'e' }, { id: 'ayar', label: 'Ayarlar' }]} />
      <TabPanel idPrefix="bld" id="liste" value={tab}>
        <div className="u-margin-top-12">
          <FilterBar value={filter} onChange={setFilter} facets={facets} projects={projects} quick={[{ key: 'urgent', label: 'Acil' }]} dateFilter searchLabel="Bildirimlerde ara" sort={<SortMenu value={sort} onChange={setSort} />} />
          <div className="u-margin-top-8">
            <DataTable caption="Bildirimler" columns={cols} rows={rows} getRowId={(n) => n.id} totalCount={d.notifications.length} sort={sort} onSortChange={(s) => setSort(s)} pageSizeKey="bildirimler" onRowClick={(n) => { void markRead(n.id); nav(n.to) }} empty={<EmptyState title="Bildirim yok" description="Süzgeci değiştirin; yeni bildirimler burada görünür." />} />
          </div>
          {d.error && <p role="alert" className="subtle">{d.error}</p>}
          {d.hasMore && (
            <div className="u-margin-top-8">
              <Button onClick={d.loadMore} disabled={d.fetching}>{d.fetching ? 'Yükleniyor…' : 'Daha fazla yükle'}</Button>
            </div>
          )}
        </div>
      </TabPanel>
      <TabPanel idPrefix="bld" id="ayar" value={tab}><div className="u-margin-top-12"><NotificationPrefs /></div></TabPanel>
    </>
  )
}
