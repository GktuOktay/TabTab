// WP-13: bildirim tercihleri ve teslim kararı (F-119). Saf kural: sunucu yazım anında, tarayıcı (arka plan bildirimi) okuma
// anında AYNI işlevi çağırır. Sözleşme şeması `@tabtab/api-contract` (notify-prefs.ts) içindedir; kanal listesi iki yerde aynıdır (test denetler).

export const NOTIFY_CHANNELS = ['soru', 'onay', 'bildirim', 'sohbet', 'bahsedilme', 'ajan_raporu', 'rapor'] as const
export type NotifyChannelId = (typeof NOTIFY_CHANNELS)[number]

export const CHANNEL_LABEL: Record<NotifyChannelId, string> = {
  soru: 'Sorular',
  onay: 'Onaylar ve imzalar',
  bildirim: 'Bildirimler ve beklenenler',
  sohbet: 'Sohbet',
  bahsedilme: 'Bahsedilme (@ceo)',
  ajan_raporu: 'Ajan raporları',
  rapor: 'Haftalık özet',
}

/** Bir kanalın üç teslim yolu: uygulama içi rozet sayacı, SSE itmesi, tarayıcı bildirimi. */
export interface ChannelDelivery {
  badge: boolean
  push: boolean
  browser: boolean
}

/** WP-13 ek: dış kanallar (e-posta, ntfy). Varsayılan KAPALI; yalnız sunucuda yapılandırılmışsa anlamlıdır. */
export interface ExternalDelivery {
  email: boolean
  ntfy: boolean
}

export interface QuietHours {
  enabled: boolean
  /** `SS:DD`. Başlangıç > bitiş ise gece yarısını aşar (22:00 → 08:00); eşitse hiç sessiz saat yok. */
  start: string
  end: string
  /** IANA saat dilimi. */
  timezone: string
}

export interface NotifyPrefsValue {
  channels: Record<NotifyChannelId, ChannelDelivery>
  quiet: QuietHours
  /** Kanal başına dış teslim (e-posta/ntfy); sessiz saat ve proje susturması bunlara da uygulanır. */
  external: Record<NotifyChannelId, ExternalDelivery>
  /** Açıkken acil geri alınamaz onaylar (imza, push, deploy, silme) sessiz saatte ve proje susturmasında da bildirilir. */
  urgentBypass: boolean
  /** Susturulan proje ULID'leri: rozet, SSE ve tarayıcıya girmez (liste kaydı kalır). */
  mutedProjects: string[]
}

export const DEFAULT_NOTIFY_PREFS: NotifyPrefsValue = {
  channels: {
    soru: { badge: true, push: true, browser: true },
    onay: { badge: true, push: true, browser: true },
    bildirim: { badge: true, push: true, browser: false },
    sohbet: { badge: true, push: true, browser: true },
    bahsedilme: { badge: true, push: true, browser: true },
    ajan_raporu: { badge: true, push: true, browser: false },
    rapor: { badge: true, push: true, browser: false },
  },
  external: {
    soru: { email: false, ntfy: false },
    onay: { email: false, ntfy: false },
    bildirim: { email: false, ntfy: false },
    sohbet: { email: false, ntfy: false },
    bahsedilme: { email: false, ntfy: false },
    ajan_raporu: { email: false, ntfy: false },
    rapor: { email: false, ntfy: false },
  },
  quiet: { enabled: false, start: '22:00', end: '08:00', timezone: 'Europe/Istanbul' },
  urgentBypass: true,
  mutedProjects: [],
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d)

/** Bozuk/eksik değeri varsayılanla tamamlar (geriye uyum; depolanan JSON'a güvenilmez). */
export function normalizePrefs(raw: unknown): NotifyPrefsValue {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const ch = (o.channels && typeof o.channels === 'object' ? o.channels : {}) as Record<string, Record<string, unknown> | undefined>
  const channels = {} as Record<NotifyChannelId, ChannelDelivery>
  for (const c of NOTIFY_CHANNELS) {
    const d = DEFAULT_NOTIFY_PREFS.channels[c]
    const v = ch[c]
    channels[c] = { badge: bool(v?.badge, d.badge), push: bool(v?.push, d.push), browser: bool(v?.browser, d.browser) }
  }
  const ex = (o.external && typeof o.external === 'object' ? o.external : {}) as Record<string, Record<string, unknown> | undefined>
  const external = {} as Record<NotifyChannelId, ExternalDelivery>
  for (const c of NOTIFY_CHANNELS) external[c] = { email: bool(ex[c]?.email, false), ntfy: bool(ex[c]?.ntfy, false) }
  const q = (o.quiet && typeof o.quiet === 'object' ? o.quiet : {}) as Record<string, unknown>
  const dq = DEFAULT_NOTIFY_PREFS.quiet
  const quiet: QuietHours = {
    enabled: bool(q.enabled, dq.enabled),
    start: typeof q.start === 'string' && HHMM.test(q.start) ? q.start : dq.start,
    end: typeof q.end === 'string' && HHMM.test(q.end) ? q.end : dq.end,
    timezone: typeof q.timezone === 'string' && isTimeZone(q.timezone) ? q.timezone : dq.timezone,
  }
  const muted = Array.isArray(o.mutedProjects) ? o.mutedProjects.filter((x): x is string => typeof x === 'string') : []
  return { channels, external, quiet, urgentBypass: bool(o.urgentBypass, true), mutedProjects: muted }
}

const toMinutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** `at` anının `timezone`'daki gün içi dakikası. */
export function minutesInZone(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
  return h * 60 + m
}

export function inQuietHours(q: QuietHours, at: Date): boolean {
  if (!q.enabled) return false
  const s = toMinutes(q.start)
  const e = toMinutes(q.end)
  if (s === e) return false
  const now = minutesInZone(at, q.timezone)
  return s < e ? now >= s && now < e : now >= s || now < e
}

export interface DeliveryContext {
  channel: NotifyChannelId
  projectId: string | null
  /** Acil geri alınamaz onay (imza açıldı, zarf onayı) mı. */
  urgentApproval: boolean
  at: Date
}

export interface DeliveryDecision extends ChannelDelivery, ExternalDelivery {
  muted: boolean
  quiet: boolean
}

/**
 * Teslim kararı. Kanal anahtarları esastır; susturulan proje üçünü de kapatır; sessiz saat YALNIZ tarayıcı bildirimini
 * kapatır (rozet ve SSE kalır); dış kanallar (e-posta/ntfy) hem susturmada hem sessiz saatte kapanır. Acil geri alınamaz onay, `urgentBypass` açıkken sessiz saati ve proje susturmasını aşar.
 */
export function decideDelivery(prefs: NotifyPrefsValue, ctx: DeliveryContext): DeliveryDecision {
  const base = prefs.channels[ctx.channel]
  const bypass = ctx.urgentApproval && prefs.urgentBypass
  const ext = prefs.external[ctx.channel]
  const muted = !bypass && ctx.projectId !== null && prefs.mutedProjects.includes(ctx.projectId)
  const quiet = !bypass && inQuietHours(prefs.quiet, ctx.at)
  if (muted) return { badge: false, push: false, browser: false, email: false, ntfy: false, muted, quiet }
  // Dış kanallar da sessiz saatte kapanır (acil onay istisnası hariç).
  return { badge: base.badge, push: base.push, browser: base.browser && !quiet, email: ext.email && !quiet, ntfy: ext.ntfy && !quiet, muted, quiet }
}
