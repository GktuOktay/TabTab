import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FILE_LIMITS } from '@tabtab/api-contract'
import { Globe, Hash, MessageSquareText, MoreHorizontal, Paperclip, Send, User, X } from 'lucide-react'
import { Avatar, AutoTextarea, Button, CountBadge, EmptyState, Menu, pushFlag } from '../../ui'
import { useChatChannels, useChatMessages, useMarkChannelRead, useSendChatMessage, useUploadChatFile } from '../../data/chat'
import { useCustomerView } from '../../data'
import { dayLabel, timeOfDay } from '../../mocks/format'
import { useScope } from '../../mocks/scope'
import { Prose } from '../questions/Prose'
import type { ChatAttachmentInfo, ChatChannelInfo, ChatMessageInfo } from '../../repo'
import { ChatShell } from './ChatShell'
import { CONVERT_LABEL, ConvertDialog, MessageExtras, type ConvertTo } from './HttpChatParts'
import './chat.css'

// Sohbet ekranı, sunucudan (spec-0002): proje kanalları + ajan DM'leri, okunmamış rozetleri, SSE ile canlı mesaj.
// Metin sunucuda arındırılır; burada HTML hiç yorumlanmaz (React öğeleri). Sunucu `<` karakterini `&lt;` olarak gönderir.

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
  const upload = useUploadChatFile()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<ChatAttachmentInfo[]>([])
  const [conv, setConv] = useState<{ m: ChatMessageInfo; to: ConvertTo } | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const restore = useRef<{ h: number; t: number } | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  useMarkChannelRead(channel?.id, msgs.lastSeq, channel?.unread ?? 0, !customerView && !document.hidden)

  const last = msgs.data.at(-1)?.id
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [last, channel?.id])

  // Yukarı kaydırınca eski mesajlar (imleç sayfalama): yeni sayfa eklenince kaydırma konumu korunur, görünen mesaj yerinde kalır.
  const { hasOlder, loadOlder } = msgs
  const older = useCallback(async () => {
    const el = logRef.current
    if (!el || loadingOlder || !hasOlder) return
    restore.current = { h: el.scrollHeight, t: el.scrollTop }
    setLoadingOlder(true)
    try {
      await loadOlder()
    } catch (e) {
      restore.current = null
      pushFlag({ channel: 'hata', title: 'Eski mesajlar yüklenemedi', ...(e instanceof Error ? { description: e.message } : {}) })
    } finally {
      setLoadingOlder(false)
    }
  }, [hasOlder, loadOlder, loadingOlder])
  const first = msgs.data[0]?.id
  useLayoutEffect(() => {
    const el = logRef.current
    const r = restore.current
    if (el && r) {
      el.scrollTop = el.scrollHeight - r.h + r.t
      restore.current = null
    }
  }, [first])
  useEffect(() => {
    const top = topRef.current
    const root = logRef.current
    if (!top || !root || !hasOlder || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && void older(), { root, rootMargin: '120px 0px 0px 0px' })
    io.observe(top)
    return () => io.disconnect()
  }, [hasOlder, older, channel?.id])

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    for (const f of picked) {
      if (files.length >= 5) return pushFlag({ channel: 'hata', title: 'En çok 5 ek eklenebilir' })
      if (f.size > FILE_LIMITS.attachment) {
        pushFlag({ channel: 'hata', title: `${f.name} çok büyük`, description: `Sınır ${Math.round(FILE_LIMITS.attachment / 1024 / 1024)} MB.` })
        continue
      }
      upload.mutate(
        { file: f, ...(channel?.projectId ? { projectId: channel.projectId } : {}) },
        {
          onSuccess: (a) => setFiles((cur) => (cur.length < 5 ? [...cur, a] : cur)),
          onError: (err) => pushFlag({ channel: 'hata', title: `${f.name} yüklenemedi`, description: err.message }),
        },
      )
    }
  }

  const submit = () => {
    const body = text.trim()
    if ((!body && files.length === 0) || !channel || send.isPending) return
    send.mutate(
      { channelId: channel.id, text: body, ...(files.length ? { attachmentIds: files.map((f) => f.id) } : {}) },
      {
        onSuccess: () => {
          setText('')
          setFiles([])
        },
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
    <>
      {customerView ? (
        <div className="chat">
          <header className="chat-head">
            <h1 className="chat-title">Sohbet</h1>
          </header>
          <EmptyState title="İç sohbet gizli" description="Müşteri görünümünde ajan sohbeti gösterilmez. Kapatmak için üst çubuktaki anahtarı kullanın." />
        </div>
      ) : (
        <ChatShell
          channelName={channel?.name ?? ''}
          channels={(done) => (
          <nav className="chat-channels" aria-label="Kanallar">
            {list.filter((c) => c.kind !== 'record').map((c) => (
              <button key={c.id} type="button" className="chat-ch" aria-current={c.id === channel?.id ? 'true' : undefined} onClick={() => {
                  setPicked(c.id)
                  done()
                }}>
                {c.kind === 'dm' ? <User size={14} strokeWidth={1.75} aria-hidden="true" /> : c.kind === 'general' ? <Globe size={14} strokeWidth={1.75} aria-hidden="true" /> : <Hash size={14} strokeWidth={1.75} aria-hidden="true" />}
                <span className="chat-ch-name">{c.name}</span>
                <CountBadge value={c.unread} tone="n" />
                <span className="sr-only">{c.unread ? `${c.unread} okunmamış` : ''}</span>
              </button>
            ))}
            {list.some((c) => c.kind === 'record') && (
              <div role="group" aria-label="Kayıt sohbetleri" className="chat-grp">
                <h2 className="chat-grp-h">Kayıt sohbetleri</h2>
                {list
                  .filter((c) => c.kind === 'record')
                  .map((c) => (
                  <button key={c.id} type="button" className="chat-ch" aria-current={c.id === channel?.id ? 'true' : undefined} onClick={() => setPicked(c.id)}>
                    <MessageSquareText size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="chat-ch-name">{c.name}</span>
                    <CountBadge value={c.unread} tone="n" />
                    <span className="sr-only">{c.unread ? `${c.unread} okunmamış` : ''}</span>
                  </button>
                ))}
              </div>
            )}
            {channels.status === 'ready' && list.length === 0 && <p className="subtle m">Henüz kanal yok. Proje oluşturunca kanalı açılır.</p>}
          </nav>
          )}
        >
          <section className="chat-main" aria-label={`${channel?.name ?? ''} kanalı`}>
            {channels.status === 'error' && <EmptyState title="Sohbet yüklenemedi" description={channels.error ?? 'Sunucuya ulaşılamadı.'} />}
            {channel && (
              <>
                <div className="chat-log" ref={logRef} role="log" aria-live="polite" aria-label="Mesajlar" tabIndex={0}>
                  {msgs.hasOlder && (
                    <div ref={topRef} className="chat-older">
                      <Button size="sm" variant="subtle" disabled={loadingOlder} onClick={() => void older()}>
                        {loadingOlder ? 'Yükleniyor…' : 'Daha eski mesajlar'}
                      </Button>
                    </div>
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
                            <MessageExtras m={m} />
                          </div>
                          <Menu
                            label="Mesaj eylemleri"
                            align={a.mine ? 'left' : 'right'}
                            trigger={(p) => (
                              <Button {...p} icon variant="subtle" size="sm" className="msg-act" aria-label="Mesaj eylemleri">
                                <MoreHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
                              </Button>
                            )}
                            items={(['question', 'expectation', 'approval', 'issue', 'document'] as const).map((to) => ({ id: to, label: CONVERT_LABEL[to], onSelect: () => setConv({ m, to }) }))}
                          />
                        </article>
                      </Fragment>
                    )
                  })}
                </div>
                <div className="cmp">
                  {files.length > 0 && (
                    <ul className="cmp-files" aria-label="Eklenecek dosyalar">
                      {files.map((f) => (
                        <li key={f.id} className="chip">
                          {f.name}
                          <button type="button" aria-label={`Eki kaldır: ${f.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x.id !== f.id))}>
                            <X size={12} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <AutoTextarea
                    maxHeight="40vh"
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
                  <div className="cmp-row">
                    <input ref={fileRef} type="file" className="sr-only" aria-label="Dosya seç" multiple accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,application/pdf" onChange={pick} tabIndex={-1} />
                    <Button icon variant="subtle" aria-label="Dosya ekle" disabled={upload.isPending || files.length >= 5} onClick={() => fileRef.current?.click()}>
                      <Paperclip size={16} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                    <span className="cmp-grow" />
                    <Button variant="primary" onClick={submit} disabled={send.isPending || upload.isPending || (!text.trim() && files.length === 0)}>
                      <Send size={16} strokeWidth={1.75} aria-hidden="true" />
                      Gönder
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>
        </ChatShell>
      )}
      {conv && channel && <ConvertDialog message={conv.m} to={conv.to} channel={channel} onClose={() => setConv(null)} />}
    </>
  )
}
