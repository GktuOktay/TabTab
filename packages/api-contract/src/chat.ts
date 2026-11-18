import { z, Ulid, IsoDateTime, Title, Actor } from './common.js'

// Sohbet (spec-0002 B2): kanal, mesaj, okuma imleci, zamanlanmış ajan işleri. REST ve MCP ortak sınırları.

export const CHAT_TEXT_LIMIT = 4000

export const ChatChannelKind = z.enum(['project', 'dm'])

export const ChatChannel = z
  .strictObject({
    id: Ulid,
    kind: ChatChannelKind,
    projectId: Ulid.nullable(),
    agentId: z.string().nullable(),
    name: z.string(),
    unread: z.number().int().min(0),
    lastMessageAt: IsoDateTime.nullable(),
    lastSeq: z.number().int().min(0),
  })
  .openapi('ChatChannel')

export const ChatChannelList = z.strictObject({ items: z.array(ChatChannel), totalUnread: z.number().int().min(0) }).openapi('ChatChannelList')

export const ChatLink = z.strictObject({ type: z.string(), id: z.string(), key: z.string() }).openapi('ChatLink')

export const ChatMessage = z
  .strictObject({
    id: Ulid,
    seq: z.number().int().min(1),
    channelId: Ulid,
    author: Actor,
    text: z.string(),
    mentions: z.array(z.string()),
    links: z.array(ChatLink),
    createdAt: IsoDateTime,
  })
  .openapi('ChatMessage')

export const ChatMessagePage = z.strictObject({ items: z.array(ChatMessage), nextBefore: z.number().int().nullable(), lastSeq: z.number().int().min(0) }).openapi('ChatMessagePage')

export const ListMessagesQuery = z.strictObject({
  before: z.coerce.number().int().min(1).optional(),
  since: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
})

/** Sunucu metni arındırır (K-41); sözleşmede yalnız kaba uzunluk sınırı vardır, kesin sınır arındırılmış metne uygulanır. */
export const SendMessageInput = z.strictObject({ text: z.string().min(1).max(CHAT_TEXT_LIMIT * 2) })

export const ChannelReadInput = z.strictObject({ upTo: z.number().int().min(0).optional() })
export const ChannelReadResponse = z.strictObject({ cursor: z.number().int().min(0), unread: z.number().int().min(0) })

export const ChatUnread = z.strictObject({ totalUnread: z.number().int().min(0), channels: z.array(z.strictObject({ id: Ulid, unread: z.number().int().min(0) })) }).openapi('ChatUnread')

/* ---------- zamanlanmış ajan işleri (K-47) ---------- */

export const ScheduleKind = z.enum(['expectation', 'issue'])
const Cron = z.string().trim().min(9).max(100).describe('5 alanlı cron (UTC): dakika saat gün ay haftanın-günü')

export const Schedule = z
  .strictObject({
    id: Ulid,
    agentId: z.string(),
    projectId: Ulid,
    title: z.string(),
    body: z.string(),
    cron: z.string(),
    kind: ScheduleKind,
    enabled: z.boolean(),
    nextRunAt: IsoDateTime.nullable(),
    lastRunAt: IsoDateTime.nullable(),
    lastResult: z.string().nullable(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
    rowVersion: z.number().int().min(0),
  })
  .openapi('Schedule')

export const ScheduleList = z.strictObject({ items: z.array(Schedule) }).openapi('ScheduleList')

export const CreateScheduleInput = z.strictObject({
  agentId: z.string().min(1).max(64),
  projectId: z.string().min(1).max(64),
  title: Title,
  body: z.string().max(5000).optional(),
  cron: Cron,
  kind: ScheduleKind,
})

export const SchedulePatch = z.strictObject({ title: Title.optional(), body: z.string().max(5000).optional(), cron: Cron.optional(), enabled: z.boolean().optional() })
