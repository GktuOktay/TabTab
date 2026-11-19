import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, X } from 'lucide-react'
import { Button, cx, useEscape } from '../../ui'

/** Görünüm genişliği eşikleri (px): bunun altında bağlam paneli / kanal listesi çekmeceye döner. */
const CTX_BREAK = 1200
const CH_BREAK = 860

/** `(max-width: N-1px)` eşleşir mi; matchMedia yoksa (test ortamı) geniş sayılır. */
function useNarrow(width: number): boolean {
  const q = `(max-width:${width - 1}px)`
  const get = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q).matches : false)
  const [v, setV] = useState(get)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(q)
    const on = () => setV(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [q])
  return v
}

export interface ChatShellProps {
  /** Kanalın adı (üst satırda gösterilir). */
  channelName: string
  /** Kanal listesi; `done` seçimden sonra çekmeceyi kapatır. */
  channels: (done: () => void) => ReactNode
  /** Bağlam paneli içeriği; yoksa "Bağlam" düğmesi çıkmaz. */
  context?: ReactNode
  children: ReactNode
}

/**
 * Sohbet iskeleti: kompakt başlık satırı + kalan yüksekliği dolduran üç sütun (kanallar | mesajlar | bağlam).
 * Dar görünümde kanallar (<860px) ve bağlam (<1200px) çekmece olur. Dış kart yoktur; yalnız sütun ayırıcıları.
 */
export function ChatShell({ channelName, channels, context, children }: ChatShellProps) {
  const narrowCtx = useNarrow(CTX_BREAK)
  const narrowCh = useNarrow(CH_BREAK)
  const [chPane, setChPane] = useState(true) // geniş: kanal sütunu açık mı
  const [ctxPane, setCtxPane] = useState(true) // geniş: bağlam sütunu açık mı
  const [chDrawer, setChDrawer] = useState(false)
  const [ctxDrawer, setCtxDrawer] = useState(false)
  const hasCtx = context !== undefined && context !== null

  const chOpen = narrowCh ? chDrawer : chPane
  const ctxOpen = narrowCtx ? ctxDrawer : ctxPane
  useEscape(narrowCh && chDrawer, () => setChDrawer(false))
  useEscape(narrowCtx && ctxDrawer, () => setCtxDrawer(false))
  const toggleCh = () => (narrowCh ? setChDrawer((v) => !v) : setChPane((v) => !v))
  const toggleCtx = () => (narrowCtx ? setCtxDrawer((v) => !v) : setCtxPane((v) => !v))
  const doneCh = () => setChDrawer(false)

  return (
    <div className="chat">
      <header className="chat-head">
        <Button size="sm" variant="subtle" onClick={toggleCh} aria-expanded={chOpen} aria-controls="chat-channels" className="chat-head-ch">
          {narrowCh ? <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" /> : chOpen ? <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" /> : <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" />}
          Kanallar
        </Button>
        <h1 className="chat-title">Sohbet</h1>
        <span className="chat-chname subtle">{channelName}</span>
        {hasCtx && (
          <Button size="sm" variant="subtle" onClick={toggleCtx} aria-expanded={ctxOpen} aria-controls="chat-ctx" className="chat-head-ctx">
            {ctxOpen ? <PanelRightClose size={16} strokeWidth={1.75} aria-hidden="true" /> : <PanelRightOpen size={16} strokeWidth={1.75} aria-hidden="true" />}
            Bağlam
          </Button>
        )}
      </header>
      <div className={cx('chat-grid', !narrowCh && chPane && 'has-ch', !narrowCtx && ctxPane && hasCtx && 'has-ctx')}>
        {chOpen && (
          <>
            {narrowCh && <div className="chat-scrim" onClick={doneCh} aria-hidden="true" />}
            <div id="chat-channels" className={cx('chat-pane chat-pane-ch', narrowCh && 'cdrawer')}>
              {narrowCh && (
                <div className="chat-pane-head">
                  <b>Kanallar</b>
                  <Button icon size="sm" variant="subtle" aria-label="Kanalları kapat" onClick={doneCh}>
                    <X size={16} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>
              )}
              {channels(doneCh)}
            </div>
          </>
        )}
        <div className="chat-center">{children}</div>
        {hasCtx && ctxOpen && (
          <>
            {narrowCtx && <div className="chat-scrim" onClick={() => setCtxDrawer(false)} aria-hidden="true" />}
            <div id="chat-ctx" className={cx('chat-pane chat-pane-ctx', narrowCtx && 'cdrawer')}>
              {narrowCtx && (
                <div className="chat-pane-head">
                  <b>Bağlam</b>
                  <Button icon size="sm" variant="subtle" aria-label="Bağlamı kapat" onClick={() => setCtxDrawer(false)}>
                    <X size={16} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>
              )}
              {context}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
