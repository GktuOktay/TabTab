import { isIP } from 'node:net'
import { z } from 'zod'
import { sessionCookiePolicy } from './auth/session-cookie.js'

// Ortam değişkenleri tek yerde, zod ile doğrulanır (spec-0001 §5 config.ts). Geçersizse süreç başlamaz.

/** trustProxy yalnız Caddy konteynerinin Compose ağı adresine verilir (§8.1, §20). */
export const DEFAULT_TRUSTED_PROXY = '172.30.0.2/32'

const IPV4_CIDR = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/

/** Tek adres ya da dar bir /32../24 IPv4 bloğu; `true`, loopback, "her yer" ve geniş bloklar reddedilir. */
function isNarrowProxyEntry(entry: string): boolean {
  const m = IPV4_CIDR.exec(entry)
  if (!m) return false
  const octets = m.slice(1, 5).map(Number)
  if (octets.some((o) => o > 255)) return false
  const prefix = m[5] === undefined ? 32 : Number(m[5])
  if (prefix < 24 || prefix > 32) return false
  if (octets[0] === 127 || octets[0] === 0) return false
  return true
}

/** `node:net` ile adres ya da CIDR doğrulaması. */
function isIpOrCidr(entry: string): boolean {
  const [addr, prefix, ...rest] = entry.split('/')
  if (rest.length > 0 || addr === undefined) return false
  const fam = isIP(addr)
  if (fam === 0) return false
  if (prefix === undefined) return true
  const n = Number(prefix)
  return /^\d{1,3}$/.test(prefix) && n >= 0 && n <= (fam === 4 ? 32 : 128)
}

const proxyList = z
  .string()
  .transform((s) =>
    s
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
  )
  .refine((list) => list.length > 0 && list.every(isNarrowProxyEntry), {
    message: 'TABTAB_TRUSTED_PROXY: yalnız Caddy adresi (IPv4, /24..32); true, 127.0.0.1 ve geniş bloklar yasak',
  })

/** Dinleme adresi yalnız bu makineden erişilebilir mi (joker adresler dahil değil). */
export function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  TABTAB_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TABTAB_ORIGIN: z
    .url()
    .refine((u) => new URL(u).origin === u, { message: 'TABTAB_ORIGIN yol içermeyen bir origin olmalı' })
    .default('https://tabtab.home.arpa'),
  /** WebAuthn rp.id (§11.4, KC-2); boşsa TABTAB_ORIGIN'in ana makine adı. Değişirse tüm (isteğe bağlı) passkey'ler geçersiz olur. Yerel kullanımda `localhost`. */
  TABTAB_RP_ID: z.string().min(1).optional(),
  TABTAB_TRUSTED_PROXY: proxyList.default([DEFAULT_TRUSTED_PROXY]),
  /** Bearer (ajan token'ı) yalnız bu kaynaklardan kabul edilir (B-8): IPv4/IPv6 adresi ya da CIDR listesi. */
  TABTAB_BEARER_SOURCES: z
    .string()
    .transform((s) => s.split(',').map((p) => p.trim()).filter(Boolean))
    .refine((l) => l.length > 0 && l.every(isIpOrCidr), { message: 'TABTAB_BEARER_SOURCES: adres ya da CIDR listesi olmalı' })
    .default(['127.0.0.1', '::1']),
  /** spec-0025: yerel kipte boş kuruluma loopback dışında kodsuz izin verilen TEK adres (Docker ağ geçidi). Yerel kip dışında etkisizdir. */
  TABTAB_SETUP_OPEN_SOURCE: z
    .string()
    .refine((s) => isIP(s) !== 0 && !s.includes('%'), { message: 'TABTAB_SETUP_OPEN_SOURCE: tek bir IP adresi olmalı (liste ya da CIDR değil)' })
    .optional(),
  TABTAB_DATA_DIR: z.string().min(1).default('/data'),
  /** Dosya deposu (B3, içerik adresli); boşsa `<DATA_DIR>/files`. */
  TABTAB_FILES_DIR: z.string().min(1).optional(),
  /** Taşıma paketi geçici dizini (spec-0008): dışa aktarma çıktısı ve yüklenen paketler; boşsa `<DATA_DIR>/transfer`. */
  TABTAB_TRANSFER_DIR: z.string().min(1).optional(),
  /** Yüklenebilecek taşıma paketi üst sınırı (bayt); varsayılan 2 GiB. */
  TABTAB_IMPORT_MAX_BYTES: z.coerce.number().int().min(1024 * 1024).max(64 * 1024 ** 3).default(2 * 1024 ** 3),
  /** SQLite dosyası; boşsa `<DATA_DIR>/tabtab.db`. */
  TABTAB_DB_FILE: z.string().min(1).optional(),
  /** Olay çapası spool'u (§20.8-1); üretimde `/anchor-spool`, geliştirmede boşsa çapa yazılmaz. */
  TABTAB_ANCHOR_SPOOL_DIR: z.string().min(1).optional(),
  /** Root'un yazdığı çapa günlüğü, salt okunur (§20.8-4); üretimde `/anchors`. */
  TABTAB_ANCHORS_DIR: z.string().min(1).optional(),
  /** Şifreli yedek dizini (§14.2); üretimde `/backups`. */
  TABTAB_BACKUP_DIR: z.string().min(1).optional(),
  /** `age` alıcı dosyası (açık anahtar, `deploy/backup.pub`). */
  TABTAB_BACKUP_RECIPIENTS: z.string().min(1).default('/etc/tabtab/backup.pub'),
  TABTAB_AGE_BIN: z.string().min(1).default('age'),
  /** Zamanlanmış işler (zincir doğrulama, yedek, temizlik); testlerde ve CLI'da kapatılır. */
  TABTAB_JOBS: z.enum(['on', 'off']).default('on'),
  /** Haftalık CEO özeti: zamanlanmış üretim (varsayılan pazartesi 08:00, Europe/Istanbul). Gün 0=pazar..6=cumartesi; saat `SS:DD` yerel. */
  TABTAB_DIGEST: z.enum(['on', 'off']).default('on'),
  TABTAB_DIGEST_DAY: z.coerce.number().int().min(0).max(6).default(1),
  TABTAB_DIGEST_TIME: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('08:00'),
  TABTAB_DIGEST_TZ: z
    .string()
    .min(1)
    .max(64)
    .default('Europe/Istanbul')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz })
        return true
      } catch {
        return false
      }
    }, 'TABTAB_DIGEST_TZ: geçersiz IANA saat dilimi'),
  /** Derlenmiş ön yüz dizini; boşsa statik sunum kapalı (geliştirme: Vite kendi sunucusu). */
  TABTAB_WEB_DIR: z.string().min(1).optional(),
  /** Git klonlarının kökü (salt okunur bağlanır); bağlantı yolları bunun altında olmalı. */
  TABTAB_GIT_ROOT: z.string().min(1).optional(),
  /** D-3 (S-07): virgülle ayrılmış mutlak yollar; bu yollar (ve altları) bir projeye bağlanamaz (TabTab'ın kendi deposu, ürün depoları). */
  TABTAB_GIT_DENYLIST: z
    .string()
    .transform((s) => s.split(',').map((p) => p.trim()).filter(Boolean))
    .refine((l) => l.every((p) => p.startsWith('/')), { message: 'TABTAB_GIT_DENYLIST: mutlak yol listesi olmalı' })
    .default([]),
  /** `fake`: yalnız geliştirme/test (üretimde reddedilir); eylemler yürütülmez, kayıt dosyasına yazılır. */
  TABTAB_GIT_EXECUTOR: z.enum(['real', 'fake']).default('real'),
  /** WP-9: Penpot adresi (kurulum sihirbazındaki ayarın üstüne geçer). Belirteç: ya dosya yolu ya ortam değişkeni; API'den asla dönmez. */
  TABTAB_PENPOT_URL: z.url().optional(),
  TABTAB_PENPOT_TOKEN_FILE: z.string().min(1).optional(),
  TABTAB_PENPOT_TOKEN: z.string().min(8).optional(),
  /** CI yoklaması (WP-11): GitHub REST kök adresi ve belirteç DOSYASI yolu (belirteç ortamda/günlükte değil, dosyada durur; `gh` aracı gerekmez). */
  TABTAB_GITHUB_API: z.url().default('https://api.github.com'),
  TABTAB_GITHUB_TOKEN_FILE: z.string().min(1).optional(),
  /** WP-13 ek: dış bildirim (isteğe bağlı). E-posta: SMTP adresi (`smtps://` ya da STARTTLS'li `smtp://`; düz bağlantı yalnız localhost) ya da ana makine/port/kullanıcı; parola DOSYADAN okunur. */
  TABTAB_SMTP_URL: z.url().optional(),
  TABTAB_SMTP_HOST: z.string().min(1).optional(),
  TABTAB_SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  TABTAB_SMTP_USER: z.string().min(1).optional(),
  TABTAB_SMTP_PASS_FILE: z.string().min(1).optional(),
  TABTAB_MAIL_FROM: z.string().min(3).optional(),
  /** Virgülle ayrılmış alıcı adresleri. */
  TABTAB_MAIL_TO: z.string().min(3).optional(),
  /** ntfy: sunucu adresi (https; düz yalnız localhost), konu ve isteğe bağlı belirteç DOSYASI. */
  TABTAB_NTFY_URL: z.url().optional(),
  TABTAB_NTFY_TOPIC: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  TABTAB_NTFY_TOKEN_FILE: z.string().min(1).optional(),
  /** Yalnız yerel geliştirme: `1` ise `/dev/login` (passkey'siz CEO oturumu). development + loopback dışında süreç başlamaz. */
  TABTAB_DEV_LOGIN: z.enum(['1', '0']).default('0'),
  /** Oturum boşta kalma süresi (saat, kayan); varsayılan 12. Mutlak süre 7 gündür (ADR-0008). */
  /** CEO oturumu istek sınırı (dakikada). Varsayılan 600; e2e tek oturumla tüm takımı koştuğu için yükseltir. */
  TABTAB_CEO_RATE_PER_MIN: z.coerce.number().int().min(60).max(100_000).default(600),
  TABTAB_SESSION_IDLE_HOURS: z.coerce.number().min(0.05).max(168).default(12),
  TABTAB_VERSION: z.string().min(1).default('0.0.0-dev'),
  TABTAB_COMMIT: z.string().min(1).default('unknown'),
})

export type Config = Readonly<{
  env: 'development' | 'test' | 'production'
  host: string
  port: number
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent'
  origin: string
  /** Yerel kip (spec 0009 REQ-2): `TABTAB_ORIGIN` `http:` ve ana makine tam `localhost`/`127.0.0.1`/`[::1]`. */
  localMode: boolean
  /** Kabul edilen Origin değerleri: yerel kipte üç loopback yazımı (kanonik ilk), ağ kipinde yalnız `origin`. */
  localOrigins: string[]
  /** Yerel kipte kabul edilen küçük harfli Host değerleri (port 80'de portsuz); ağ kipinde boş. */
  localHosts: string[]
  /** Oturum çerezi adı/`Secure` (spec 0010): yalnız yapılandırmadan, `auth/session-cookie.ts`. */
  sessionCookie: { name: string; secure: boolean }
  /** WebAuthn rp.id. */
  rpId: string
  trustedProxy: string[]
  bearerSources: string[]
  setupOpenSource?: string
  dataDir: string
  dbFile: string
  filesDir: string
  /** spec-0008: taşıma paketi geçici dizini ve yükleme üst sınırı (bayt). */
  transferDir: string
  importMaxBytes: number
  anchorSpoolDir?: string
  anchorsDir?: string
  backupDir?: string
  backupRecipients: string
  ageBin: string
  jobsEnabled: boolean
  digest: { enabled: boolean; day: number; hour: number; minute: number; timezone: string }
  webDir?: string
  gitRoot: string
  /** Bağlanması yasak yollar (`TABTAB_GIT_DENYLIST`). */
  gitDenylist: string[]
  gitExecutor: 'real' | 'fake'
  penpotUrl?: string
  penpotTokenFile?: string
  penpotToken?: string
  githubApi: string
  githubTokenFile?: string
  /** WP-13 ek: dış bildirim ham ayarları (çözümleme ve doğrulama `notifications/external.ts`'te). */
  externalNotify: {
    smtpUrl?: string
    smtpHost?: string
    smtpPort?: number
    smtpUser?: string
    smtpPassFile?: string
    mailFrom?: string
    mailTo: string[]
    ntfyUrl?: string
    ntfyTopic?: string
    ntfyTokenFile?: string
  }
  /** CEO istek sınırı (dakikada). */
  ceoRatePerMin: number
  /** Oturum boşta kalma süresi (ms). */
  sessionIdleMs: number
  /** `/dev/login` açık mı (yalnız development + loopback; `loadConfig` başka her durumda reddeder). */
  devLogin: boolean
  version: string
  commit: string
}>

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Geçersiz yapılandırma:\n${issues.map((i) => `  - ${i}`).join('\n')}`)
    this.name = 'ConfigError'
  }
}

/** Açıkça verilmişse o, yoksa yalnız üretimde varsayılan dizin (geliştirme ve testte özellik kapalı). */
function optionalDir<K extends string>(value: string | undefined, prodDefault: string, key: K, env: string): { [P in K]?: string } {
  const v = value ?? (env === 'production' ? prodDefault : undefined)
  return (v === undefined ? {} : { [key]: v }) as { [P in K]?: string }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Boş dize "ayarlanmamış" sayılır (Compose `VAR=` yazımı).
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''))
  const r = schema.safeParse(cleaned)
  if (!r.success) {
    throw new ConfigError(r.error.issues.map((i) => `${i.path.join('.') || '(kök)'}: ${i.message}`))
  }
  const v = r.data
  if (v.TABTAB_GIT_EXECUTOR === 'fake' && v.NODE_ENV === 'production') throw new ConfigError(['TABTAB_GIT_EXECUTOR=fake üretimde yasak'])
  if (v.TABTAB_DEV_LOGIN === '1') {
    if (v.NODE_ENV !== 'development') throw new ConfigError([`TABTAB_DEV_LOGIN=1 yalnız NODE_ENV=development ile geçerlidir (şimdi: ${v.NODE_ENV})`])
    if (!isLoopbackHost(v.HOST)) throw new ConfigError(['TABTAB_DEV_LOGIN=1 yalnız loopback adreste (127.0.0.1, ::1, localhost) dinlerken geçerlidir'])
  }
  const local = localOriginSet(v.TABTAB_ORIGIN)
  return {
    env: v.NODE_ENV,
    host: v.HOST,
    port: v.PORT,
    logLevel: v.TABTAB_LOG_LEVEL,
    origin: v.TABTAB_ORIGIN,
    ...local,
    sessionCookie: sessionCookiePolicy(v.TABTAB_ORIGIN, local.localMode),
    rpId: v.TABTAB_RP_ID ?? new URL(v.TABTAB_ORIGIN).hostname,
    trustedProxy: v.TABTAB_TRUSTED_PROXY,
    bearerSources: v.TABTAB_BEARER_SOURCES,
    ...(v.TABTAB_SETUP_OPEN_SOURCE !== undefined ? { setupOpenSource: v.TABTAB_SETUP_OPEN_SOURCE } : {}),
    dataDir: v.TABTAB_DATA_DIR,
    dbFile: v.TABTAB_DB_FILE ?? `${v.TABTAB_DATA_DIR.replace(/\/+$/, '')}/tabtab.db`,
    filesDir: v.TABTAB_FILES_DIR ?? `${v.TABTAB_DATA_DIR.replace(/\/+$/, '')}/files`,
    transferDir: v.TABTAB_TRANSFER_DIR ?? `${v.TABTAB_DATA_DIR.replace(/\/+$/, '')}/transfer`,
    importMaxBytes: v.TABTAB_IMPORT_MAX_BYTES,
    ...optionalDir(v.TABTAB_ANCHOR_SPOOL_DIR, '/anchor-spool', 'anchorSpoolDir', v.NODE_ENV),
    ...optionalDir(v.TABTAB_ANCHORS_DIR, '/anchors', 'anchorsDir', v.NODE_ENV),
    ...optionalDir(v.TABTAB_BACKUP_DIR, '/backups', 'backupDir', v.NODE_ENV),
    backupRecipients: v.TABTAB_BACKUP_RECIPIENTS,
    ageBin: v.TABTAB_AGE_BIN,
    jobsEnabled: v.TABTAB_JOBS === 'on' && v.NODE_ENV !== 'test',
    digest: { enabled: v.TABTAB_DIGEST === 'on', day: v.TABTAB_DIGEST_DAY, hour: Number(v.TABTAB_DIGEST_TIME.slice(0, 2)), minute: Number(v.TABTAB_DIGEST_TIME.slice(3, 5)), timezone: v.TABTAB_DIGEST_TZ },
    ...(v.TABTAB_WEB_DIR !== undefined ? { webDir: v.TABTAB_WEB_DIR } : {}),
    gitRoot: v.TABTAB_GIT_ROOT ?? `${v.TABTAB_DATA_DIR.replace(/\/+$/, '')}/repos`,
    gitDenylist: v.TABTAB_GIT_DENYLIST,
    gitExecutor: v.TABTAB_GIT_EXECUTOR,
    ...(v.TABTAB_PENPOT_URL !== undefined ? { penpotUrl: v.TABTAB_PENPOT_URL } : {}),
    ...(v.TABTAB_PENPOT_TOKEN_FILE !== undefined ? { penpotTokenFile: v.TABTAB_PENPOT_TOKEN_FILE } : {}),
    ...(v.TABTAB_PENPOT_TOKEN !== undefined ? { penpotToken: v.TABTAB_PENPOT_TOKEN } : {}),
    githubApi: v.TABTAB_GITHUB_API.replace(/\/+$/, ''),
    ...(v.TABTAB_GITHUB_TOKEN_FILE !== undefined ? { githubTokenFile: v.TABTAB_GITHUB_TOKEN_FILE } : {}),
    externalNotify: {
      ...(v.TABTAB_SMTP_URL !== undefined ? { smtpUrl: v.TABTAB_SMTP_URL } : {}),
      ...(v.TABTAB_SMTP_HOST !== undefined ? { smtpHost: v.TABTAB_SMTP_HOST } : {}),
      ...(v.TABTAB_SMTP_PORT !== undefined ? { smtpPort: v.TABTAB_SMTP_PORT } : {}),
      ...(v.TABTAB_SMTP_USER !== undefined ? { smtpUser: v.TABTAB_SMTP_USER } : {}),
      ...(v.TABTAB_SMTP_PASS_FILE !== undefined ? { smtpPassFile: v.TABTAB_SMTP_PASS_FILE } : {}),
      ...(v.TABTAB_MAIL_FROM !== undefined ? { mailFrom: v.TABTAB_MAIL_FROM } : {}),
      mailTo: (v.TABTAB_MAIL_TO ?? '').split(',').map((a) => a.trim()).filter(Boolean),
      ...(v.TABTAB_NTFY_URL !== undefined ? { ntfyUrl: v.TABTAB_NTFY_URL } : {}),
      ...(v.TABTAB_NTFY_TOPIC !== undefined ? { ntfyTopic: v.TABTAB_NTFY_TOPIC } : {}),
      ...(v.TABTAB_NTFY_TOKEN_FILE !== undefined ? { ntfyTokenFile: v.TABTAB_NTFY_TOKEN_FILE } : {}),
    },
    ceoRatePerMin: v.TABTAB_CEO_RATE_PER_MIN,
    sessionIdleMs: Math.round(v.TABTAB_SESSION_IDLE_HOURS * 3_600_000),
    devLogin: v.TABTAB_DEV_LOGIN === '1',
    version: v.TABTAB_VERSION,
    commit: v.TABTAB_COMMIT,
  }
}

const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]'] as const

/** Spec 0009 REQ-1/2: yerel kipte üç loopback Origin/Host yazımı (aynı port; port 80'de portsuz); aksi halde yalnız kanonik. */
function localOriginSet(origin: string): { localMode: boolean; localOrigins: string[]; localHosts: string[] } {
  const u = new URL(origin)
  if (u.protocol !== 'http:' || !(LOOPBACK_NAMES as readonly string[]).includes(u.hostname)) return { localMode: false, localOrigins: [origin], localHosts: [] }
  const suffix = u.port === '' ? '' : `:${u.port}`
  const rest = LOOPBACK_NAMES.filter((n) => n !== u.hostname)
  return {
    localMode: true,
    localOrigins: [origin, ...rest.map((n) => `http://${n}${suffix}`)],
    localHosts: [u.host, ...rest.map((n) => `${n}${suffix}`)],
  }
}
