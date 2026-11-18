import type { FastifyInstance } from 'fastify'
import { canonicalJson, sha256Hex, type Clock as DomainClock, type Principal } from '@tabtab/domain'
import { IDEMPOTENCY_KEY_RE } from '../idempotency.js'
import type { Db } from '../db/connection.js'
import { AppError } from '../http/problem.js'

// Genel Idempotency matrisi (spec-0001 §8.1, C-2, C-29, B-4; T-15). Gizli dönen uçlar (`SecretIdempotency`) bundan ayrıdır.
//   ajan + oluşturma (`config.idem='create'`)  -> anahtar zorunlu (yoksa 428 idempotency_required)
//   diğer yazmalar (`config.idem='optional'`)  -> anahtar isteğe bağlı
//   aynı anahtar + aynı gövde, bitmiş          -> ilk yanıt (durum + gövde + seçili başlıklar)
//   aynı anahtar + aynı gövde, sürüyor         -> 409 idempotency_in_flight
//   aynı anahtar + farklı gövde                -> 422 idempotency_mismatch
//   saklanan: 2xx, 409 rule_violation, 422; 5xx, 401, 429 ve diğerleri saklanmaz (kayıt silinir, istemci yeniden dener)

declare module 'fastify' {
  interface FastifyContextConfig {
    idem?: 'create' | 'optional'
  }
  interface FastifyRequest {
    idem?: { principalKey: string; key: string }
  }
}

const KEEP_HEADERS = ['content-type', 'etag', 'x-audit-id', 'location']

export interface Replay {
  status: number
  headers: Record<string, string>
  body: string
}

export class IdempotencyStore {
  constructor(
    private readonly db: Db,
    private readonly clock: DomainClock,
  ) {}

  /** Yeni anahtarsa kaydeder ve null döner; bitmiş aynı istekse yanıtı, aksi halde hata. */
  begin(principalKey: string, key: string, requestHash: string): Replay | null {
    const row = this.db.prepare('SELECT request_hash, status_code, response_json FROM idempotency_key WHERE principal_key = ? AND key = ?').get(principalKey, key) as
      | { request_hash: string; status_code: number | null; response_json: string | null }
      | undefined
    if (row) {
      if (row.request_hash !== requestHash) throw new AppError(422, 'idempotency_mismatch', 'Idempotency mismatch', 'The Idempotency-Key was used with a different request.')
      if (row.status_code === null) throw new AppError(409, 'idempotency_in_flight', 'Request in flight', 'The first request is still being processed.')
      if (row.response_json === null) throw new AppError(409, 'idempotent_replay_secret', 'Replay refused', 'This response cannot be replayed; use a new Idempotency-Key.')
      const saved = JSON.parse(row.response_json) as { headers: Record<string, string>; body: string }
      return { status: row.status_code, headers: saved.headers, body: saved.body }
    }
    this.db.prepare('INSERT INTO idempotency_key (principal_key, key, request_hash, status_code, response_json, created_at) VALUES (?, ?, ?, NULL, NULL, ?)').run(principalKey, key, requestHash, this.clock.nowIso())
    return null
  }

  finish(principalKey: string, key: string, status: number, headers: Record<string, string>, body: string): void {
    if (this.storable(status, body)) {
      this.db.prepare('UPDATE idempotency_key SET status_code = ?, response_json = ? WHERE principal_key = ? AND key = ?').run(status, JSON.stringify({ headers, body }), principalKey, key)
    } else {
      this.db.prepare('DELETE FROM idempotency_key WHERE principal_key = ? AND key = ?').run(principalKey, key)
    }
  }

  private storable(status: number, body: string): boolean {
    if (status >= 200 && status < 300) return true
    if (status === 422) return true
    if (status === 409) {
      try {
        return (JSON.parse(body) as { code?: string }).code === 'rule_violation'
      } catch {
        return false
      }
    }
    return false
  }
}

export const principalKeyOf = (p: Principal): string => (p.kind === 'agent' ? `agent:${p.agentId}` : p.kind === 'ceo' ? 'ceo' : `system:${p.job}`)

export function registerIdempotency(app: FastifyInstance, store: IdempotencyStore): void {
  app.decorateRequest('idem', undefined)

  // Kimlik/yetki preHandler'ından SONRA çalışır (api.ts önce kayıt edilir): yetkisiz istek anahtar kaydı bırakmaz.
  app.addHook('preHandler', async (request, reply) => {
    const mode = request.routeOptions.config.idem
    const p = request.principal
    if (!mode || !p) return
    const raw = request.headers['idempotency-key']
    if (raw === undefined) {
      if (mode === 'create' && p.kind === 'agent') throw new AppError(428, 'idempotency_required', 'Idempotency required', 'The Idempotency-Key header is required for agent create requests.')
      return
    }
    if (typeof raw !== 'string' || !IDEMPOTENCY_KEY_RE.test(raw)) throw new AppError(400, 'bad_request', 'Bad request', 'Idempotency-Key is malformed.')
    const principalKey = principalKeyOf(p)
    const hash = sha256Hex(canonicalJson({ method: request.method, url: request.url, body: request.body ?? null }))
    const replay = store.begin(principalKey, raw, hash)
    if (replay) {
      for (const [k, v] of Object.entries(replay.headers)) reply.header(k, v)
      reply.header('idempotency-replayed', 'true')
      return reply.code(replay.status).send(replay.body)
    }
    request.idem = { principalKey, key: raw }
  })

  app.addHook('onSend', async (request, reply, payload) => {
    const idem = request.idem
    if (!idem) return payload
    request.idem = undefined
    const headers: Record<string, string> = {}
    for (const h of KEEP_HEADERS) {
      const v = reply.getHeader(h)
      if (typeof v === 'string') headers[h] = v
    }
    store.finish(idem.principalKey, idem.key, reply.statusCode, headers, typeof payload === 'string' ? payload : '')
    return payload
  })
}
