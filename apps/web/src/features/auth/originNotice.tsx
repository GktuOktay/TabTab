import type { AuthStatus } from '../../repo/types'
import { canonicalHostname, safeHref } from './originNotice.lib'

function Target({ canonicalOrigin }: { canonicalOrigin: string }) {
  const href = safeHref(canonicalOrigin)
  return href ? <a href={href} aria-label={`${href} adresine git`}>{canonicalOrigin}</a> : <>{canonicalOrigin}</>
}

/**
 * `code === 'origin'` hatası için uyarı. Karar dalı hata koduna bağlıdır, mesaj metnine değil.
 * `code` başka ise hiçbir şey çizmez (çağıran `r.reason`'ı aynen gösterir).
 */
export function OriginNotice({ code, canonicalOrigin }: { code: string | undefined; canonicalOrigin: string | undefined }) {
  if (code !== 'origin') return null
  if (!canonicalOrigin) return <p className="auth-error" role="alert">İstek kaynağı kabul edilmedi.</p>
  if (!safeHref(canonicalOrigin)) return <p className="auth-error" role="alert">Sunucuya yalnız kendi makinesinden localhost ile erişilebilir</p>
  return (
    <p className="auth-error" role="alert">
      Bu sayfayı <Target canonicalOrigin={canonicalOrigin} /> adresinden açın.
    </p>
  )
}

/** Passkey ipucu (REQ-10): yalnız kanonik ana makine `localhost` ve sayfa başka origin'deyse. IP ise (rpId kullanılamaz) gösterilmez. */
export function PasskeyHint({ auth }: { auth: AuthStatus | null }) {
  const co = auth?.passkeyLogin ? auth.canonicalOrigin : undefined
  if (!co) return null
  if (canonicalHostname(co) !== 'localhost' || window.location.origin === co) return null
  return (
    <p className="subtle small">
      Passkey bu adreste çalışmaz; <Target canonicalOrigin={co} /> adresinden açın.
    </p>
  )
}
