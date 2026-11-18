import { z } from 'zod'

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

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  TABTAB_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TABTAB_ORIGIN: z
    .url()
    .refine((u) => new URL(u).origin === u, { message: 'TABTAB_ORIGIN yol içermeyen bir origin olmalı' })
    .default('https://tabtab.home.arpa'),
  TABTAB_TRUSTED_PROXY: proxyList.default([DEFAULT_TRUSTED_PROXY]),
  TABTAB_DATA_DIR: z.string().min(1).default('/data'),
  /** SQLite dosyası; boşsa `<DATA_DIR>/tabtab.db`. */
  TABTAB_DB_FILE: z.string().min(1).optional(),
  /** Derlenmiş ön yüz dizini; boşsa statik sunum kapalı (geliştirme: Vite kendi sunucusu). */
  TABTAB_WEB_DIR: z.string().min(1).optional(),
  TABTAB_VERSION: z.string().min(1).default('0.0.0-dev'),
  TABTAB_COMMIT: z.string().min(1).default('unknown'),
})

export type Config = Readonly<{
  env: 'development' | 'test' | 'production'
  host: string
  port: number
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent'
  origin: string
  trustedProxy: string[]
  dataDir: string
  dbFile: string
  webDir?: string
  version: string
  commit: string
}>

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Geçersiz yapılandırma:\n${issues.map((i) => `  - ${i}`).join('\n')}`)
    this.name = 'ConfigError'
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Boş dize "ayarlanmamış" sayılır (Compose `VAR=` yazımı).
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''))
  const r = schema.safeParse(cleaned)
  if (!r.success) {
    throw new ConfigError(r.error.issues.map((i) => `${i.path.join('.') || '(kök)'}: ${i.message}`))
  }
  const v = r.data
  return {
    env: v.NODE_ENV,
    host: v.HOST,
    port: v.PORT,
    logLevel: v.TABTAB_LOG_LEVEL,
    origin: v.TABTAB_ORIGIN,
    trustedProxy: v.TABTAB_TRUSTED_PROXY,
    dataDir: v.TABTAB_DATA_DIR,
    dbFile: v.TABTAB_DB_FILE ?? `${v.TABTAB_DATA_DIR.replace(/\/+$/, '')}/tabtab.db`,
    ...(v.TABTAB_WEB_DIR !== undefined ? { webDir: v.TABTAB_WEB_DIR } : {}),
    version: v.TABTAB_VERSION,
    commit: v.TABTAB_COMMIT,
  }
}
