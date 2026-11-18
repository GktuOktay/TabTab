import { useState } from 'react'
import { Bell, Check, CircleHelp, Clock, PenLine, ShieldCheck, Settings, type LucideIcon } from 'lucide-react'
import { Drawer } from './Drawer'
import { Button } from './Button'
import { Tabs } from './Tabs'
import { EmptyState } from './EmptyState'
import { cx } from './cx'

export type NotificationKind = 'soru' | 'onay' | 'bildirim'
export type NotificationTone = 'success' | 'danger' | 'info' | 'warning' | 'teal'

export interface NotificationEntry {
  id: string
  kind: NotificationKind
  title: string
  /** "business-analyst · SR.IMS" */
  meta: string
  /** "22:10" */
  time: string
  /** Gün başlığı: "Bugün", "Dün", "12 Kasım". Aynı gün peş peşe gelmelidir. */
  dayLabel: string
  unread: boolean
  urgent?: boolean
  /** Bildirim (kind=bildirim) rengi; soru turkuaz, onay sarı sayılır. */
  tone?: NotificationTone
}

export type NotificationAction = 'ac' | 'cevapla' | 'imzala' | 'sonra'
export type NotificationTab = 'all' | NotificationKind

export interface NotificationCenterProps {
  open: boolean
  onClose: () => void
  items: NotificationEntry[]
  tab: NotificationTab
  onTabChange: (t: NotificationTab) => void
  onRead: (id: string) => void
  onReadAll: () => void
  onAction: (item: NotificationEntry, action: NotificationAction) => void
  onOpenSettings?: () => void
  /** "Bu proje" çipi (isteğe bağlı). */
  projectScope?: { label: string; active: boolean; onToggle: () => void }
}

const KIND: Record<NotificationKind, { tone: NotificationTone; icon: LucideIcon }> = {
  soru: { tone: 'teal', icon: CircleHelp },
  onay: { tone: 'warning', icon: ShieldCheck },
  bildirim: { tone: 'info', icon: Bell },
}

/** Sağdan açılan gelen kutusu: sekmeler, günlere göre gruplu liste, okundu / sonra, soru ve onay için hızlı eylem. */
export function NotificationCenter({ open, onClose, items, tab, onTabChange, onRead, onReadAll, onAction, onOpenSettings, projectScope }: NotificationCenterProps) {
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [urgentOnly, setUrgentOnly] = useState(false)
  const unread = (k: NotificationKind) => items.filter((i) => i.kind === k && i.unread).length
  const shown = items.filter((i) => (tab === 'all' || i.kind === tab) && (!unreadOnly || i.unread) && (!urgentOnly || i.urgent))

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Gelen kutusu"
      width={440}
      actions={
        <>
          <Button size="sm" variant="subtle" onClick={onReadAll}>
            Tümünü okundu say
          </Button>
          {onOpenSettings && (
            <Button variant="subtle" icon aria-label="Bildirim ayarları" onClick={onOpenSettings}>
              <Settings size={16} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          )}
        </>
      }
    >
      <div style={{ margin: '-16px -16px 0', display: 'flex', flexDirection: 'column', height: 'calc(100% + 16px)' }}>
        <div style={{ padding: '0 12px' }}>
          <Tabs
            aria-label="Bildirim türleri"
            idPrefix="nc"
            value={tab}
            onChange={(t) => onTabChange(t as NotificationTab)}
            items={[
              { id: 'all', label: 'Tümü' },
              { id: 'soru', label: 'Sorular', count: unread('soru'), countTone: 'q' },
              { id: 'onay', label: 'Onaylar', count: unread('onay'), countTone: 'w' },
              { id: 'bildirim', label: 'Bildirimler', count: unread('bildirim'), countTone: 'n' },
            ]}
          />
        </div>
        <div className="row" style={{ padding: '8px 12px', flexWrap: 'wrap' }}>
          <button type="button" className={cx('chip', unreadOnly && 'on')} aria-pressed={unreadOnly} onClick={() => setUnreadOnly((v) => !v)}>
            Okunmamış
          </button>
          {projectScope && (
            <button type="button" className={cx('chip', projectScope.active && 'on')} aria-pressed={projectScope.active} onClick={projectScope.onToggle}>
              {projectScope.label}
            </button>
          )}
          <button type="button" className={cx('chip', urgentOnly && 'on')} aria-pressed={urgentOnly} onClick={() => setUrgentOnly((v) => !v)}>
            Acil
          </button>
        </div>
        {shown.length === 0 ? (
          <EmptyState icon={Check} title="Hepsi bu kadar" description="Yeni bir şey gelince burada görürsünüz." />
        ) : (
          <ul className="nc-list" aria-label="Bildirimler">
            {shown.map((n, idx) => {
              const day = n.dayLabel !== shown[idx - 1]?.dayLabel ? n.dayLabel : null
              const { tone: kindTone, icon: Icon } = KIND[n.kind]
              const tone = n.tone ?? kindTone
              return (
                <li key={n.id} style={{ display: 'contents' }}>
                  {day && <div className="nc-day" role="presentation">{day}</div>}
                  <div className={cx('nc-item', n.unread && 'unread')}>
                    <span className="nc-ic" style={{ background: `var(--${tone}-soft)`, color: `var(--${tone})` }}>
                      <Icon className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <button type="button" className="nc-open" onClick={() => { onRead(n.id); onAction(n, 'ac') }}>
                      <div style={{ fontWeight: n.unread ? 600 : 400 }}>
                        {n.unread && <span className="sr-only">Okunmamış: </span>}
                        {n.title}
                      </div>
                      <div className="subtlest small">{n.meta} · {n.time}</div>
                    </button>
                    {n.kind === 'soru' && n.unread && (
                      <Button size="sm" variant="primary" onClick={() => onAction(n, 'cevapla')} style={{ alignSelf: 'center' }}>
                        Cevapla
                      </Button>
                    )}
                    {n.kind === 'onay' && n.unread && (
                      <Button size="sm" variant="warn" onClick={() => onAction(n, 'imzala')} style={{ alignSelf: 'center' }}>
                        <PenLine size={14} strokeWidth={1.75} aria-hidden="true" />
                        İmzala
                      </Button>
                    )}
                    <div className="nc-acts">
                      {n.unread && (
                        <Button size="sm" variant="subtle" icon aria-label="Okundu say" onClick={() => onRead(n.id)}>
                          <Check size={14} strokeWidth={1.75} aria-hidden="true" />
                        </Button>
                      )}
                      <Button size="sm" variant="subtle" icon aria-label="Sonra hatırlat" onClick={() => onAction(n, 'sonra')}>
                        <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Drawer>
  )
}
