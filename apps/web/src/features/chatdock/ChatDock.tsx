import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { MessageCircle, Minus, X } from 'lucide-react'
import { Button, CountBadge, cx, useFocusTrap, useOutsideClick } from '../../ui'
import { useCustomerView } from '../../data'
import { useChatChannels } from '../../data/chat'
import { DATA_SOURCE, type ChatChannelInfo } from '../../repo'
import { relativeTime } from '../../mocks/format'
import { RecordThread } from './RecordThread'
import { layoutBoxes, useDock } from './dockStore'
import { recordPath, RECORD_LABEL, useDockLayout } from './hooks'
import './chatdock.css'

// Mesajlaşma uygulaması tarzı sohbet kutuları (sağ altta): kayıt başına bir kutu. Başlatıcı okunmamışları gösterir ve etkin
// kayıt sohbetlerini listeler; en çok 3 kutu yan yana açılır, fazlası küçültülmüş çip olur; dar ekranda tek tam ekran sayfa.
// Durum gezinme boyunca korunur (dockStore). Müşteri görünümünde ve mock modunda hiç çizilmez.

export function ChatDock() {
  const customerView = useCustomerView()
  if (DATA_SOURCE !== 'http' || customerView) return null
  return <DockInner />
}

const recordChannels = (items: ChatChannelInfo[]): ChatChannelInfo[] => items.filter((c) => c.kind === 'record' && c.record)

function DockInner() {
  const channels = useChatChannels(true)
  const { boxes, listOpen, setList, minimize, close, open, prune, focusId, clearFocus } = useDock()
  const layout = useDockLayout()
  const launcherRef = useRef<HTMLButtonElement>(null)
  const railRef = useRef<HTMLDivElement>(null)

  const recs = recordChannels(channels.data.items)
  const byId = new Map(recs.map((c) => [c.id, c]))
  const unread = recs.reduce((n, c) => n + c.unread, 0)

  // Kanal listesi yüklendikten sonra, artık görünmeyen kanalların kutuları düşer (silinmiş kayıt, kapsam değişikliği).
  useEffect(() => {
    if (channels.status === 'ready') prune(new Set(recs.map((c) => c.id)))
  })

  useOutsideClick(railRef, listOpen, () => setList(false))

  const { shown, chips } = layoutBoxes(
    boxes.filter((b) => byId.has(b.id)),
    layout.max,
  )
  const focusLauncher = useCallback(() => requestAnimationFrame(() => launcherRef.current?.focus()), [])
  const doMinimize = (id: string): void => {
    minimize(id)
    focusLauncher()
  }

  // Aktif kayıt sohbetleri: mesajı olanlar ve şu an açık olanlar; son etkinliğe göre.
  const openIds = new Set(boxes.map((b) => b.id))
  const active = recs.filter((c) => c.lastMessageAt !== null || openIds.has(c.id)).sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '')).slice(0, 30)

  const onListKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape' && listOpen) {
      e.stopPropagation()
      setList(false)
      launcherRef.current?.focus()
    }
  }

  return (
    <div className="cd" data-testid="chat-dock" role="region" aria-label="Kayıt sohbetleri">
      <div className="cd-boxes">
        {shown.map((b) => {
          const ch = byId.get(b.id)!
          return <ChatBox key={b.id} channel={ch} mobile={layout.mobile} focus={focusId === b.id} onFocused={clearFocus} onMinimize={() => doMinimize(b.id)} onClose={() => close(b.id)} />
        })}
      </div>
      <div className="cd-rail" ref={railRef} onKeyDown={onListKey}>
        {chips.length > 0 && (
          <ul className="cd-chips" aria-label="Küçültülmüş sohbetler">
            {chips.map((b) => {
              const ch = byId.get(b.id)!
              return (
                <li key={b.id} className="cd-chip">
                  <button type="button" className="cd-chip-open" onClick={() => open(b.id)} aria-label={`Sohbeti aç: ${ch.record!.key}${ch.unread ? `, ${ch.unread} okunmamış` : ''}`}>
                    <span className="cd-chip-key">{ch.record!.key}</span>
                    <CountBadge value={ch.unread} tone="n" />
                  </button>
                  <button type="button" className="cd-chip-x" onClick={() => close(b.id)} aria-label={`Sohbeti kapat: ${ch.record!.key}`}>
                    <X size={12} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {listOpen && (
          <div className="cd-list" role="dialog" aria-label="Kayıt sohbetleri listesi">
            <h2 className="cd-list-h">Kayıt sohbetleri</h2>
            {active.length === 0 && <p className="subtle cd-note">Henüz kayıt sohbeti yok. Bir iş, soru, spec ya da belge sayfasında “Claude'la konuş”a basın.</p>}
            <ul>
              {active.map((c) => (
                <li key={c.id}>
                  <button type="button" className="cd-li" onClick={() => open(c.id)}>
                    <span className="cd-li-top">
                      <span className="cd-chip-key">{c.record!.key}</span>
                      <span className="subtlest cd-li-k">{RECORD_LABEL[c.record!.type]}</span>
                      <span className="grow" />
                      {c.lastMessageAt && <time className="subtlest" dateTime={c.lastMessageAt}>{relativeTime(c.lastMessageAt)}</time>}
                      <CountBadge value={c.unread} tone="n" />
                    </span>
                    <span className="cd-li-title">{c.record!.title}</span>
                    {c.unread > 0 && <span className="sr-only">{c.unread} okunmamış mesaj</span>}
                  </button>
                </li>
              ))}
            </ul>
            <Link className="cd-all" to="/sohbet" onClick={() => setList(false)}>
              Tüm sohbetler
            </Link>
          </div>
        )}
        <button ref={launcherRef} type="button" className={cx('cd-launch', unread > 0 && 'has')} aria-haspopup="dialog" aria-expanded={listOpen} onClick={() => setList(!listOpen)} aria-label={`Kayıt sohbetleri${unread ? `, ${unread} okunmamış` : ''}`}>
          <MessageCircle size={20} strokeWidth={1.75} aria-hidden="true" />
          {unread > 0 && (
            <span className="cd-badge" aria-hidden="true">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </div>
    </div>
  )
}

interface BoxProps {
  channel: ChatChannelInfo
  mobile: boolean
  focus: boolean
  onFocused: () => void
  onMinimize: () => void
  onClose: () => void
}

function ChatBox({ channel, mobile, focus, onFocused, onMinimize, onClose }: BoxProps) {
  const ref = useRef<HTMLDivElement>(null)
  // Dar ekranda kutu tam ekran sayfadır: odak içeride kalır, arka plan etkisizdir.
  useFocusTrap(ref, mobile, () => ref.current?.querySelector<HTMLElement>('textarea') ?? null)
  const rec = channel.record!
  const label = `${rec.key} sohbeti`
  const onKey = (e: KeyboardEvent<HTMLElement>): void => {
    // Portal ile içeride açılan pencereler (onay iletişim kutusu) kendi Esc'ini yönetir; yalnız kutunun kendi DOM'undaki Esc küçültür.
    if (e.key === 'Escape' && e.currentTarget.contains(e.target as Node)) {
      e.stopPropagation()
      onMinimize()
    }
  }
  return (
    <section ref={ref} className={cx('cd-box', mobile && 'sheet')} role="dialog" aria-modal={mobile ? 'true' : 'false'} aria-label={label} data-testid="chat-box" data-record-key={rec.key} onKeyDown={onKey}>
      <header className="cd-head">
        <div className="cd-head-t">
          <Link to={recordPath(rec.type, rec.id, channel.projectId)} className="cd-chip-key" onClick={mobile ? onMinimize : undefined}>
            {rec.key}
          </Link>
          <span className="cd-title" title={rec.title}>
            {rec.title}
          </span>
        </div>
        <Button icon variant="subtle" size="sm" aria-label={`Küçült: ${rec.key}`} onClick={onMinimize}>
          <Minus size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button icon variant="subtle" size="sm" aria-label={`Kapat: ${rec.key}`} onClick={onClose}>
          <X size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </header>
      <RecordThread channel={channel} active label={label} focusOnMount={focus} onFocused={onFocused} />
    </section>
  )
}
