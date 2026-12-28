import { canonicalJson, sha256Hex, type Clock as DomainClock } from '@tabtab/domain'
import { asyncOf } from './db/async.js'
import type { Db } from './db/connection.js'
import { AppError } from './http/problem.js'

// Idempotency kaydı, yalnız GİZLİ DÖNEN uçlar için (spec-0001 §8.1 matris son satırı, B-4): yanıt gövdesi ASLA saklanmaz
// (`response_json` hep NULL); yalnız `request_hash` + durum. Aynı anahtar tekrar gelirse `409 idempotent_replay_secret`
// (düz token ikinci kez üretilemez), farklı gövdeyle `422 idempotency_mismatch`. Başarısız (2xx dışı) denemelerin kaydı
// silinir ki istemci yeni anahtarla ya da aynı anahtarla yeniden deneyebilsin. Genel (gövde saklayan) matris T-15'te.

export const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{8,128}$/

const SELECT_KEY = 'SELECT request_hash, status_code FROM idempotency_key WHERE principal_key = ? AND key = ?'
const INSERT_KEY = 'INSERT INTO idempotency_key (principal_key, key, request_hash, status_code, response_json, created_at) VALUES (?, ?, ?, NULL, NULL, ?)'
const STORE_STATUS = 'UPDATE idempotency_key SET status_code = ? WHERE principal_key = ? AND key = ?'
const DELETE_KEY = 'DELETE FROM idempotency_key WHERE principal_key = ? AND key = ?'

function assertKey(key: string): void {
  if (!IDEMPOTENCY_KEY_RE.test(key)) throw new AppError(400, 'bad_request', 'Bad request', 'Idempotency-Key is malformed.')
}

function refuse(found: unknown, requestHash: string): never {
  const row = found as { request_hash: string; status_code: number | null }
  if (row.request_hash !== requestHash) throw new AppError(422, 'idempotency_mismatch', 'Idempotency mismatch', 'The Idempotency-Key was used with a different request.')
  if (row.status_code === null) throw new AppError(409, 'idempotency_in_flight', 'Request in flight', 'The first request is still being processed.')
  throw new AppError(409, 'idempotent_replay_secret', 'Replay refused', 'This response contains a secret and cannot be replayed; use a new Idempotency-Key.')
}

export class SecretIdempotency {
  constructor(
    private readonly db: Db,
    private readonly clock: DomainClock,
  ) {}

  /** İstek özeti: yöntem, yol ve gövde; tek kullanımlık alanlar (assertion, nonce) dışarıda. */
  static hashRequest(method: string, path: string, body: Record<string, unknown>): string {
    const rest = Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'assertion' && k !== 'nonce'))
    return sha256Hex(canonicalJson({ method, path, body: rest }))
  }

  /** Anahtar yeni ise kaydeder ve true döner; tekrar ise uygun hatayı fırlatır. Başlık yoksa çağrılmaz. */
  begin(principalKey: string, key: string, requestHash: string): void {
    assertKey(key)
    const existing = this.db.prepare(SELECT_KEY).get(principalKey, key)
    if (existing) refuse(existing, requestHash)
    this.db.prepare(INSERT_KEY).run(principalKey, key, requestHash, this.clock.nowIso())
  }

  /** Önce ekler, 0 satırsa bugünkü red (spec-0031 Y1). Saklı gövde yoktur, hiçbir yanıt geri verilmez. */
  async beginAsync(principalKey: string, key: string, requestHash: string): Promise<void> {
    assertKey(key)
    const db = asyncOf(this.db)
    await db.tx(
      async () => {
        if ((await db.run(`${INSERT_KEY} ON CONFLICT DO NOTHING`, [principalKey, key, requestHash, this.clock.nowIso()])).changes === 1) return
        refuse(await db.get(SELECT_KEY, [principalKey, key]), requestHash)
      },
      { aux: true, cls: 'istek' },
    )
  }

  /** Başarıda durumu işler (gövde yok); başarısızlıkta kaydı siler. */
  finish(principalKey: string, key: string, status: number): void {
    if (status >= 200 && status < 300) this.db.prepare(STORE_STATUS).run(status, principalKey, key)
    else this.db.prepare(DELETE_KEY).run(principalKey, key)
  }

  /** Akış bir şey COMMIT ettiyse başarısız sonuç da durumuyla saklanır: yineleme `idempotent_replay_secret` alır (Ek G). */
  async finishAsync(principalKey: string, key: string, status: number): Promise<void> {
    const db = asyncOf(this.db)
    const keep = (status >= 200 && status < 300) || db.hasCommitted()
    await db.tx(
      async () => {
        if (keep) await db.run(STORE_STATUS, [status, principalKey, key])
        else await db.run(DELETE_KEY, [principalKey, key])
      },
      { aux: true },
    )
  }
}
