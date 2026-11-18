import { z, Ulid, IsoDateTime } from './common.js'

// SSE olay akışı (spec-0002 K-45, K-46): `GET /api/v1/events`, `text/event-stream`. Her olayın `id`'si ULID'dir
// (`Last-Event-ID` ile yeniden oynatma), `event:` adı türüdür, `data:` JSON yük (serbest metin içermez).

export const EVENT_TYPES = ['counter', 'notification', 'message', 'record.changed', 'maintenance'] as const
export const EventType = z.enum(EVENT_TYPES)

export const NotificationEventData = z.strictObject({ id: Ulid, kind: z.string(), urgent: z.boolean(), projectId: Ulid.nullable(), channel: z.string().optional(), browser: z.boolean().optional() })
export const MessageEventData = z.strictObject({ channelId: Ulid, projectId: Ulid.nullable(), seq: z.number().int(), author: z.string() })
export const RecordChangedEventData = z.strictObject({ type: z.string(), id: z.string() })

export const EVENT_DATA = {
  counter: z.strictObject({}),
  notification: NotificationEventData,
  message: MessageEventData,
  'record.changed': RecordChangedEventData,
  maintenance: z.strictObject({}),
  /** Bağlantı kurulunca bir kez (olay günlüğüne yazılmaz, `id` yok). */
  ready: z.strictObject({ at: IsoDateTime }),
  /** `Last-Event-ID` günlükte yok/çok eski: istemci tüm sorgularını yeniler. */
  reset: z.strictObject({}),
} as const
