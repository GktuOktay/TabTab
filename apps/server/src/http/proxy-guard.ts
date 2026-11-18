import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'
import type { FastifyInstance } from 'fastify'
import type { Logger } from 'pino'
import type { Clock } from '../clock.js'
import type { Config } from '../config.js'
import { DEFAULT_TRUSTED_PROXY } from '../config.js'
import { problemBody, sendProblem } from './problem.js'
import type { CheckResult, ReadyCheck } from './ready.js'

// appsec N-3: güvenilir proxy ayarı tek ve tam bir adres olmalı, Compose'taki Caddy adresiyle eşleşmeli ve sunucu
// herkese açık bir arayüzde dinlememeli. Sonuç yalnız bir KOD'dur (ayar değeri hiçbir yüzeye sızmaz).

/** compose.yaml'daki Caddy'nin SABİT adresi (`DEFAULT_TRUSTED_PROXY` ile aynı olmalı). */
export const CADDY_ADDRESS = DEFAULT_TRUSTED_PROXY.replace(/\/32$/, '')

export type ProxyTrustCode = 'ok' | 'proxy_not_exact_ip' | 'proxy_mismatch' | 'public_listen'

const EXACT_IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/32)?$/

function isPrivateV4(a: string): boolean {
  const [o1, o2] = a.split('.').map(Number) as [number, number]
  return o1 === 10 || o1 === 127 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168) || (o1 === 169 && o2 === 254)
}

function isPrivateAddress(a: string): boolean {
  if (a.includes(':')) return a === '::1' || /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a)
  return isPrivateV4(a)
}

/** Dinleme adresi herkese açık mı: açık bir adres ya da joker adreste herkese açık arayüz varsa evet. */
function listensPublicly(host: string, ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): boolean {
  if (host !== '0.0.0.0' && host !== '::' && host !== '::0') return !isPrivateAddress(host)
  return Object.values(ifaces).some((list) => (list ?? []).some((i) => !i.internal && !isPrivateAddress(i.address)))
}

export interface ProxyTrustOptions {
  /** Beklenen Caddy adresi (varsayılan: compose sabiti). */
  caddyAddress?: string
  /** Test için arayüz listesi. */
  interfaces?: NodeJS.Dict<NetworkInterfaceInfo[]>
}

export function evaluateProxyTrust(config: Pick<Config, 'trustedProxy' | 'host'>, opts: ProxyTrustOptions = {}): ProxyTrustCode {
  const list = config.trustedProxy
  const m = list.length === 1 ? EXACT_IPV4.exec(list[0]!) : null
  if (!m || m.slice(1, 5).some((o) => Number(o) > 255)) return 'proxy_not_exact_ip'
  const addr = list[0]!.replace(/\/32$/, '')
  if (addr === '0.0.0.0') return 'proxy_not_exact_ip'
  if (addr !== (opts.caddyAddress ?? CADDY_ADDRESS)) return 'proxy_mismatch'
  if (listensPublicly(config.host, opts.interfaces ?? networkInterfaces())) return 'public_listen'
  return 'ok'
}

export class ProxyTrustError extends Error {
  constructor(readonly code: ProxyTrustCode) {
    super(`Güvenilir proxy denetimi başarısız: ${code} (deploy/README.md, appsec N-3)`)
    this.name = 'ProxyTrustError'
  }
}

/** Açılış denetimi: üretimde hata fırlatır, geliştirmede uyarır, testte yoksayılır. Sonucu döndürür. */
export function assertProxyTrust(config: Config, logger: Pick<Logger, 'warn'>, opts: ProxyTrustOptions = {}): ProxyTrustCode {
  const code = evaluateProxyTrust(config, opts)
  if (code === 'ok' || config.env === 'test') return code
  if (config.env === 'production') throw new ProxyTrustError(code)
  logger.warn({ code }, 'proxy trust check failed (development: continuing)')
  return code
}

/** `/readyz` kontrolü: yalnız kod. Üretim dışında uyarı niteliğinde (ok kalır, kod detail'de). */
export function proxyTrustReadyCheck(config: Config, opts: ProxyTrustOptions = {}): ReadyCheck {
  return {
    name: 'proxy_trust',
    async run(): Promise<CheckResult> {
      const code = evaluateProxyTrust(config, opts)
      if (code === 'ok') return { ok: true }
      return { ok: config.env !== 'production', detail: code }
    },
  }
}

const AUDIT_INTERVAL_MS = 60_000

/**
 * Çalışma zamanı: `X-Forwarded-For` taşıyan istek güvenilir proxy'den gelmiyorsa 400; olay dakikada en fazla bir kez
 * günlüğe (kod + sayaç, başlık değeri yok) yazılır. Yalnız üretimde etkindir.
 */
export function registerForwardedForGuard(app: FastifyInstance, config: Config, clock: Clock, logger: Pick<Logger, 'warn'>): void {
  if (config.env !== 'production') return
  const trusted = new Set(config.trustedProxy.map((p) => p.replace(/\/32$/, '')))
  let lastLogged = -Infinity
  let suppressed = 0
  app.addHook('onRequest', async (request, reply) => {
    if (request.headers['x-forwarded-for'] === undefined) return
    const peer = request.socket.remoteAddress ?? ''
    if (trusted.has(peer.replace(/^::ffff:/, ''))) return
    const now = clock.now().getTime()
    if (now - lastLogged >= AUDIT_INTERVAL_MS) {
      logger.warn({ audit: 'forwarded_for_untrusted', code: 'xff_untrusted_peer', suppressed }, 'X-Forwarded-For from untrusted peer rejected')
      lastLogged = now
      suppressed = 0
    } else suppressed++
    return sendProblem(reply, problemBody(400, 'bad_request', 'Bad request', 'Forwarded header not accepted.'))
  })
}
