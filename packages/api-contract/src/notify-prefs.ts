import { z, Ulid } from './common.js'

// WP-13: sunucu tarafı bildirim tercihleri (F-119) ve bildirimden eylem (F-120). Tek CEO: `GET/PUT /notification-prefs`.
// Saf teslim kuralı (`decideDelivery`, sessiz saat, varsayılanlar) `@tabtab/domain`'dedir (notify.ts); sunucu da tarayıcı da onu çağırır.

export const NOTIFY_CHANNELS = ['soru', 'onay', 'bildirim', 'sohbet', 'bahsedilme', 'ajan_raporu'] as const
export const NotifyChannel = z.enum(NOTIFY_CHANNELS)

/** Bir kanalın üç teslim yolu: uygulama içi rozet sayacı, SSE itmesi, tarayıcı bildirimi. */
export const ChannelDelivery = z.strictObject({ badge: z.boolean(), push: z.boolean(), browser: z.boolean() }).openapi('ChannelDelivery')

const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'SS:DD')

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export const QuietHours = z
  .strictObject({
    enabled: z.boolean(),
    /** Başlangıç > bitiş ise gece yarısını aşar (22:00 → 08:00). Eşitse hiç sessiz saat yok. */
    start: Hhmm,
    end: Hhmm,
    /** IANA saat dilimi (varsayılan Europe/Istanbul). */
    timezone: z.string().min(1).max(64).refine(isTimeZone, 'Geçersiz saat dilimi'),
  })
  .openapi('QuietHours')

export const NotifyPrefs = z
  .strictObject({
    channels: z.strictObject({
      soru: ChannelDelivery,
      onay: ChannelDelivery,
      bildirim: ChannelDelivery,
      sohbet: ChannelDelivery,
      bahsedilme: ChannelDelivery,
      ajan_raporu: ChannelDelivery,
    }),
    quiet: QuietHours,
    /** Açıkken acil ve geri alınamaz onaylar (imza, push, deploy, silme) sessiz saatte ve proje susturmasında da bildirilir. */
    urgentBypass: z.boolean(),
    /** Susturulan proje ULID'leri: o projenin bildirimleri rozet, SSE ve tarayıcıya girmez (liste kaydı kalır). */
    mutedProjects: z.array(Ulid).max(200),
  })
  .openapi('NotifyPrefs')

/** Bildirimden doğrudan eylem (F-120). Onay asla bildirimden verilmez: yalnız ekranı açar. */
export const NotificationAction = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('answer'), questionId: Ulid, options: z.array(z.strictObject({ id: z.string(), label: z.string() })).max(6) }),
    z.strictObject({ type: z.literal('open'), to: z.string() }),
    z.strictObject({ type: z.literal('complete'), expectationId: Ulid }),
  ])
  .openapi('NotificationAction')
