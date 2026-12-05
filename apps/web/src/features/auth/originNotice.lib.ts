const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** Sayfanın açıldığı ana makine loopback mı (bağlantı yalnız o zaman verilir; spec-0009 REQ-8). */
export function isLoopbackPageHost(): boolean {
  return LOOPBACK_HOSTS.has(window.location.hostname)
}

/**
 * Kanonik adrese bağlantı: baştaki `/` kümesi tek `/`'e iner, çıktı origin'i `canonicalOrigin`'e eşit değilse `null`;
 * arama ve parça atılır (spec-0009 §6).
 */
export function canonicalLink(canonicalOrigin: string, pathname: string): string | null {
  if (!/^https?:\/\//.test(canonicalOrigin)) return null
  try {
    const u = new URL('/' + pathname.replace(/^\/+/, ''), canonicalOrigin)
    if (u.origin !== canonicalOrigin) return null
    return u.origin + u.pathname
  } catch {
    return null
  }
}

/** Yalnız sayfa loopback ise ve bağlantı güvenliyse tıklanabilir; aksi halde `null` (düz metin). */
export function safeHref(canonicalOrigin: string): string | null {
  return isLoopbackPageHost() ? canonicalLink(canonicalOrigin, window.location.pathname) : null
}

/** Passkey ipucu için kanonik ana makine adı; geçersizse `null`. */
export function canonicalHostname(canonicalOrigin: string): string | null {
  if (!/^https?:\/\//.test(canonicalOrigin)) return null
  try {
    return new URL(canonicalOrigin).hostname
  } catch {
    return null
  }
}
