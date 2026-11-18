import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileUp, Hash, ListPlus, MoreHorizontal, PanelRightClose, PanelRightOpen, ScrollText, HelpCircle, Search } from 'lucide-react'
import { Avatar, Button, CountBadge, EmptyState, Input, Lozenge, Menu, PageHeader, ProjectBadge, Segmented, pushFlag, type LozengeTone } from '../../ui'
import { GENERAL, cancelAgentReplies, useStore, type ConvertKind } from '../../mocks/store'
import { useUnread } from '../../mocks/selectors'
import { dayLabel, timeOfDay } from '../../mocks/format'
import type { Agent, Approval, ChatMessage, Question } from '@tabtab/domain'
import { ApprovalCard, DiagramPreview, LinkPreview, QuestionCard, type Preview } from './ChatCards'
import { Composer } from './Composer'
import './chat.css'
import { useScope } from '../../mocks/scope'

type Item =
  | { kind: 'msg'; id: string; at: string; m: ChatMessage }
  | { kind: 'card'; id: string; at: string; author: string; question?: Question; approval?: Approval }

/** Kanalın mesajları, eskiden yeniye. */
const channelMessages = (chat: ChatMessage[], channel: string) => chat.filter((m) => m.projectId === channel).sort((a, b) => a.createdAt.localeCompare(b.createdAt))

const KEY_RE = /[A-Za-zİ]+-\d+/g

function makeAuthor(agents: Agent[]) {
  return (id: string) => {
    if (id === 'ceo') return { name: 'CEO', short: 'CEO', color: 'var(--brand)', role: 'CEO' }
    const a = agents.find((x) => x.id === id)
    return { name: a?.role ?? id, short: a?.short ?? id.slice(0, 2).toUpperCase(), color: a?.color ?? 'var(--text-subtlest)', role: a?.role ?? id }
  }
}

function renderText(text: string) {
  return text.split('\n').map((line, i) => {
    if (line.startsWith('Ek: ')) {
      return (
        <div key={i} className="chip msg-file">
          <FileUp size={12} strokeWidth={1.75} aria-hidden="true" />
          {line.slice(4)}
        </div>
      )
    }
    return (
      <div key={i}>
        {line.split(/(@[\w-]+)/g).map((part, j) =>
          part.startsWith('@') ? (
            <span key={j} className="msg-mention">
              {part}
            </span>
          ) : (
            <Fragment key={j}>{part}</Fragment>
          ),
        )}
      </div>
    )
  })
}

export function ChatPage() {
  const scope = useScope()
  const state = useStore()
  const { agents, chat, questions, approvals, decisions, specs, issues: tasks, issueStates, docs, customerView, sendMessage, diagrams: allDiagrams } = state
  const projects = scope.projects
  const scopeKey = scope.ids.join(',')
  /** Kapsam tek projeyse o kanal açık gelir; çoklu kapsamda ilk proje. */
  const defaultChannel = scope.single ?? scope.ids[0] ?? GENERAL
  const typing = state.typing
  const messageLinks = state.messageLinks
  const author = makeAuthor(agents)
  const [picked, setPicked] = useState<{ scope: string; id: string } | null>(null)
  const pickedValid = picked && picked.scope === scopeKey && (picked.id === GENERAL || scope.ids.includes(picked.id))
  const channel = pickedValid ? picked.id : defaultChannel
  const setChannel = (id: string) => setPicked({ scope: scopeKey, id })
  const [query, setQuery] = useState('')
  const [order, setOrder] = useState<'desc' | 'asc'>('desc')
  const [ctxOpen, setCtxOpen] = useState(true)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => cancelAgentReplies, [])

  const project = projects.find((p) => p.id === channel)
  const channelIds = useMemo(() => [...scope.ids, GENERAL], [scope.ids])
  const channelName = project ? project.title : 'Genel'

  const messages = useMemo(() => channelMessages(chat, channel), [chat, channel])
  const unread = useUnread(channelIds)

  const markRead = state.markChannelRead
  useEffect(() => {
    markRead(channel)
  }, [channel, messages.length, markRead])

  const items = useMemo<Item[]>(() => {
    const list: Item[] = messages.map((m) => ({ kind: 'msg', id: m.id, at: m.createdAt, m }))
    if (project) {
      for (const q of questions.filter((x) => x.projectId === channel && x.status !== 'decided' && x.status !== 'withdrawn')) list.push({ kind: 'card', id: `cq-${q.id}`, at: q.createdAt, author: q.askedBy, question: q })
      for (const a of approvals.filter((x) => x.projectId === channel)) list.push({ kind: 'card', id: `ca-${a.id}`, at: a.createdAt, author: a.requestedBy, approval: a })
    }
    return list.sort((a, b) => a.at.localeCompare(b.at))
  }, [messages, questions, approvals, channel, project])

  const previews = useMemo(() => {
    const map = new Map<string, Preview>()
    const tone = (s: string): LozengeTone => (['open', 'awaiting_signature', 'review', 'blocked'].includes(s) ? 'warn' : ['signed', 'done', 'answered', 'decided', 'accepted', 'published'].includes(s) ? 'done' : ['doing'].includes(s) ? 'prog' : 'def')
    for (const q of questions) map.set(q.key.toLowerCase(), { key: q.key, title: q.title, kind: 'soru', status: q.status === 'open' ? 'Cevap bekliyor' : q.status === 'withdrawn' ? 'Geri çekildi' : 'Cevaplandı', tone: q.status === 'open' ? 'q' : q.status === 'withdrawn' ? 'def' : 'done', to: `/sorular/${q.id}` })
    for (const s of specs) map.set(s.key.toLowerCase(), { key: s.key, title: s.title, kind: 'spec', status: s.status === 'signed' ? 'İmzalı' : s.status === 'awaiting_signature' ? 'İmza bekliyor' : 'Taslak', tone: tone(s.status), to: `/specler/${s.id}` })
    for (const d of decisions) map.set(d.key.toLowerCase(), { key: d.key, title: d.title, kind: 'karar', status: d.status === 'accepted' ? 'Kabul' : 'Önerildi', tone: tone(d.status), to: `/kararlar/${d.id}` })
    for (const t of tasks) map.set(t.key.toLowerCase(), { key: t.key, title: t.title, kind: 'iş', status: issueStates.find((x) => x.id === t.stateId)?.name ?? t.status, tone: tone(t.status), to: `/isler/${t.id}` })
    for (const d of docs.filter((x) => !x.isFolder)) map.set(d.key.toLowerCase(), { key: d.key, title: d.title, kind: 'belge', status: d.status === 'published' ? 'Yayında' : 'Taslak', tone: 'def', to: `/belgeler/${d.id}` })
    return map
  }, [questions, specs, decisions, tasks, issueStates, docs])

  const previewsFor = (text: string) => {
    const seen = new Set<string>()
    const out: Preview[] = []
    for (const k of text.match(KEY_RE) ?? []) {
      const p = previews.get(k.toLowerCase())
      if (p && !seen.has(p.key)) {
        seen.add(p.key)
        out.push(p)
      }
    }
    return out.slice(0, 3)
  }

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items.length, typing, channel])

  const send = (text: string) => {
    sendMessage(channel, text)
    state.scheduleAgentReply(channel, text)
  }

  const convert = (m: ChatMessage, kind: ConvertKind) => {
    const target = project ? channel : defaultChannel === GENERAL ? state.activeProjectId : defaultChannel
    const title = (m.text.trim().split('\n')[0] || 'Mesajdan').slice(0, 80)
    const input = { projectId: target, title, body: m.text, messageId: m.id }
    const made = kind === 'soru' ? state.createQuestion(input) : kind === 'gorev' ? state.createTask(input) : state.createDoc(input)
    if (!made) return // store reddetti (hata flag'i store'dan gelir)
    const key = made.key
    const label = kind === 'soru' ? 'Soru' : kind === 'gorev' ? 'İş' : 'Belge taslağı'
    pushFlag({ channel: kind === 'soru' ? 'soru' : 'basari', title: `${label} oluşturuldu · ${key}`, description: kind === 'belge' ? 'Mesajın özeti belge taslağı olarak kaydedildi.' : 'Mesajdan üretildi.' })
  }

  /** Mesajdan üretilen kaydın rozeti ve adresi (kayıt store'dan okunur). */
  const linkOf = (messageId: string) => {
    const l = messageLinks[messageId]
    if (!l) return null
    if (l.kind === 'soru') {
      const q = questions.find((x) => x.id === l.recordId)
      return q ? { key: q.key, to: `/sorular/${q.id}`, tone: 'q' as const } : null
    }
    if (l.kind === 'gorev') {
      const t = tasks.find((x) => x.id === l.recordId)
      return t ? { key: t.key, to: `/isler/${t.id}`, tone: 'prog' as const } : null
    }
    const d = docs.find((x) => x.id === l.recordId)
    return d ? { key: d.key, to: `/belgeler/${d.id}`, tone: 'prog' as const } : null
  }

  const inCtx = (pid: string) => (project ? pid === channel : scope.ids.includes(pid))
  const openQuestions = questions.filter((q) => q.status === 'open' && inCtx(q.projectId))
  const lastDecisions = decisions.filter((d) => d.status === 'accepted' && inCtx(d.projectId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3)
  const typingHere = typing && typing.channel === channel ? author(typing.agent).name : null

  const channels = [...projects.map((p) => ({ id: p.id, name: p.title, short: p.short, color: p.color })), { id: GENERAL, name: 'Genel', short: '', color: '' }]
  const diagrams = allDiagrams.filter((d) => (project ? d.projectId === channel : scope.ids.includes(d.projectId)))

  /** Mesaj araması: kapsamdaki tüm kanallar, tarihe göre. */
  const needle = query.trim().toLocaleLowerCase('tr')
  const results = useMemo(() => {
    if (!needle) return []
    const out: Array<{ m: ChatMessage; ch: string }> = []
    for (const ch of channelIds) for (const m of channelMessages(chat, ch)) if (m.text.toLocaleLowerCase('tr').includes(needle)) out.push({ m, ch })
    out.sort((a, b) => (order === 'desc' ? b.m.createdAt.localeCompare(a.m.createdAt) : a.m.createdAt.localeCompare(b.m.createdAt)))
    return out
  }, [needle, order, channelIds, chat])
  const openResult = (ch: string) => {
    setChannel(ch)
    setQuery('')
  }

  const rows = items.map((it, i) => {
    const prev = items[i - 1]
    const who = it.kind === 'msg' ? it.m.author : it.author
    const prevWho = prev ? (prev.kind === 'msg' ? prev.m.author : prev.author) : ''
    const sep = !prev || dayLabel(it.at) !== dayLabel(prev.at)
    const grouped = !sep && who === prevWho && new Date(it.at).getTime() - new Date(prev.at).getTime() < 5 * 60_000
    return { it, who, sep, grouped }
  })

  return (
    <div className="chat">
      <PageHeader
        title="Sohbet"
        description="CEO ile ajanlar arasında proje kanalları ve genel kanal."
        actions={
          <Button size="sm" variant="subtle" onClick={() => setCtxOpen((v) => !v)} aria-expanded={ctxOpen} aria-controls="chat-ctx">
            {ctxOpen ? <PanelRightClose size={16} strokeWidth={1.75} aria-hidden="true" /> : <PanelRightOpen size={16} strokeWidth={1.75} aria-hidden="true" />}
            Bağlam
          </Button>
        }
      />
      <div className={`chat-grid${ctxOpen ? ' ctx' : ''}`}>
        <nav className="chat-channels" aria-label="Kanallar">
          {channels.map((c) => (
            <button key={c.id} type="button" className="chat-ch" aria-current={c.id === channel ? 'true' : undefined} onClick={() => setChannel(c.id)}>
              {c.short ? <ProjectBadge short={c.short} color={c.color} size="sm" /> : <Hash size={14} strokeWidth={1.75} aria-hidden="true" />}
              <span className="chat-ch-name">{c.name}</span>
              <CountBadge value={unread[c.id] ?? 0} tone="n" />
              <span className="sr-only">{unread[c.id] ? `${unread[c.id]} okunmamış` : ''}</span>
            </button>
          ))}
        </nav>

        <section className="chat-main" aria-label={`${channelName} kanalı`}>
          {customerView ? (
            <EmptyState title="İç sohbet gizli" description="Müşteri görünümünde ajan sohbeti gösterilmez. Kapatmak için üst çubuktaki anahtarı kullanın." />
          ) : (
            <>
              <div className="chat-search" role="search">
                <Input aria-label="Mesajlarda ara" placeholder="Mesajlarda ara" icon={<Search size={14} strokeWidth={1.75} aria-hidden="true" />} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
                {needle && (
                  <Segmented
                    aria-label="Tarih sıralaması"
                    value={order}
                    onChange={setOrder}
                    options={[
                      { value: 'desc', label: 'En yeni' },
                      { value: 'asc', label: 'En eski' },
                    ]}
                  />
                )}
              </div>
              {needle ? (
                <div className="chat-log chat-results" role="region" aria-label="Arama sonuçları" aria-live="polite" tabIndex={0}>
                  {results.length === 0 ? (
                    <EmptyState title="Eşleşen mesaj yok" description="Başka bir sözcükle deneyin." />
                  ) : (
                    <ul className="chat-res-list">
                      {results.map(({ m, ch }) => {
                        const a = author(m.author)
                        const p = projects.find((x) => x.id === ch)
                        return (
                          <li key={m.id}>
                            <button type="button" className="chat-res" onClick={() => openResult(ch)}>
                              <span className="chat-res-meta">
                                {p ? <ProjectBadge short={p.short} color={p.color} size="sm" /> : <Hash size={14} strokeWidth={1.75} aria-hidden="true" />}
                                <b>{a.name}</b>
                                <time dateTime={m.createdAt} className="subtle">
                                  {dayLabel(m.createdAt)} {timeOfDay(m.createdAt)}
                                </time>
                              </span>
                              <span className="chat-res-text">{m.text}</span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              ) : (
              <div className="chat-log" ref={logRef} role="log" aria-live="polite" aria-label="Mesajlar" tabIndex={0}>
                {items.length === 0 && <EmptyState title="Henüz mesaj yok" description="İlk mesajı yazın ya da @ ile bir ajanı anın." />}
                {rows.map(({ it, who, sep, grouped }) => {
                  const day = dayLabel(it.at)
                  const a = author(who)
                  const mine = who === 'ceo'
                  return (
                    <Fragment key={it.id}>
                      {sep && (
                        <div className="chat-day" role="separator" aria-label={day}>
                          <span>{day}</span>
                        </div>
                      )}
                      <article className={`msg${mine ? ' mine' : ''}${grouped ? ' grouped' : ''}`} aria-label={`${a.name}, ${timeOfDay(it.at)}`}>
                        <div className="msg-av">{!grouped && <Avatar label={a.short} color={a.color} title={a.name} />}</div>
                        <div className="msg-body">
                          {!grouped && (
                            <div className="msg-meta">
                              <b>{a.name}</b>
                              {!mine && <span className="subtle">ajan</span>}
                              <time dateTime={it.at} className="subtle">
                                {timeOfDay(it.at)}
                              </time>
                            </div>
                          )}
                          {it.kind === 'msg' ? (
                            <>
                              <div className="msg-text">{renderText(it.m.text)}</div>
                              {it.m.diagramId && <DiagramPreview diagramId={it.m.diagramId} />}
                              {previewsFor(it.m.text).map((p) => (
                                <LinkPreview key={p.key} p={p} />
                              ))}
                              {linkOf(it.m.id) && (
                                <Link className="msg-conv" to={linkOf(it.m.id)!.to}>
                                  <Lozenge tone={linkOf(it.m.id)!.tone}>{linkOf(it.m.id)!.key}</Lozenge> oluşturuldu
                                </Link>
                              )}
                            </>
                          ) : it.question ? (
                            <QuestionCard question={it.question} />
                          ) : it.approval ? (
                            <ApprovalCard approval={it.approval} />
                          ) : null}
                        </div>
                        {it.kind === 'msg' && (
                          <Menu
                            label="Mesaj eylemleri"
                            align="right"
                            trigger={(p) => (
                              <Button {...p} icon variant="subtle" size="sm" className="msg-act" aria-label="Mesaj eylemleri">
                                <MoreHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
                              </Button>
                            )}
                            items={[
                              { id: 'soru', label: 'Soruya dönüştür', icon: HelpCircle, onSelect: () => convert(it.m, 'soru') },
                              { id: 'gorev', label: 'İşe dönüştür', icon: ListPlus, onSelect: () => convert(it.m, 'gorev') },
                              { id: 'belge', label: 'Özetle → belge', icon: ScrollText, onSelect: () => convert(it.m, 'belge') },
                            ]}
                          />
                        )}
                      </article>
                    </Fragment>
                  )
                })}
                <div className="chat-typing" role="status" aria-live="polite">
                  {typingHere && (
                    <>
                      <span className="chat-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      Ajan yazıyor… ({typingHere})
                    </>
                  )}
                </div>
              </div>
              )}
              <Composer onSend={send} />
            </>
          )}
        </section>

        {ctxOpen && (
          <aside id="chat-ctx" className="chat-ctx" aria-label="Bağlam paneli">
            <h2 className="chat-ctx-h">
              Açık sorular <CountBadge value={openQuestions.length} tone="q" hideZero={false} />
            </h2>
            {openQuestions.length === 0 ? (
              <p className="subtle">Açık soru yok.</p>
            ) : (
              <ul className="chat-ctx-list">
                {openQuestions.map((q) => (
                  <li key={q.id}>
                    <Link to={`/sorular/${q.id}`}>
                      <span className="cc-key">{q.key}</span> {q.title}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <h2 className="chat-ctx-h">Son kararlar</h2>
            {lastDecisions.length === 0 ? (
              <p className="subtle">Henüz karar yok.</p>
            ) : (
              <ul className="chat-ctx-list">
                {lastDecisions.map((d) => (
                  <li key={d.id}>
                    <Link to={`/kararlar/${d.id}`}>
                      <span className="cc-key">{d.key}</span> {d.title}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {diagrams.length > 0 && (
              <>
                <h2 className="chat-ctx-h">Diyagramlar</h2>
                <ul className="chat-ctx-list">
                  {diagrams.map((d) => (
                    <li key={d.id}>
                      <Link to={`/mimari?d=${d.id}&p=${d.projectId}`}>{d.title}</Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
