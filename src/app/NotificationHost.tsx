import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PenLine } from 'lucide-react'
import { ConfirmDialog, NotificationCenter, pushFlag, type NotificationAction, type NotificationEntry } from '../ui'
import { useStore } from '../mocks/store'
import { isVisible } from '../mocks/selectors'
import { dayLabel, timeOfDay } from '../mocks/format'
import { useOverlays } from './overlays'

/** Bildirim merkezini mock store'a bağlar; soru ve onay buradan hızlı işlenir. */
export function NotificationHost() {
  const navigate = useNavigate()
  const { ncOpen, ncTab, closeNotifications, setNcTab } = useOverlays()
  const notifications = useStore((s) => s.notifications)
  const approvals = useStore((s) => s.approvals)
  const specs = useStore((s) => s.specs)
  const activeId = useStore((s) => s.activeProjectId)
  const customerView = useStore((s) => s.customerView)
  const scope = useStore((s) => s.scope)
  const projects = useStore((s) => s.projects)
  const markRead = useStore((s) => s.markNotificationRead)
  const markAll = useStore((s) => s.markAllNotificationsRead)
  const signSpec = useStore((s) => s.signSpec)
  const [scoped, setScoped] = useState(false)
  const [signId, setSignId] = useState<string | null>(null)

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

  const sign = signId ? specs.find((s) => s.id === signId) : undefined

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
        setSignId(ap.specId)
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
        onRead={markRead}
        onReadAll={() => {
          markAll()
          pushFlag({ channel: 'basari', title: 'Tümü okundu', description: 'Bildirimler okundu olarak işaretlendi.' })
        }}
        onAction={onAction}
        onOpenSettings={() => {
          closeNotifications()
          navigate('/ayarlar')
        }}
        projectScope={{ label: `Bu proje (${projects.find((p) => p.id === activeId)?.title ?? ''})`, active: scoped, onToggle: () => setScoped((v) => !v) }}
      />
      <ConfirmDialog
        open={Boolean(sign)}
        onClose={() => setSignId(null)}
        tone="warn"
        title={sign ? `${sign.key} v${sign.version}'i imzala` : 'İmzala'}
        description={sign ? <>İmza bu sürüme bağlanır. Spec değişirse yeniden imza istenir. Kapılar: {sign.gates.filter((g) => g.status === 'passed').length}/{sign.gates.filter((g) => g.status !== 'na').length} geçti.</> : null}
        confirmLabel="Passkey ile imzala"
        confirmIcon={<PenLine size={16} strokeWidth={1.75} aria-hidden="true" />}
        onConfirm={() => {
          if (signId) signSpec(signId)
          setSignId(null)
        }}
      />
    </>
  )
}
