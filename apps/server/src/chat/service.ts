import type { z } from 'zod'
import type { ChatRecordTypeName, ConvertMessageInput } from '@tabtab/api-contract'
import { authorize, extractKeyCandidates, extractMentions, mentionsCeo, validateChatText } from '@tabtab/domain'
import type { Principal } from '@tabtab/domain'
import type { ApprovalService } from '../approvals/service.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, validation } from '../core/errors.js'
import { Scope, assertProjectRowWritable, assertProjectWritable } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import type { DocsService } from '../docs/service.js'
import { AppError, denyToError } from '../http/problem.js'
import type { MiscService } from '../misc/service.js'
import type { QuestionService } from '../questions/service.js'
import { actorLabel, auditDiff } from '../work/common.js'
import type { IssueService } from '../work/issues.js'

// Sohbet (spec-0002 K-40..K-44). Kanal görünürlüğü her sorguda sunucuda uygulanır: müşteri görünümü hiçbir kanal görmez,
// ajan yalnız token projelerinin kanallarını ve kendi DM'ini görür. SQL yalnız bu dosyada (Scope ile).

export interface ChannelRow {
  id: string
  kind: 'project' | 'dm' | 'general' | 'record'
  project_id: string | null
  agent_id: string | null
  created_at: string
  record_type: ChatRecordTypeName | null
  record_id: string | null
}

export interface MessageRow {
  seq: number
  id: string
  channel_id: string
  author: string
  body: string
  mentions: string
  links: string
  attachments: string
  created_at: string
}

export interface ChatLink {
  type: string
  id: string
  key: string
}

export interface ChatAttachmentView {
  id: string
  name: string
  mime: string
  size: number
  sha256: string
  url: string
}

/** İç kayıt önizlemesi (başlık ajan yazımı olabilir: istemci düz metin gösterir). */
export interface ChatRefView {
  type: string
  id: string
  key: string
  title: string
  status: string
  projectId: string
  /** Arşivli projedeki kayıt: yalnız CEO'ya döner (ajan ve müşteri görünümünde bağ hiç dönmez). */
  archived?: true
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
  attachments: ChatAttachmentView[]
  previews: ChatRefView[]
  derived: ChatRefView[]
}

type MessageBase = Omit<MessageView, 'previews' | 'derived'>

export interface ChannelView {
  id: string
  kind: 'project' | 'dm' | 'general' | 'record'
  /** Yalnız kayıt kanalında (kind = 'record'). */
  record: { type: ChatRecordTypeName; id: string; key: string; title: string; status: string } | null
  projectId: string | null
  agentId: string | null
  name: string
  unread: number
  lastMessageAt: string | null
  lastSeq: number
}

export const mapMessage = (r: MessageRow): MessageBase => ({
  id: r.id,
  seq: r.seq,
  channelId: r.channel_id,
  author: r.author,
  text: r.body,
  mentions: JSON.parse(r.mentions) as string[],
  links: JSON.parse(r.links) as ChatLink[],
  createdAt: r.created_at,
  attachments: JSON.parse(r.attachments) as ChatAttachmentView[],
})

const readerOf = (p: Principal): string => (p.kind === 'agent' ? `agent:${p.agentId}` : 'ceo')
const authorOf = (p: Principal): string => (p.kind === 'agent' ? p.agentId : 'ceo')
const MAX_PAGE = 200

/** Kayıt kanalı türü → tablo (sabit liste; kullanıcı girdisi SQL'e girmez). */
export const RECORD_TABLE: Record<ChatRecordTypeName, string> = { issue: 'issue', question: 'question', spec: 'spec', diagram: 'diagram', approval: 'approval', document: 'document', requirement: 'requirement' }

/** Anahtar eki → (tablo, anahtar sütunu). Proje içinde çözülür; `spec` küreseldir (projeden bağımsız `spec-nnnn`). */
const LINK_TABLES: Array<{ type: string; table: string; match: RegExp }> = [
  { type: 'issue', table: 'issue', match: /^[A-Z][A-Z0-9]{1,9}-\d+$/ },
  { type: 'question', table: 'question', match: /^[A-Z][A-Z0-9]{1,9}-S\d+$/ },
  { type: 'decision', table: 'decision', match: /^[A-Z][A-Z0-9]{1,9}-D\d+$/ },
  { type: 'expectation', table: 'expectation', match: /^[A-Z][A-Z0-9]{1,9}-B\d+$/ },
  { type: 'approval', table: 'approval', match: /^[A-Z][A-Z0-9]{1,9}-ONY\d+$/ },
  { type: 'spec', table: 'spec', match: /^spec-\d{4}$/ },
  { type: 'document', table: 'document', match: /^[A-Z][A-Z0-9]{1,9}-DOK\d+$/ },
]

/** Önizleme/geri bağ tablo adları sabit listedir (kullanıcı girdisi SQL'e girmez). */
const REF_TABLE: Record<string, string> = { issue: 'issue', question: 'question', decision: 'decision', expectation: 'expectation', approval: 'approval', spec: 'spec', document: 'document' }

const MAX_ATTACHMENTS = 5
const CONVERT_ACTION = { question: 'createQuestion', expectation: 'createExpectation', approval: 'requestApproval', issue: 'createIssue', document: 'createDoc' } as const
type ConvertInput = z.infer<typeof ConvertMessageInput>

/** Mesajdan kayıt üretmek için gereken servisler (services.ts bağlar). */
export interface ChatConvertDeps {
  questions: QuestionService
  misc: MiscService
  approvals: ApprovalService
  issues: IssueService
  docs: DocsService
}

export class ChatService {
  constructor(
    private readonly d: CoreDeps,
    private readonly c?: ChatConvertDeps,
  ) {}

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
  private canSee(p: Principal, ch: ChannelRow, scope: Scope = Scope.of(p)): boolean {
    if (p.kind === 'ceo' && p.customerView) return false
    if (p.kind !== 'ceo' && p.kind !== 'agent') return false
    // Genel kanal projesizdir: yalnız tüm projelere token'ı olan ajan görür (kapsamlı ajan başka proje konuşmalarını okumasın).
    if (ch.kind === 'general') return p.kind === 'ceo' || p.projects === '*' || p.projects.includes('*')
    if (ch.kind === 'dm') return p.kind === 'ceo' || ch.agent_id === p.agentId
    const proj = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(ch.project_id) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    return proj !== undefined && scope.canSeeProject(proj)
  }

  /**
   * Kimlikle kanal (spec-0018 K-2/REQ-4): `read` arşivli projenin kanalını yalnız CEO'ya açar (ajan/müşteri 404);
   * `write` arşivliyi (kapsamdaki) herkese gösterir ki çağıran 409 `project_archived` alsın, kapsam dışı ajan yine 404 alır.
   */
  private visibleChannel(p: Principal, id: string, mode: 'read' | 'write' = 'read'): ChannelRow {
    this.assertChatVisible(p)
    const ch = this.channelRow(id)
    const scope = mode === 'write' ? Scope.of(p).forWriteGuard() : Scope.of(p).withArchived()
    if (!ch || !this.canSee(p, ch, scope)) throw notFound()
    if (mode === 'write') assertProjectWritable(this.d.db, ch.project_id)
    return ch
  }

  /** Eksik kanalları tembel oluşturur (işlem dışı, denetimsiz konut işlemi). */
  private ensureChannels(p: Principal): void {
    const { db, ids, clock } = this.d
    const now = clock.nowIso()
    const scope = Scope.of(p)
    const w = scope.where({ project: 'p.id', code: 'p.code' }, { isProject: true })
    const projects = db.prepare(`SELECT p.id FROM project p WHERE ${w.sql} AND p.id NOT IN (SELECT project_id FROM chat_channel WHERE kind = 'project')`).all(...w.params) as Array<{ id: string }>
    const insP = db.prepare("INSERT INTO chat_channel (id, kind, project_id, agent_id, created_at) VALUES (?, 'project', ?, NULL, ?) ON CONFLICT DO NOTHING")
    for (const r of projects) insP.run(ids.next('ch'), r.id, now)
    if (!db.prepare("SELECT 1 FROM chat_channel WHERE kind = 'general'").get()) db.prepare("INSERT INTO chat_channel (id, kind, project_id, agent_id, created_at) VALUES (?, 'general', NULL, NULL, ?) ON CONFLICT DO NOTHING").run(ids.next('ch'), now)
    const agents =
      p.kind === 'agent'
        ? [{ id: p.agentId }]
        : (db.prepare("SELECT id FROM agent WHERE id NOT IN (SELECT agent_id FROM chat_channel WHERE kind = 'dm')").all() as Array<{ id: string }>)
    const insD = db.prepare("INSERT INTO chat_channel (id, kind, project_id, agent_id, created_at) VALUES (?, 'dm', NULL, ?, ?) ON CONFLICT DO NOTHING")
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
      items.push(this.viewOf(p, ch))
    }
    // Genel kanal en üstte, sonra projeler (ad sırası), sonra DM'ler; sabit düzen (liste titremez). Kayıt sohbetleri en sonda, son etkinliğe göre.
    const rank = { general: 0, project: 1, dm: 2, record: 3 } as const
    items.sort((a, b) => {
      if (a.kind !== b.kind) return rank[a.kind] - rank[b.kind]
      if (a.kind === 'record') return (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '') || a.id.localeCompare(b.id)
      return a.name.localeCompare(b.name, 'tr')
    })
    return { items, totalUnread: items.reduce((n, c) => n + c.unread, 0) }
  }

  private viewOf(p: Principal, ch: ChannelRow): ChannelView {
    const { db } = this.d
    const last = db.prepare('SELECT seq, created_at FROM chat_message WHERE channel_id = ? ORDER BY seq DESC LIMIT 1').get(ch.id) as { seq: number; created_at: string } | undefined
    let name: string
    let record: ChannelView['record'] = null
    if (ch.kind === 'general') name = 'Genel'
    else if (ch.kind === 'project') name = (db.prepare('SELECT title FROM project WHERE id = ?').get(ch.project_id) as { title: string }).title
    else if (ch.kind === 'record') {
      const r = db.prepare(`SELECT id, key, title, status FROM ${RECORD_TABLE[ch.record_type!]} WHERE id = ?`).get(ch.record_id) as { id: string; key: string; title: string; status: string } | undefined
      record = { type: ch.record_type!, id: ch.record_id!, key: r?.key ?? '?', title: r?.title ?? '', status: r?.status ?? '' }
      name = `${record.key} · ${record.title}`
    } else name = p.kind === 'agent' ? 'CEO' : ((db.prepare('SELECT display_name FROM agent WHERE id = ?').get(ch.agent_id) as { display_name: string }).display_name)
    return { id: ch.id, kind: ch.kind, projectId: ch.project_id, agentId: ch.agent_id, name, record, unread: this.unreadOf(p, ch.id), lastMessageAt: last?.created_at ?? null, lastSeq: last?.seq ?? 0 }
  }

  /**
   * Kayıt sohbeti: kayıt başına tek kanal, yoksa oluşturulur (idempotent; yarışta UNIQUE + ON CONFLICT DO NOTHING). Kayıt çağıranın kapsamında
   * görünmüyorsa 404; müşteri görünümü sohbeti hiç görmez. Kanal oluşturma `ensureChannels` gibi denetimsiz konut işlemidir.
   */
  recordChannel(p: Principal, input: { recordType: ChatRecordTypeName; recordId: string }): ChannelView {
    this.assertChatVisible(p)
    const table = RECORD_TABLE[input.recordType]
    const scope = Scope.of(p).forWriteGuard() // kanal oluşturma yazmadır: arşivli kaydın projesi bulunur, aşağıda 409 verilir
    const rows = this.d.db.prepare(`SELECT id, project_id FROM ${table} WHERE id = ? OR key = ? ORDER BY (id = ?) DESC`).all(input.recordId, input.recordId, input.recordId) as Array<{ id: string; project_id: string }>
    const projStmt = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?')
    const rec = rows.find((r) => {
      const proj = projStmt.get(r.project_id) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
      return proj !== undefined && scope.canSeeProject(proj)
    })
    if (!rec) throw notFound()
    assertProjectWritable(this.d.db, rec.project_id)
    const find = (): ChannelRow | undefined => this.d.db.prepare("SELECT * FROM chat_channel WHERE kind = 'record' AND record_type = ? AND record_id = ?").get(input.recordType, rec.id) as ChannelRow | undefined
    let ch = find()
    if (!ch) {
      this.d.db.prepare("INSERT INTO chat_channel (id, kind, project_id, agent_id, created_at, record_type, record_id) VALUES (?, 'record', ?, NULL, ?, ?, ?) ON CONFLICT DO NOTHING").run(this.d.ids.next('ch'), rec.project_id, this.d.clock.nowIso(), input.recordType, rec.id)
      ch = find()!
    }
    return this.viewOf(p, ch)
  }

  unread(p: Principal): { totalUnread: number; channels: Array<{ id: string; unread: number }> } {
    const r = this.listChannels(p)
    return { totalUnread: r.totalUnread, channels: r.items.map((c) => ({ id: c.id, unread: c.unread })) }
  }

  /** Kanal kimliği: `channelId` ya da (ajan MCP) `projectId` / DM. */
  resolveChannel(p: Principal, ref: { channelId?: string | undefined; projectId?: string | undefined }, mode: 'read' | 'write' = 'read'): ChannelRow {
    this.assertChatVisible(p)
    if (ref.channelId) return this.visibleChannel(p, ref.channelId, mode)
    this.ensureChannels(p)
    if (ref.projectId === undefined) {
      if (p.kind !== 'agent') throw notFound()
      return this.d.db.prepare("SELECT * FROM chat_channel WHERE kind = 'dm' AND agent_id = ?").get(p.agentId) as ChannelRow
    }
    // Okuma: tek adlandırılan arşivli proje yalnız CEO'ya (REQ-4). Yazma: arşivli proje bulunur ve 409 verir (kapsam dışı ajan 404).
    const project = this.d.repo.projectByRef(mode === 'write' ? Scope.of(p).forWriteGuard() : Scope.of(p).withArchived(), ref.projectId)
    if (!project) throw notFound()
    if (mode === 'write') assertProjectRowWritable(project)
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
    return { channelId: ch.id, items: this.decorate(p, rows), nextBefore, lastSeq: this.maxSeq(ch.id) }
  }

  /** Ajan okuma özeti: saklı imleç `since` yoksa kullanılır; imleci İLERLETMEZ (en az bir kez teslim). */
  readMessages(p: Principal, ref: { projectId?: string | undefined; channelId?: string | undefined }, q: { since?: number | undefined; limit?: number | undefined }): { channelId: string; items: MessageView[]; cursor: number } {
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
    this.d.db.prepare('INSERT INTO chat_read_cursor (reader, channel_id, last_seq) VALUES (?, ?, ?) ON CONFLICT (reader, channel_id) DO UPDATE SET last_seq = CASE WHEN excluded.last_seq > chat_read_cursor.last_seq THEN excluded.last_seq ELSE chat_read_cursor.last_seq END').run(reader, ch.id, target)
    // Diğer sekmeler okunmamış rozetini yenilesin (olay yükü kimlik içerir, metin değil).
    this.d.events.record({ type: 'record.changed', projectId: ch.project_id, payload: { type: 'channel', id: ch.id } })
    return { cursor: this.cursorOf(reader, ch.id), unread: this.unreadOf(p, ch.id) }
  }

  /* ---------- yazma (K-40, K-41, K-42) ---------- */

  /** Mesaj satırlarını görünüm modeline çevirir: bağ önizlemeleri ve üretilen kayıtlar bakan principal'ın kapsamıyla çözülür. */
  private decorate(p: Principal, rows: MessageRow[]): MessageView[] {
    const bySrc = new Map<string, Array<{ record_type: string; record_id: string }>>()
    if (rows.length) {
      const src = this.d.db
        .prepare(`SELECT message_id, record_type, record_id FROM chat_message_source WHERE message_id IN (${rows.map(() => '?').join(',')}) ORDER BY created_at, id`)
        .all(...rows.map((r) => r.id)) as Array<{ message_id: string; record_type: string; record_id: string }>
      for (const s of src) bySrc.set(s.message_id, [...(bySrc.get(s.message_id) ?? []), s])
    }
    const scope = Scope.of(p)
    return rows.map((r) => {
      const base = mapMessage(r)
      const previews = base.links.map((l) => this.refOf(scope, l.type, l.id)).filter((x): x is ChatRefView => x !== null)
      const derived = (bySrc.get(r.id) ?? []).map((s) => this.refOf(scope, s.record_type, s.record_id)).filter((x): x is ChatRefView => x !== null)
      return { ...base, previews, derived }
    })
  }

  /** İç kayıt özeti (yalnız sunucu kayıtları; dış adres çekilmez). Projesi kapsam dışıysa `null`. */
  private refOf(scope: Scope, type: string, id: string): ChatRefView | null {
    const table = REF_TABLE[type]
    if (!table) return null
    const row = this.d.db.prepare(`SELECT id, key, title, status, project_id FROM ${table} WHERE id = ?`).get(id) as { id: string; key: string; title: string; status: string; project_id: string } | undefined
    if (!row) return null
    const proj = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(row.project_id) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    // CEO arşivli projedeki kaydın önizlemesini `archived: true` ile görür (GET /refs gibi); ajan ve müşteri görünümünde `withArchived` etkisizdir, bağ düşer.
    if (!proj || !scope.withArchived().canSeeProject(proj)) return null
    return { type, id: row.id, key: row.key, title: row.title, status: row.status, projectId: row.project_id, ...(proj.archived_at !== null ? { archived: true as const } : {}) }
  }

  /** Ekler: yazarın kendi yüklediği, bu kanalın projesine (DM/genelde projesiz) ait `attachment` dosyaları. */
  private resolveAttachments(p: Principal, ch: ChannelRow, ids: readonly string[] | undefined): ChatAttachmentView[] {
    const uniq = [...new Set(ids ?? [])]
    if (uniq.length > MAX_ATTACHMENTS) throw validation({ path: 'attachmentIds', code: 'too_many' })
    const out: ChatAttachmentView[] = []
    for (const id of uniq) {
      const f = this.d.db.prepare('SELECT * FROM file WHERE id = ?').get(id) as { id: string; sha256: string; name: string; mime: string; size: number; kind: string; project_id: string | null; created_by: string } | undefined
      if (!f || f.kind !== 'attachment' || f.created_by !== actorLabel(p) || (f.project_id ?? null) !== (ch.project_id ?? null)) throw validation({ path: 'attachmentIds', code: 'attachment_invalid' })
      out.push({ id: f.id, name: f.name, mime: f.mime, size: f.size, sha256: f.sha256, url: `/api/v1/files/${f.sha256}` })
    }
    return out
  }

  send(
    ctx: WriteCtx,
    ref: { channelId?: string | undefined; projectId?: string | undefined },
    text: string,
    opts: { attachmentIds?: readonly string[] | undefined; source?: { type: string; id: string; key: string } | undefined } = {},
  ): Written<MessageView> {
    return this.d.uow.write(ctx, (tx) => {
      const p = ctx.principal
      const ch = this.resolveChannel(p, ref, 'write')
      const attachments = this.resolveAttachments(p, ch, opts.attachmentIds)
      // Yalnız ek varsa metin ek adlarından kurulur (gövde boş olamaz).
      const raw = text.trim() ? text : `Ek: ${attachments.map((a) => a.name).join(', ')}`
      const v = validateChatText(raw)
      if (!v.ok) throw denyToError(v)
      const { db, ids, clock } = this.d
      const known = new Set((db.prepare('SELECT id FROM agent').all() as Array<{ id: string }>).map((a) => a.id))
      const mentions = extractMentions(v.text, known)
      const links = ch.kind === 'project' || ch.kind === 'record' ? this.resolveLinks(ch.project_id!, v.text) : ch.kind === 'general' ? this.resolveLinks(null, v.text) : []
      const id = ids.next('ms')
      const now = clock.nowIso()
      const inserted = db.prepare('INSERT INTO chat_message (id, channel_id, author, body, mentions, links, attachments, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq').get(id, ch.id, authorOf(p), v.text, JSON.stringify(mentions), JSON.stringify(links), JSON.stringify(attachments), now) as { seq: number }
      const { seq } = inserted
      if (opts.source) this.insertSource(id, opts.source, actorLabel(p), now)
      tx.audit({
        action: 'sendMessage',
        recordType: 'message',
        recordId: id,
        ...auditDiff(null, { channelId: ch.id, seq, chars: v.text.length, mentions, attachments: attachments.length, ...(opts.source ? { source: opts.source.key } : {}) }),
        summary: ch.kind === 'dm' ? `DM mesajı (${ch.agent_id})` : ch.kind === 'general' ? 'Genel kanala mesaj' : ch.kind === 'record' ? 'Kayıt sohbetine mesaj' : 'Proje kanalına mesaj',
      })
      // WP-13: ajanın `@ceo` bahsi → bahsedilme bildirimi; aksi halde DM'deki ajan mesajı → sohbet bildirimi (gövde bildirime girmez).
      if (p.kind === 'agent') {
        const dm = ch.kind === 'dm' || ch.kind === 'record'
        if (mentionsCeo(v.text) || dm) {
          this.d.notifications.notify({
            event: mentionsCeo(v.text) ? 'mention' : 'chat_message',
            title: mentionsCeo(v.text) ? `${authorOf(p)} senden bahsetti` : `${authorOf(p)} yazdı`,
            meta: ch.kind === 'project' ? 'Proje kanalı' : ch.kind === 'record' ? 'Kayıt sohbeti' : dm ? 'Doğrudan mesaj' : 'Genel kanal',
            projectId: ch.project_id,
            record: { type: 'message', id, visibility: 'internal' },
            toPath: `/sohbet?c=${ch.id}`,
            internalTitle: true,
          })
        }
      }
      // Yazarın kendi imleci ilerler (kendi mesajı okunmamış sayılmaz zaten; imleç yalnız karşı mesajları kapsar).
      this.d.events.record({ type: 'message', projectId: ch.project_id, payload: { channelId: ch.id, projectId: ch.project_id, seq, author: authorOf(p) } })
      return this.decorate(p, [db.prepare('SELECT * FROM chat_message WHERE seq = ?').get(seq) as MessageRow])[0]!
    })
  }

  private insertSource(messageId: string, rec: { type: string; id: string; key: string }, by: string, now: string): void {
    this.d.db.prepare('INSERT INTO chat_message_source (id, message_id, record_type, record_id, record_key, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(this.d.ids.next('mg'), messageId, rec.type, rec.id, rec.key, by, now)
  }

  /**
   * Zaten açılmış bir kaydı (soru) kanala kartıyla bildirir: ajan `ask_question` + `channelId`. Kanal erişimi ve `sendMessage`
   * yetkisi çağıran tarafından `assertPostable` ile önceden denetlenir; mesaj metni kayıt başlığından kurulur (ajan yazımı, arındırılır).
   */
  postRecordCard(ctx: WriteCtx, channelId: string, rec: { type: 'question' | 'approval'; id: string; key: string; title: string }): Written<MessageView> {
    const label = rec.type === 'question' ? 'Soru' : 'Onay'
    return this.send(ctx, { channelId }, `${label} ${rec.key}: ${rec.title}`, { source: rec })
  }

  /** Kayıt açmadan önce ön denetim: `sendMessage` yetkisi, kanal görünürlüğü ve (proje kanalında) proje uyumu. */
  assertPostable(p: Principal, channelId: string, projectRef: string): ChannelRow {
    const r = authorize(p, 'sendMessage')
    if (!r.ok) throw denyToError(r)
    const ch = this.visibleChannel(p, channelId, 'write')
    if (ch.kind === 'project' || ch.kind === 'record') {
      const proj = this.d.db.prepare('SELECT id, code FROM project WHERE id = ?').get(ch.project_id) as { id: string; code: string }
      if (projectRef !== proj.id && projectRef !== proj.code) throw validation({ path: 'channelId', code: 'project_mismatch' })
    }
    return ch
  }

  /* ---------- mesajdan kayıt (WP-7, F-35) ---------- */

  /**
   * Mesajdan soru / beklenen / onay isteği / iş / belge üretir. Hedef türün yetkisi çağıran için ayrıca denetlenir (ajan kapsamı,
   * proje kapsamı); kayıt kendi servisinin işleminde (denetimiyle) açılır, ardından geri bağ ve `createFromMessage` denetimi
   * ikinci işlemde yazılır. Mesaj metni kayıt gövdesine veri olarak girer (zaten arındırılmış; ajan yazımı olabilir).
   */
  convert(ctx: WriteCtx, messageId: string, input: ConvertInput): Written<{ message: MessageView; record: ChatRefView }> {
    const c = this.c
    if (!c) throw new Error('chat convert deps missing')
    const p = ctx.principal
    this.assertChatVisible(p)
    const msg = this.d.db.prepare('SELECT * FROM chat_message WHERE id = ?').get(messageId) as MessageRow | undefined
    if (!msg) throw notFound()
    const ch = this.visibleChannel(p, msg.channel_id, 'write')
    const auth = authorize(p, CONVERT_ACTION[input.to])
    if (!auth.ok) throw denyToError(auth)
    let projectId: string
    if (ch.kind === 'project' || ch.kind === 'record') {
      const proj = this.d.db.prepare('SELECT id, code FROM project WHERE id = ?').get(ch.project_id) as { id: string; code: string }
      if (input.projectId !== undefined && input.projectId !== proj.id && input.projectId !== proj.code) throw validation({ path: 'projectId', code: 'project_mismatch' })
      projectId = proj.id
    } else {
      if (!input.projectId) throw validation({ path: 'projectId', code: 'required' })
      projectId = input.projectId
    }
    const firstLine = msg.body.split('\n').find((l) => l.trim().length > 0) ?? ''
    const defTitle = firstLine.trim().slice(0, 120).trim() || 'Sohbetten'
    const title = 'title' in input && input.title ? input.title : defTitle
    const body = msg.body
    const src = `chat:${msg.id}`
    let rec: { type: 'question' | 'expectation' | 'approval' | 'issue' | 'document'; id: string; key: string }
    switch (input.to) {
      case 'question': {
        const w = c.questions.create(ctx, { projectId, title, body, ...(input.options ? { options: input.options } : {}), ...(input.recommendation ? { recommendation: input.recommendation } : {}), source: src })
        rec = { type: 'question', id: w.value.body.id, key: w.value.body.key }
        break
      }
      case 'expectation': {
        const w = c.misc.createExpectation(ctx, { projectId, title, description: body, ...(input.how ? { how: input.how } : {}) })
        rec = { type: 'expectation', id: w.value.body.id, key: w.value.body.key }
        break
      }
      case 'approval': {
        const w = c.approvals.create(ctx, { projectId, type: input.type, action: input.action ?? title, impact: input.impact, reversible: input.reversible, evidence: [src] })
        rec = { type: 'approval', id: w.value.row.id, key: w.value.row.key }
        break
      }
      case 'issue': {
        const w = c.issues.create(ctx, { projectId, title, body })
        rec = { type: 'issue', id: w.value.body.id, key: w.value.body.key }
        break
      }
      case 'document': {
        const w = c.docs.createDocument(ctx, { projectId, title, body, kind: 'belge', book: '', format: 'markdown' })
        rec = { type: 'document', id: w.value.row.id, key: w.value.row.key }
        break
      }
    }
    return this.d.uow.write(ctx, (tx) => {
      const { db, clock } = this.d
      this.insertSource(msg.id, rec, actorLabel(p), clock.nowIso())
      if (rec.type === 'question') db.prepare('UPDATE question SET message_id = ? WHERE id = ?').run(msg.id, rec.id)
      tx.audit({ action: 'createFromMessage', recordType: 'message', recordId: msg.id, ...auditDiff(null, { to: rec.type, recordId: rec.id, key: rec.key, channelId: ch.id }), summary: `Mesajdan ${rec.key} açıldı` })
      this.d.events.record({ type: 'record.changed', projectId: ch.project_id, payload: { type: 'channel', id: ch.id } })
      const message = this.decorate(p, [db.prepare('SELECT * FROM chat_message WHERE seq = ?').get(msg.seq) as MessageRow])[0]!
      const record = this.refOf(Scope.of(p), rec.type, rec.id)!
      return { message, record }
    })
  }

  private resolveLinks(projectId: string | null, text: string): ChatLink[] {
    const out: ChatLink[] = []
    for (const key of extractKeyCandidates(text)) {
      const t = LINK_TABLES.find((x) => x.match.test(key))
      if (!t) continue
      // Tablo adı sabit listeden gelir (kullanıcı girdisi değil); anahtar bağlı parametredir. Genel kanalda (projesiz) anahtar her projede aranır;
      // önizleme okuma anında bakanın kapsamıyla süzülür.
      const global = t.type === 'spec' || projectId === null
      const sql = global ? `SELECT id, key FROM ${t.table} WHERE key = ?` : `SELECT id, key FROM ${t.table} WHERE key = ? AND project_id = ?`
      const row = (this.d.db.prepare(sql).get(...(global ? [key] : [key, projectId])) as { id: string; key: string } | undefined) ?? undefined
      if (row && !out.some((l) => l.id === row.id)) out.push({ type: t.type, id: row.id, key: row.key })
    }
    return out
  }
}

export { AppError }
