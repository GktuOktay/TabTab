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

/** İstek başlıklarındaki ham `cookie` değerinden `name` adlı tüm değerler (yinelenenler tekilleştirilir); başka ad yok sayılır. */
export function sessionCandidates(headers: IncomingHttpHeaders, name: string): string[] {
  const header = headers.cookie
  if (typeof header !== 'string') return []
  const out = new Set<string>()
  for (const p of header.split(';')) {
    const i = p.indexOf('=')
    if (i > 0 && p.slice(0, i).trim() === name) {
      const v = p.slice(i + 1).trim()
      if (v !== '') out.add(v)
    }
  }
  return [...out]
}

/** Kendi adıyla en az bir çerez var mı (`ambiguous_auth` için; değer geçerliliği aranmaz). */
export function hasSessionCookie(headers: IncomingHttpHeaders, name: string): boolean {
  const header = headers.cookie
  if (typeof header !== 'string') return false
  return header.split(';').some((p) => {
    const i = p.indexOf('=')
    return i > 0 && p.slice(0, i).trim() === name
  })
}
