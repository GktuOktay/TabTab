import { z, Ulid } from './common.js'

// WP-13: sunucu tarafı bildirim tercihleri (F-119) ve bildirimden eylem (F-120). Tek CEO: `GET/PUT /notification-prefs`.
// Saf teslim kuralı (`decideDelivery`, sessiz saat, varsayılanlar) `@tabtab/domain`'dedir (notify.ts); sunucu da tarayıcı da onu çağırır.

export const NOTIFY_CHANNELS = ['soru', 'onay', 'bildirim', 'sohbet', 'bahsedilme', 'ajan_raporu', 'rapor'] as const
export const NotifyChannel = z.enum(NOTIFY_CHANNELS)

/** Bir kanalın üç teslim yolu: uygulama içi rozet sayacı, SSE itmesi, tarayıcı bildirimi. */
export const ChannelDelivery = z.strictObject({ badge: z.boolean(), push: z.boolean(), browser: z.boolean() }).openapi('ChannelDelivery')

/** Dış teslim (e-posta/ntfy) anahtarları; varsayılan kapalı. Sunucuda yapılandırılmamışsa etkisizdir. */
export const ExternalDelivery = z.strictObject({ email: z.boolean(), ntfy: z.boolean() }).openapi('ExternalDelivery')
const OFF = { email: false, ntfy: false }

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
      /** Haftalık CEO özeti; eski istemci göndermezse varsayılan. */
      rapor: ChannelDelivery.default({ badge: true, push: true, browser: false }),
    }),
    /** Kanal başına e-posta/ntfy; eski istemci göndermezse kapalı varsayılır. */
    external: z
      .strictObject({
        soru: ExternalDelivery,
        onay: ExternalDelivery,
        bildirim: ExternalDelivery,
        sohbet: ExternalDelivery,
        bahsedilme: ExternalDelivery,
        ajan_raporu: ExternalDelivery,
        rapor: ExternalDelivery.default(OFF),
      })
      .default({ soru: OFF, onay: OFF, bildirim: OFF, sohbet: OFF, bahsedilme: OFF, ajan_raporu: OFF, rapor: OFF }),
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

/** Dış bildirim durumu (CEO): yapılandırma bayrakları ve teslim günlüğü. Sırlar ve tam adresler asla dönmez. */
export const ExternalNotifyStatus = z
  .strictObject({
    email: z.strictObject({ configured: z.boolean(), to: z.array(z.string()) }),
    ntfy: z.strictObject({ configured: z.boolean() }),
    deliveries: z.array(
      z.strictObject({
        id: z.string(),
        target: z.enum(['email', 'ntfy']),
        kind: z.enum(['notification', 'test']),
        title: z.string(),
        state: z.enum(['pending', 'sent', 'failed']),
        attempts: z.number().int(),
        lastError: z.string().nullable(),
        createdAt: z.string(),
        sentAt: z.string().nullable(),
      }),
    ),
  })
  .openapi('ExternalNotifyStatus')

export const ExternalNotifyTestResult = z
  .strictObject({ results: z.array(z.strictObject({ target: z.enum(['email', 'ntfy']), ok: z.boolean(), error: z.string().nullable() })) })
  .openapi('ExternalNotifyTestResult')
