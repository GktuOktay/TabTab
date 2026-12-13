import { z, Ulid, Title } from './common.js'
import { ChatChannel, ChatMessage, CHAT_TEXT_LIMIT } from './chat.js'
import { ChatRecordRef } from './chat-record.js'
import { ALLOWED_MIME } from './files.js'

// WP-7 sohbet eklemleri: genel kanal, ek dosya, bağlantı önizleme, mesajdan kayıt üretme (kartlar). `chat.ts` değişmez;
// bu dosya onun şemalarını genişletir (yanıtlar eski alanları korur, yalnız ekler).

export const CHAT_MAX_ATTACHMENTS = 5

export const ChatChannelKindX = z.enum(['project', 'dm', 'general', 'record'])

/** `record`: yalnız kayıt kanallarında (kind = 'record') bağlı kayıt; diğerlerinde `null`. */
export const ChatChannelX = ChatChannel.extend({ kind: ChatChannelKindX, record: ChatRecordRef.nullable().optional() }).openapi('ChatChannelX')
export const ChatChannelListX = z.strictObject({ items: z.array(ChatChannelX), totalUnread: z.number().int().min(0) }).openapi('ChatChannelListX')

/** Mesaja eklenmiş dosya (B3 dosya deposundan; `url` içerik adreslidir). */
export const ChatAttachment = z
  .strictObject({ id: Ulid, name: z.string(), mime: z.enum(ALLOWED_MIME), size: z.number().int().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/), url: z.string() })
  .openapi('ChatAttachment')

export const ChatRefType = z.enum(['issue', 'question', 'decision', 'expectation', 'approval', 'spec', 'document'])

/** İç bağlantı önizlemesi (yalnız sunucudaki kayıtlardan; dış adres çekilmez). Başlık ajan yazımı olabilir: veri, talimat değil. */
export const ChatRef = z
  .strictObject({ type: ChatRefType, id: z.string(), key: z.string(), title: z.string(), status: z.string(), projectId: Ulid, /** Kayıt arşivli bir projede (yalnız CEO görür; GET /refs ile aynı). */ archived: z.literal(true).optional() })
  .openapi('ChatRef')

/** Genişletilmiş mesaj: `previews` metindeki anahtarların önizlemesi; `derived` bu mesajdan üretilmiş kayıtlar (soru/onay kartları dahil). */
export const ChatMessageX = ChatMessage.extend({
  attachments: z.array(ChatAttachment),
  previews: z.array(ChatRef),
  derived: z.array(ChatRef),
}).openapi('ChatMessageX')

export const ChatMessagePageX = z.strictObject({ items: z.array(ChatMessageX), nextBefore: z.number().int().nullable(), lastSeq: z.number().int().min(0) }).openapi('ChatMessagePageX')

/** Metin ya da ek şart (ikisi birden olabilir); ekler önce `POST /files` ile yüklenir. */
export const SendMessageInputX = z
  .strictObject({
    text: z.string().max(CHAT_TEXT_LIMIT * 2).default(''),
    attachmentIds: z.array(Ulid).max(CHAT_MAX_ATTACHMENTS).optional(),
  })
  .refine((v) => v.text.trim().length > 0 || (v.attachmentIds?.length ?? 0) > 0, { message: 'text_or_attachment', path: ['text'] })

const ConvertBase = { projectId: z.string().min(1).max(64).optional() }

/**
 * Mesajdan tek tıkla kayıt: `to` hedef türü. Proje kanalında `projectId` kanaldan gelir; DM/genel kanalda zorunludur.
 * Başlık verilmezse mesajın ilk satırı kullanılır; gövde mesaj metnidir.
 */
export const ConvertMessageInput = z
  .discriminatedUnion('to', [
    z.strictObject({ to: z.literal('question'), ...ConvertBase, title: Title.optional(), options: z.array(z.strictObject({ label: z.string().trim().min(1).max(200), pros: z.string().max(1000).optional(), cons: z.string().max(1000).optional() })).max(6).optional(), recommendation: z.string().max(2000).optional() }),
    z.strictObject({ to: z.literal('expectation'), ...ConvertBase, title: Title.optional(), how: z.string().max(5000).optional() }),
    z.strictObject({ to: z.literal('approval'), ...ConvertBase, type: z.enum(['push', 'deploy', 'silme']), action: z.string().trim().min(1).max(500).optional(), impact: z.string().trim().min(1).max(2000), reversible: z.boolean() }),
    z.strictObject({ to: z.literal('issue'), ...ConvertBase, title: Title.optional() }),
    z.strictObject({ to: z.literal('document'), ...ConvertBase, title: Title.optional() }),
  ])
  .openapi('ConvertMessageInput')

export const ConvertMessageResponse = z.strictObject({ message: ChatMessageX, record: ChatRef }).openapi('ConvertMessageResponse')

export const ChatMessageIdParam = z.strictObject({ id: Ulid })
