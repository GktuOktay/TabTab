import { extractKeyCandidates, extractMentions, validateChatText, type Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { notFound } from '../core/errors.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError, denyToError } from '../http/problem.js'
import { auditDiff } from '../work/common.js'

// Sohbet (spec-0002 K-40..K-44). Kanal görünürlüğü her sorguda sunucuda uygulanır: müşteri görünümü hiçbir kanal görmez,
// ajan yalnız token projelerinin kanallarını ve kendi DM'ini görür. SQL yalnız bu dosyada (Scope ile).

export interface ChannelRow {
  id: string
  kind: 'project' | 'dm'
  project_id: string | null
  agent_id: string | null
  created_at: string
}

export interface MessageRow {
  seq: number
  id: string
  channel_id: string
  author: string
  body: string
  mentions: string
  links: string
  created_at: string
}

export interface ChatLink {
  type: string
  id: string
  key: string
}

export interface MessageView {
  id: string
  seq: number
  channelId: string
  author: string
  text: string
  mentions: string[]
  links: ChatLink[]
  createdAt: string
}

export interface ChannelView {
  id: string
  kind: 'project' | 'dm'
  projectId: string | null
  agentId: string | null
  name: string
  unread: number
  lastMessageAt: string | null
  lastSeq: number
}

export const mapMessage = (r: MessageRow): MessageView => ({ id: r.id, seq: r.seq, channelId: r.channel_id, author: r.author, text: r.body, mentions: JSON.parse(r.mentions) as string[], links: JSON.parse(r.links) as ChatLink[], createdAt: r.created_at })

const readerOf = (p: Principal): string => (p.kind === 'agent' ? `agent:${p.agentId}` : 'ceo')
const authorOf = (p: Principal): string => (p.kind === 'agent' ? p.agentId : 'ceo')
const MAX_PAGE = 200

/** Anahtar eki → (tablo, anahtar sütunu). Proje içinde çözülür; `spec` küreseldir (projeden bağımsız `spec-nnnn`). */
const LINK_TABLES: Array<{ type: string; table: string; match: RegExp }> = [
  { type: 'issue', table: 'issue', match: /^[A-Z][A-Z0-9]{1,9}-\d+$/ },
  { type: 'question', table: 'question', match: /^[A-Z][A-Z0-9]{1,9}-S\d+$/ },
  { type: 'decision', table: 'decision', match: /^[A-Z][A-Z0-9]{1,9}-D\d+$/ },
  { type: 'expectation', table: 'expectation', match: /^[A-Z][A-Z0-9]{1,9}-B\d+$/ },
  { type: 'approval', table: 'approval', match: /^[A-Z][A-Z0-9]{1,9}-ONY\d+$/ },
  { type: 'spec', table: 'spec', match: /^spec-\d{4}$/ },
]

export class ChatService {
  constructor(private readonly d: CoreDeps) {}

  /* ---------- kapsam ---------- */

  /** Müşteri görünümü sohbeti hiç görmez (V-2, F-41). */
  private assertChatVisible(p: Principal): void {
    if (p.kind === 'ceo' && p.customerView) throw notFound()
    if (p.kind === 'system') throw notFound()
  }

  private channelRow(id: string): ChannelRow | null {
    return (this.d.db.prepare('SELECT * FROM chat_channel WHERE id = ?').get(id) as ChannelRow | undefined) ?? null
  }

  /** Kanal principal'a görünür mü (ajan: token projesi ya da kendi DM'i). */
  private canSee(p: Principal, ch: ChannelRow): boolean {
    if (p.kind === 'ceo') return !p.customerView
    if (p.kind !== 'agent') return false
    if (ch.kind === 'dm') return ch.agent_id === p.agentId
    const proj = this.d.db.prepare('SELECT id, code, visibility FROM project WHERE id = ?').get(ch.project_id) as { id: string; code: string; visibility: string } | undefined
    return proj !== undefined && Scope.of(p).canSeeProject(proj)
  }

  private visibleChannel(p: Principal, id: string): ChannelRow {
    this.assertChatVisible(p)
    const ch = this.channelRow(id)
    if (!ch || !this.canSee(p, ch)) throw notFound()
    return ch
  }

  /** Eksik kanalları tembel oluşturur (işlem dışı, denetimsiz konut işlemi). */
  private ensureChannels(p: Principal): void {
    const { db, ids, clock } = this.d
    const now = clock.nowIso()
    const scope = Scope.of(p)
    const w = scope.where({ project: 'p.id', code: 'p.code' }, { isProject: true })
    const projects = db.prepare(`SELECT p.id FROM project p WHERE ${w.sql} AND p.id NOT IN (SELECT project_id FROM chat_channel WHERE kind = 'project')`).all(...w.params) as Array<{ id: string }>
    const insP = db.prepare("INSERT OR IGNORE INTO chat_channel (id, kind, project_id, agent_id, created_at) VALUES (?, 'project', ?, NULL, ?)")
    for (const r of projects) insP.run(ids.next('ch'), r.id, now)
    const agents =
      p.kind === 'agent'
        ? [{ id: p.agentId }]
        : (db.prepare("SELECT id FROM agent WHERE id NOT IN (SELECT agent_id FROM chat_channel WHERE kind = 'dm')").all() as Array<{ id: string }>)
    const insD = db.prepare("INSERT OR IGNORE INTO chat_channel (id, kind, project_id, agent_id, created_at) VALUES (?, 'dm', NULL, ?, ?)")
    for (const a of agents) insD.run(ids.next('ch'), a.id, now)
  }

  private cursorOf(reader: string, channelId: string): number {
    return ((this.d.db.prepare('SELECT last_seq AS s FROM chat_read_cursor WHERE reader = ? AND channel_id = ?').get(reader, channelId) as { s: number } | undefined)?.s ?? 0)
  }

  private maxSeq(channelId: string): number {
    return ((this.d.db.prepare('SELECT MAX(seq) AS s FROM chat_message WHERE channel_id = ?').get(channelId) as { s: number | null }).s ?? 0)
  }

  private unreadOf(p: Principal, channelId: string): number {
    const me = authorOf(p)
    return (this.d.db.prepare('SELECT COUNT(*) AS c FROM chat_message WHERE channel_id = ? AND seq > ? AND author <> ?').get(channelId, this.cursorOf(readerOf(p), channelId), me) as { c: number }).c
  }

  /* ---------- okuma ---------- */

  listChannels(p: Principal): { items: ChannelView[]; totalUnread: number } {
    this.assertChatVisible(p)
    this.ensureChannels(p)
    const { db } = this.d
    const rows = db.prepare('SELECT * FROM chat_channel ORDER BY kind, created_at, id').all() as ChannelRow[]
    const items: ChannelView[] = []
    for (const ch of rows) {
      if (!this.canSee(p, ch)) continue
      const last = db.prepare('SELECT seq, created_at FROM chat_message WHERE channel_id = ? ORDER BY seq DESC LIMIT 1').get(ch.id) as { seq: number; created_at: string } | undefined
      let name: string
      if (ch.kind === 'project') name = (db.prepare('SELECT title FROM project WHERE id = ?').get(ch.project_id) as { title: string }).title
      else name = p.kind === 'agent' ? 'CEO' : ((db.prepare('SELECT display_name FROM agent WHERE id = ?').get(ch.agent_id) as { display_name: string }).display_name)
      items.push({ id: ch.id, kind: ch.kind, projectId: ch.project_id, agentId: ch.agent_id, name, unread: this.unreadOf(p, ch.id), lastMessageAt: last?.created_at ?? null, lastSeq: last?.seq ?? 0 })
    }
    // Projeler önce (ad sırası), sonra DM'ler; sohbet olan üstte değil, sabit düzen (liste titremez).
    items.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'tr') : a.kind === 'project' ? -1 : 1))
    return { items, totalUnread: items.reduce((n, c) => n + c.unread, 0) }
  }

  unread(p: Principal): { totalUnread: number; channels: Array<{ id: string; unread: number }> } {
    const r = this.listChannels(p)
    return { totalUnread: r.totalUnread, channels: r.items.map((c) => ({ id: c.id, unread: c.unread })) }
  }

  /** Kanal kimliği: `channelId` ya da (ajan MCP) `projectId` / DM. */
  resolveChannel(p: Principal, ref: { channelId?: string | undefined; projectId?: string | undefined }): ChannelRow {
    this.assertChatVisible(p)
    if (ref.channelId) return this.visibleChannel(p, ref.channelId)
    this.ensureChannels(p)
    if (ref.projectId === undefined) {
      if (p.kind !== 'agent') throw notFound()
      return this.d.db.prepare("SELECT * FROM chat_channel WHERE kind = 'dm' AND agent_id = ?").get(p.agentId) as ChannelRow
    }
    const project = this.d.repo.projectByRef(Scope.of(p), ref.projectId)
    if (!project) throw notFound()
    const ch = this.d.db.prepare("SELECT * FROM chat_channel WHERE kind = 'project' AND project_id = ?").get(project.id) as ChannelRow | undefined
    if (!ch) throw notFound()
    return ch
  }

  /**
   * Mesajlar. `since` verilirse artan sırada `seq > since` (ajan okuma); yoksa kanalın son `limit` mesajı
   * (`before` ile eskiye sayfalama), her durumda eskiden yeniye döner.
   */
  listMessages(p: Principal, channelId: string, q: { before?: number | undefined; since?: number | undefined; limit?: number | undefined }): { channelId: string; items: MessageView[]; nextBefore: number | null; lastSeq: number } {
    const ch = this.visibleChannel(p, channelId)
    const limit = Math.min(Math.max(q.limit ?? 50, 1), MAX_PAGE)
    const { db } = this.d
    let rows: MessageRow[]
    let nextBefore: number | null = null
    if (q.since !== undefined) {
      rows = db.prepare('SELECT * FROM chat_message WHERE channel_id = ? AND seq > ? ORDER BY seq LIMIT ?').all(ch.id, q.since, limit) as MessageRow[]
    } else {
      const desc = db.prepare('SELECT * FROM chat_message WHERE channel_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?').all(ch.id, q.before ?? Number.MAX_SAFE_INTEGER, limit + 1) as MessageRow[]
      if (desc.length > limit) {
        desc.pop()
        nextBefore = desc[desc.length - 1]!.seq
      }
      rows = desc.reverse()
    }
    return { channelId: ch.id, items: rows.map(mapMessage), nextBefore, lastSeq: this.maxSeq(ch.id) }
  }

  /** Ajan okuma özeti: saklı imleç `since` yoksa kullanılır; imleci İLERLETMEZ (en az bir kez teslim). */
  readMessages(p: Principal, ref: { projectId?: string | undefined }, q: { since?: number | undefined; limit?: number | undefined }): { channelId: string; items: MessageView[]; cursor: number } {
    const ch = this.resolveChannel(p, ref)
    const from = q.since ?? this.cursorOf(readerOf(p), ch.id)
    const r = this.listMessages(p, ch.id, { since: from, limit: q.limit })
    return { channelId: ch.id, items: r.items, cursor: r.items.length ? r.items[r.items.length - 1]!.seq : from }
  }

  /* ---------- imleç (K-43) ---------- */

  /** İmleç geri gitmez ve kanaldaki en büyük `seq`'i aşmaz. */
  advance(p: Principal, channelId: string, upTo: number | undefined): { cursor: number; unread: number } {
    const ch = this.visibleChannel(p, channelId)
    const target = Math.min(upTo ?? Number.MAX_SAFE_INTEGER, this.maxSeq(ch.id))
    const reader = readerOf(p)
    this.d.db.prepare('INSERT INTO chat_read_cursor (reader, channel_id, last_seq) VALUES (?, ?, ?) ON CONFLICT (reader, channel_id) DO UPDATE SET last_seq = MAX(last_seq, excluded.last_seq)').run(reader, ch.id, target)
    // Diğer sekmeler okunmamış rozetini yenilesin (olay yükü kimlik içerir, metin değil).
    this.d.events.record({ type: 'record.changed', projectId: ch.project_id, payload: { type: 'channel', id: ch.id } })
    return { cursor: this.cursorOf(reader, ch.id), unread: this.unreadOf(p, ch.id) }
  }

  /* ---------- yazma (K-40, K-41, K-42) ---------- */

  send(ctx: WriteCtx, ref: { channelId?: string | undefined; projectId?: string | undefined }, text: string): Written<MessageView> {
    return this.d.uow.write(ctx, (tx) => {
      const p = ctx.principal
      const ch = this.resolveChannel(p, ref)
      const v = validateChatText(text)
      if (!v.ok) throw denyToError(v)
      const { db, ids, clock } = this.d
      const known = new Set((db.prepare('SELECT id FROM agent').all() as Array<{ id: string }>).map((a) => a.id))
      const mentions = extractMentions(v.text, known)
      const links = ch.kind === 'project' ? this.resolveLinks(ch.project_id!, v.text) : []
      const id = ids.next('ms')
      const info = db.prepare('INSERT INTO chat_message (id, channel_id, author, body, mentions, links, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, ch.id, authorOf(p), v.text, JSON.stringify(mentions), JSON.stringify(links), clock.nowIso())
      const seq = Number(info.lastInsertRowid)
      tx.audit({
        action: 'sendMessage',
        recordType: 'message',
        recordId: id,
        ...auditDiff(null, { channelId: ch.id, seq, chars: v.text.length, mentions }),
        summary: ch.kind === 'dm' ? `DM mesajı (${ch.agent_id})` : 'Proje kanalına mesaj',
      })
      // Yazarın kendi imleci ilerler (kendi mesajı okunmamış sayılmaz zaten; imleç yalnız karşı mesajları kapsar).
      this.d.events.record({ type: 'message', projectId: ch.project_id, payload: { channelId: ch.id, projectId: ch.project_id, seq, author: authorOf(p) } })
      return mapMessage(db.prepare('SELECT * FROM chat_message WHERE seq = ?').get(seq) as MessageRow)
    })
  }

  private resolveLinks(projectId: string, text: string): ChatLink[] {
    const out: ChatLink[] = []
    for (const key of extractKeyCandidates(text)) {
      const t = LINK_TABLES.find((x) => x.match.test(key))
      if (!t) continue
      // Tablo adı sabit listeden gelir (kullanıcı girdisi değil); anahtar bağlı parametredir.
      const sql = t.type === 'spec' ? `SELECT id, key FROM ${t.table} WHERE key = ?` : `SELECT id, key FROM ${t.table} WHERE key = ? AND project_id = ?`
      const row = (this.d.db.prepare(sql).get(...(t.type === 'spec' ? [key] : [key, projectId])) as { id: string; key: string } | undefined) ?? undefined
      if (row && !out.some((l) => l.id === row.id)) out.push({ type: t.type, id: row.id, key: row.key })
    }
    return out
  }
}

export { AppError }
