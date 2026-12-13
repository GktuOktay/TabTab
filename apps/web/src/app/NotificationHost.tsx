import { useMemo, useState } from 'react'
import type { AppNotification, Approval } from '@tabtab/domain'
import { useNavigate } from 'react-router-dom'
import { NotificationCenter, pushFlag, type NotificationAction, type NotificationEntry } from '../ui'
import { useActions, useActiveProject, useCustomerView, useRawProjects, useRecords, useServerList } from '../data'
import { DATA_SOURCE, repo, type SpecView } from '../repo'
import { SignModal } from '../features/specs/SignModal'
import { useScope } from '../mocks/scope'
import { isVisible } from '../mocks/selectors'
import { dayLabel, timeOfDay } from '../mocks/format'
import { useOverlays } from './overlays'

interface CenterData {
  notifications: AppNotification[]
  approvals: Approval[]
}
/** http: yalnız merkez açıkken en yeni 200 bildirim ve bekleyen onayların bir sayfası (tam liste çekilmez; REQ-13). */
function useHttpCenterData(open: boolean): CenterData {
  const n = useServerList('notifications', {}, { enabled: open, pageSize: 200 })
  const a = useServerList('approvals', { 'f.status': 'pending' }, { enabled: open, pageSize: 200 })
  return useMemo(() => ({ notifications: n.rows.slice(0, 200), approvals: a.rows }), [n.rows, a.rows])
}
function useMockCenterData(open: boolean): CenterData {
  const notifications = useRecords('notifications', open).data
  const approvals = useRecords('approvals', open).data
  return useMemo(() => ({ notifications, approvals }), [notifications, approvals])
}
const useCenterData: (open: boolean) => CenterData = DATA_SOURCE === 'http' ? useHttpCenterData : useMockCenterData

/** Bildirim merkezini mock store'a bağlar; soru ve onay buradan hızlı işlenir. */
export function NotificationHost() {
  const navigate = useNavigate()
  const { ncOpen, ncTab, closeNotifications, setNcTab } = useOverlays()
  // Listeler yalnız bildirim merkezi açıkken çekilir (rozet sayaçtan gelir).
  const { notifications, approvals } = useCenterData(ncOpen)
  const active = useActiveProject()
  const activeId = active?.id
  const customerView = useCustomerView()
  const { scope } = useScope()
  const projects = useRawProjects().data
  const { markNotificationRead: markRead, markAllNotificationsRead: markAll } = useActions()
  const [scoped, setScoped] = useState(false)
  const [sign, setSign] = useState<SpecView | null>(null)

  const items: NotificationEntry[] = useMemo(
    () =>
      [...notifications]
        .filter((n) => isVisible(n, { customerView, scope }) && (!scoped || n.projectId === activeId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((n) => ({
          id: n.id,
          kind: n.kind,
          title: n.title,
          meta: n.meta,
          time: timeOfDay(n.createdAt),
          dayLabel: dayLabel(n.createdAt),
          unread: !n.read,
          urgent: n.urgent,
          tone: n.tone,
        })),
    [notifications, scoped, activeId, customerView, scope],
  )


  const onAction = (item: NotificationEntry, action: NotificationAction) => {
    const n = notifications.find((x) => x.id === item.id)
    if (!n) return
    if (action === 'sonra') {
      pushFlag({ channel: 'bildirim', title: 'Sonra hatırlatılacak', description: n.title })
      return
    }
    if (action === 'imzala') {
      const ap = approvals.find((a) => a.id === n.recordId)
      if (ap?.type === 'imza' && ap.specId) {
        // Spec yalnız imza için tek `GET` ile alınır (spec listesi çekilmez).
        void repo.specs.get(ap.specId).then((r) => {
          if (r.ok) setSign(r.data)
          else pushFlag({ channel: 'hata', title: 'İşlem reddedildi', description: r.reason })
        })
        return
      }
    }
    closeNotifications()
    navigate(n.to)
  }

  return (
    <>
      <NotificationCenter
        open={ncOpen}
        onClose={closeNotifications}
        items={items}
        tab={ncTab}
        onTabChange={setNcTab}
        onRead={(id) => void markRead(id)}
        onReadAll={() => {
          void markAll()
          pushFlag({ channel: 'basari', title: 'Tümü okundu', description: 'Bildirimler okundu olarak işaretlendi.' })
        }}
        onAction={onAction}
        onOpenSettings={() => {
          closeNotifications()
          navigate('/ayarlar')
        }}
        projectScope={{ label: `Bu proje (${projects.find((p) => p.id === activeId)?.title ?? ''})`, active: scoped, onToggle: () => setScoped((v) => !v) }}
      />
      {sign && <SignModal spec={sign} open onClose={() => setSign(null)} />}
    </>
  )
}
