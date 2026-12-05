import type { Config } from '../config.js'

/**
 * Yazma isteği Origin/Host kararı (spec 0009 §5). Saf; girdi HAM `request.headers.origin`/`host` (REQ-12).
 * Çözümleme yok (`new URL`, `endsWith`, `includes` yok): yalnız küme üyeliği; değer kırpılmaz.
 * Önce kanonik Origin ile tam eşitlik (REQ-4, davranış değişmez); yerel kipte loopback kümesi + Host denetimi.
 */
export function originAccepted(config: Pick<Config, 'origin' | 'localOrigins' | 'localHosts'>, originHeader: unknown, hostHeader: unknown): boolean {
  if (typeof originHeader !== 'string') return false // eksik ya da tekrarlı (dizi)
  if (originHeader === config.origin) return true
  if (config.localHosts.length === 0) return false // ağ kipi: tam eşitlik
  if (!config.localOrigins.includes(originHeader)) return false // büyük/küçük harf duyarlı
  if (typeof hostHeader !== 'string') return false
  return config.localHosts.includes(hostHeader.toLowerCase())
}
