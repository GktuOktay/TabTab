import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Hash, Send, User } from 'lucide-react'
import { Avatar, AutoTextarea, Button, CountBadge, EmptyState, PageHeader, pushFlag } from '../../ui'
import { useChatChannels, useChatMessages, useMarkChannelRead, useSendChatMessage } from '../../data/chat'
import { useCustomerView } from '../../data'
import { dayLabel, timeOfDay } from '../../mocks/format'
import { useScope } from '../../mocks/scope'
import { Prose } from '../questions/Prose'
import type { ChatChannelInfo } from '../../repo'
import './chat.css'

// Sohbet ekranı, sunucudan (spec-0002): proje kanalları + ajan DM'leri, okunmamış rozetleri, SSE ile canlı mesaj.
// Metin sunucuda arındırılır; burada HTML hiç yorumlanmaz (React öğeleri). Sunucu `<` karakterini `&lt;` olarak gönderir.

const LINK_PATH: Record<string, (id: string) => string> = {
  issue: (id) => `/isler/${id}`,
  question: (id) => `/sorular/${id}`,
  decision: (id) => `/kararlar/${id}`,
  spec: (id) => `/specler/${id}`,
  expectation: () => '/beklenenler',
  approval: () => '/onaylar',
}

const decode = (t: string): string => t.replace(/&lt;/g, '<')

function who(author: string): { name: string; short: string; mine: boolean } {
  if (author === 'ceo') return { name: 'CEO', short: 'CEO', mine: true }
  return { name: author, short: author.slice(0, 2).toUpperCase(), mine: false }
}

export function HttpChatPage() {
  const customerView = useCustomerView()
  const scope = useScope()
  const channels = useChatChannels(!customerView)
  // `?c=<kanal>`: arama sonucundan doğrudan kanal açılır.
  const [urlParams] = useSearchParams()
  const [picked, setPicked] = useState<string | null>(urlParams.get('c'))
  const list = channels.data.items
  const fromScope = scope.single ? list.find((c) => c.projectId === scope.single)?.id : undefined
  const channel: ChatChannelInfo | undefined = list.find((c) => c.id === picked) ?? list.find((c) => c.id === fromScope) ?? list.find((c) => c.kind === 'project') ?? list[0]
  const msgs = useChatMessages(customerView ? undefined : channel?.id)
  const send = useSendChatMessage()
  const [text, setText] = useState('')
  const logRef = useRef<HTMLDivElement>(null)
  useMarkChannelRead(channel?.id, msgs.lastSeq, channel?.unread ?? 0, !customerView && !document.hidden)

  const last = msgs.data.at(-1)?.id
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [last, channel?.id])

  const submit = () => {
    const body = text.trim()
    if (!body || !channel || send.isPending) return
    send.mutate(
      { channelId: channel.id, text: body },
      {
        onSuccess: () => setText(''),
        onError: (e) => pushFlag({ channel: 'hata', title: 'Mesaj gönderilemedi', description: e.message }),
      },
    )
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  const rows = msgs.data.map((m, i) => {
    const prev = msgs.data[i - 1]
    const sep = !prev || dayLabel(m.createdAt) !== dayLabel(prev.createdAt)
    const grouped = !sep && prev?.author === m.author && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000
    return { m, sep, grouped }
  })

  return (
    <div className="chat">
      <PageHeader title="Sohbet" description="CEO ile ajanlar arasında proje kanalları ve doğrudan mesajlar." />
      {customerView ? (
        <EmptyState title="İç sohbet gizli" description="Müşteri görünümünde ajan sohbeti gösterilmez. Kapatmak için üst çubuktaki anahtarı kullanın." />
      ) : (
        <div className="chat-grid">
          <nav className="chat-channels" aria-label="Kanallar">
            {list.map((c) => (
              <button key={c.id} type="button" className="chat-ch" aria-current={c.id === channel?.id ? 'true' : undefined} onClick={() => setPicked(c.id)}>
                {c.kind === 'dm' ? <User size={14} strokeWidth={1.75} aria-hidden="true" /> : <Hash size={14} strokeWidth={1.75} aria-hidden="true" />}
                <span className="chat-ch-name">{c.name}</span>
                <CountBadge value={c.unread} tone="n" />
                <span className="sr-only">{c.unread ? `${c.unread} okunmamış` : ''}</span>
              </button>
            ))}
            {channels.status === 'ready' && list.length === 0 && <p className="subtle m">Henüz kanal yok. Proje oluşturunca kanalı açılır.</p>}
          </nav>

          <section className="chat-main" aria-label={`${channel?.name ?? ''} kanalı`}>
            {channels.status === 'error' && <EmptyState title="Sohbet yüklenemedi" description={channels.error ?? 'Sunucuya ulaşılamadı.'} />}
            {channel && (
              <>
                <div className="chat-log" ref={logRef} role="log" aria-live="polite" aria-label="Mesajlar" tabIndex={0}>
                  {msgs.hasOlder && (
                    <Button size="sm" variant="subtle" onClick={() => void msgs.loadOlder()}>
                      Daha eski mesajlar
                    </Button>
                  )}
                  {msgs.status === 'ready' && rows.length === 0 && <EmptyState title="Henüz mesaj yok" description="İlk mesajı yazın ya da @ajan-adı ile bir ajanı anın." />}
                  {rows.map(({ m, sep, grouped }) => {
                    const a = who(m.author)
                    const day = dayLabel(m.createdAt)
                    return (
                      <Fragment key={m.id}>
                        {sep && (
                          <div className="chat-day" role="separator" aria-label={day}>
                            <span>{day}</span>
                          </div>
                        )}
                        <article className={`msg${a.mine ? ' mine' : ''}${grouped ? ' grouped' : ''}`} aria-label={`${a.name}, ${timeOfDay(m.createdAt)}`}>
                          <div className="msg-av">{!grouped && <Avatar label={a.short} color={a.mine ? 'var(--brand)' : 'var(--text-subtlest)'} title={a.name} />}</div>
                          <div className="msg-body">
                            {!grouped && (
                              <div className="msg-meta">
                                <b>{a.name}</b>
                                {!a.mine && <span className="subtle">ajan</span>}
                                <time dateTime={m.createdAt} className="subtle">
                                  {timeOfDay(m.createdAt)}
                                </time>
                              </div>
                            )}
                            <div className="msg-text">
                              <Prose text={decode(m.text)} />
                            </div>
                            {m.links.map((l) => (
                              <Link key={l.id} className="chip" to={(LINK_PATH[l.type] ?? (() => '/'))(l.id)}>
                                {l.key}
                              </Link>
                            ))}
                          </div>
                        </article>
                      </Fragment>
                    )
                  })}
                </div>
                <div className="cmp">
                  <div className="cmp-row">
                    <AutoTextarea maxHeight="40vh"
                      className="cmp-ta"
                      aria-label="Mesaj"
                      placeholder="Ajanlara yazın. @ajan-adı ile anın, Enter gönderir, Shift+Enter satır ekler."
                      rows={2}
                      maxLength={4000}
                      value={text}
                      disabled={send.isPending}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={onKey}
                    />
                    <Button variant="primary" onClick={submit} disabled={send.isPending || !text.trim()}>
                      <Send size={16} strokeWidth={1.75} aria-hidden="true" />
                      Gönder
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
