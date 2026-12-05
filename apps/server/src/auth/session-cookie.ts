import type { IncomingHttpHeaders } from 'node:http'
import type { FastifyReply } from 'fastify'
import type { Config } from '../config.js'
import { ABSOLUTE_MS } from './sessions.js'

// Oturum çerezinin tek kaynağı (spec 0010 REQ-8). Kip yalnız yapılandırmadan gelir; bu dosya istek, şema ya da ana makine okumaz.
// Yerel kip: `tt_sid_<port>`, `Secure` yok (WebKit düz http'de `Secure` çerezi saklamaz). Ağ kipi: `__Host-tt_sid` + `Secure`.

export interface SessionCookiePolicy {
  name: string
  secure: boolean
}

export const NETWORK_COOKIE_NAME = '__Host-tt_sid'

/** Saf: `origin` yapılandırılmış `TABTAB_ORIGIN`, `localMode` spec-0009 yerel kip bayrağı. Port yoksa 80. */
export function sessionCookiePolicy(origin: string, localMode: boolean): SessionCookiePolicy {
  if (!localMode) return { name: NETWORK_COOKIE_NAME, secure: true }
  const port = new URL(origin).port
  return { name: `tt_sid_${port === '' ? '80' : port}`, secure: false }
}

type PolicyConfig = Pick<Config, 'sessionCookie'>

const attrs = (policy: SessionCookiePolicy) => ({ path: '/', httpOnly: true, secure: policy.secure, sameSite: 'strict' as const })

/** Oturum çerezini verir (aynı ad/öznitelik her verme noktasında). */
export function issue(reply: FastifyReply, config: PolicyConfig, id: string): void {
  reply.setCookie(config.sessionCookie.name, id, { ...attrs(config.sessionCookie), maxAge: Math.floor(ABSOLUTE_MS / 1000) })
}

/** Yalnız mevcut kipin çerezini, verme ile aynı öznitelik kümesiyle siler. */
export function clear(reply: FastifyReply, config: PolicyConfig): void {
  reply.clearCookie(config.sessionCookie.name, attrs(config.sessionCookie))
}

export const MAX_SESSION_VALUES = 4

/** Kendi adıyla gelen tüm ham değerler (boş değer dahil); ad eşleşmesi `name =v` biçimini de kapsar. */
function ownValues(headers: IncomingHttpHeaders, name: string): string[] {
  const header = headers.cookie
  if (typeof header !== 'string') return []
  const out: string[] = []
  for (const p of header.split(';')) {
    const i = p.indexOf('=')
    if (i > 0 && p.slice(0, i).trim() === name) out.push(p.slice(i + 1).trim())
  }
  return out
}

/** Kendi adıyla gelen değerler (yinelenenler tekilleştirilir; boş değer dahil, geçerli oturum sayılmaz ama belirsizlik için vardır). */
export function sessionCandidates(headers: IncomingHttpHeaders, name: string): string[] {
  return [...new Set(ownValues(headers, name))]
}

/** Kendi adıyla `MAX_SESSION_VALUES`'tan fazla değer geldi mi (veritabanı aramasından önce 400). */
export function tooManySessionValues(headers: IncomingHttpHeaders, name: string): boolean {
  return ownValues(headers, name).length > MAX_SESSION_VALUES
}

/** Kendi adıyla en az bir çerez var mı (`ambiguous_auth` için; boş değer dahil, geçerlilik aranmaz). */
export function hasSessionCookie(headers: IncomingHttpHeaders, name: string): boolean {
  return ownValues(headers, name).length > 0
}
