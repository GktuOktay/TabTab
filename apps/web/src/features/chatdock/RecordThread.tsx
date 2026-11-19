import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Send } from 'lucide-react'
import { AutoTextarea, Button, pushFlag } from '../../ui'
import { useChatMessages, useMarkChannelRead, useSendChatMessage } from '../../data/chat'
import { typingKey, useTyping } from '../../data/typing'
import { dayLabel, timeOfDay } from '../../mocks/format'
import { Prose } from '../questions/Prose'
import { MessageExtras } from '../chat/HttpChatParts'
import type { ChatChannelInfo, ChatMessageInfo } from '../../repo'
import './chatdock.css'

// Kayıt sohbeti akışı: baloncuklar (CEO sağda, ajan solda), gün/zaman gruplama, yazma alanı. Hem sohbet kutusunda hem kayıt
// sayfasındaki "Sohbet" bölümünde kullanılır. Canlılık SSE'dendir (`message` olayı sorguları yeniler, data/live.ts).
// Metin sunucuda arındırılır; burada HTML hiç yorumlanmaz.

const decode = (t: string): string => t.replace(/&lt;/g, '<')
const GROUP_MS = 5 * 60_000

export interface RecordThreadProps {
  /** Kanal yoksa (kayıt sayfasında henüz sohbet açılmamış) undefined; ilk yazışta `ensure` ile açılır. */
  channel: ChatChannelInfo | undefined
  ensure?: () => Promise<ChatChannelInfo>
  /** Okundu işaretlemesi yalnız görünürken. */
  active: boolean
  /** Yazma alanını açılışta odakla. */
  focusOnMount?: boolean
  onFocused?: () => void
  label: string
}

export function RecordThread({ channel, ensure, active, focusOnMount, onFocused, label }: RecordThreadProps) {
  const msgs = useChatMessages(channel?.id)
  const send = useSendChatMessage()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  useMarkChannelRead(channel?.id, msgs.lastSeq, channel?.unread ?? 0, active && !document.hidden)
  // Runner bu kaydın sohbetine çalışıyorsa "Claude yazıyor…" (sunucu olayı; yalnız eşleşen kutu).
  const recKey = channel?.record ? typingKey(channel.record.type, channel.record.id) : null
  const typing = useTyping((s) => (recKey !== null && s.keys.has(recKey)))

  const last = msgs.data.at(-1)?.id
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [last, channel?.id])

  useEffect(() => {
    if (!focusOnMount) return
    taRef.current?.focus()
    onFocused?.()
  }, [focusOnMount, onFocused])

  const submit = async (): Promise<void> => {
    const body = text.trim()
    if (!body || busy || send.isPending) return
    setBusy(true)
    try {
      const ch = channel ?? (ensure ? await ensure() : undefined)
      if (!ch) return
      await send.mutateAsync({ channelId: ch.id, text: body })
      setText('')
    } catch (e) {
      pushFlag({ channel: 'hata', title: 'Mesaj gönderilemedi', description: e instanceof Error ? e.message : undefined })
    } finally {
      setBusy(false)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }

  const rows = msgs.data.map((m, i) => {
    const prev = msgs.data[i - 1]
    const sep = !prev || dayLabel(m.createdAt) !== dayLabel(prev.createdAt)
    const grouped = !sep && prev?.author === m.author && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_MS
    return { m, sep, grouped }
  })

  return (
    <div className="cd-thread">
      <div className="cd-log" ref={logRef} role="log" aria-live="polite" aria-label={`${label} mesajları`} tabIndex={0}>
        {msgs.hasOlder && (
          <div className="cd-older">
            <Button size="sm" variant="subtle" onClick={() => void msgs.loadOlder()}>
              Daha eski mesajlar
            </Button>
          </div>
        )}
        {msgs.status === 'error' && <p className="subtle cd-note" role="alert">{msgs.error ?? 'Sohbet yüklenemedi.'}</p>}
        {msgs.status === 'ready' && rows.length === 0 && <p className="subtle cd-note">Henüz mesaj yok. Bu kayıt hakkında Claude'a yazın.</p>}
        {rows.map(({ m, sep, grouped }) => (
          <Fragment key={m.id}>
            {sep && (
              <div className="cd-day" role="separator" aria-label={dayLabel(m.createdAt)}>
                <span>{dayLabel(m.createdAt)}</span>
              </div>
            )}
            <Bubble m={m} grouped={grouped} />
          </Fragment>
        ))}
      </div>
      {typing && (
        <p className="cd-typing" role="status" data-testid="chat-typing">
          Claude yazıyor<span aria-hidden="true" className="cd-dots">…</span>
        </p>
      )}
      <div className="cd-cmp">
        <AutoTextarea
          ref={taRef}
          className="cd-ta"
          aria-label={`${label}: mesaj yaz`}
          placeholder="Claude'a yazın · Enter gönderir, Shift+Enter satır ekler"
          rows={1}
          maxHeight={120}
          maxLength={4000}
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        />
        <Button variant="primary" icon aria-label="Gönder" onClick={() => void submit()} disabled={busy || !text.trim()}>
          <Send size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

function Bubble({ m, grouped }: { m: ChatMessageInfo; grouped: boolean }) {
  const mine = m.author === 'ceo'
  const name = mine ? 'Siz' : m.author
  return (
    <article className={`cd-m${mine ? ' mine' : ''}${grouped ? ' grouped' : ''}`} aria-label={`${name}, ${timeOfDay(m.createdAt)}`}>
      {!grouped && (
        <div className="cd-meta">
          {!mine && <b>{name}</b>}
          <time dateTime={m.createdAt}>{timeOfDay(m.createdAt)}</time>
        </div>
      )}
      <div className="cd-b">
        <Prose text={decode(m.text)} />
      </div>
      <div className="cd-x">
        <MessageExtras m={m} />
      </div>
    </article>
  )
}
