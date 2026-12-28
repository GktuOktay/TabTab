import { randomBytes } from 'node:crypto'
import type { Clock as DomainClock } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { AsyncDb } from '../db/async.js'
import { b64url, safeEqual, sha256Hex } from './crypto.js'

// Oturum (spec-0001 §6.1 `session`, §11.1 V3): 32 bayt rastgele, DB'de yalnız sha256; boşta 12 sa (kayan), mutlak 7 gün.
// Çerez değeri ham belirteçtir; `Principal.sessionId` DB'deki özettir (ham değer hiçbir yere yazılmaz).

export const IDLE_MS = 12 * 3600_000 // varsayılan; `TABTAB_SESSION_IDLE_HOURS` ile değişir (SessionService ctor)
export const ABSOLUTE_MS = 7 * 24 * 3600_000
/** `last_seen_at` en çok bu aralıkla güncellenir (her istekte yazma yok). */
const TOUCH_EVERY_MS = 60_000
const SID_RE = /^[A-Za-z0-9_-]{43}$/

export interface SessionInfo {
  /** sha256(ham belirteç). */
  idHash: string
  csrfHash: string
  customerView: boolean
}

export interface CreatedSession {
  /** Ham çerez değeri; yalnız `Set-Cookie`'ye gider. */
  id: string
  csrfToken: string
  expiresAt: string
}

export class SessionService {
  constructor(
    private readonly db: AsyncDb,
    private readonly clock: DomainClock,
    private readonly idleMs: number = IDLE_MS,
    private readonly logger?: Logger,
  ) {}

  /** Her girişte yeni belirteç (V3.2.3). */
  async create(meta: { ip?: string | undefined; userAgent?: string | undefined } = {}): Promise<CreatedSession> {
    const id = b64url(randomBytes(32))
    const csrfToken = b64url(randomBytes(32))
    const now = this.clock.nowIso()
    const expiresAt = new Date(Date.parse(now) + ABSOLUTE_MS).toISOString()
    await this.db.run('INSERT INTO session (id_hash, created_at, last_seen_at, expires_at, user_agent, ip, csrf_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      sha256Hex(id),
      now,
      now,
      expiresAt,
      meta.userAgent?.slice(0, 256) ?? null,
      meta.ip ?? null,
      sha256Hex(csrfToken),
    ])
    return { id, csrfToken, expiresAt }
  }

  /** Geçerli oturum ya da null (yok, iptal, mutlak süre ya da boşta süre dolmuş). Kayan süreyi uzatır. */
  async authenticate(rawId: string): Promise<SessionInfo | null> {
    if (!SID_RE.test(rawId)) return null
    const idHash = sha256Hex(rawId)
    const r = (await this.db.get('SELECT id_hash, last_seen_at, expires_at, csrf_token_hash, revoked_at, customer_view FROM session WHERE id_hash = ?', [idHash])) as
      | { id_hash: string; last_seen_at: string; expires_at: string; csrf_token_hash: string; revoked_at: string | null; customer_view: number }
      | undefined
    if (!r || r.revoked_at !== null) return null
    const now = this.clock.nowIso()
    const nowMs = Date.parse(now)
    if (r.expires_at <= now || nowMs - Date.parse(r.last_seen_at) >= this.idleMs) return null
    if (nowMs - Date.parse(r.last_seen_at) >= TOUCH_EVERY_MS) {
      try {
        // İptal edilen oturumun süresi uzamaz: koşul yazma işleminde okunur.
        await this.db.tx(() => this.db.run('UPDATE session SET last_seen_at = ? WHERE id_hash = ? AND revoked_at IS NULL', [now, idHash]), { aux: true, cls: 'istek' })
      } catch (err) {
        // Kullanım damgası yazılamazsa istek düşmez.
        this.logger?.warn({ err }, 'last_seen_at write failed')
      }
    }
    return { idHash, csrfHash: r.csrf_token_hash, customerView: r.customer_view === 1 }
  }

  verifyCsrf(s: SessionInfo, token: string | undefined): boolean {
    return token !== undefined && token.length > 0 && token.length <= 128 && safeEqual(sha256Hex(token), s.csrfHash)
  }

  // İptal 60 sn sınıfındadır: uzun sırada da, istemci ayrılsa da tamamlanır.
  async revoke(idHash: string): Promise<boolean> {
    return (await this.db.tx(() => this.db.run('UPDATE session SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL', [this.clock.nowIso(), idHash]), { cls: 'guvenlik' })).changes > 0
  }

  /** Tüm (ya da `except` dışındaki) açık oturumları düşürür; sayıyı döner (V3.3.3). */
  async revokeAll(except?: string): Promise<number> {
    return (await this.db.tx(() => this.db.run('UPDATE session SET revoked_at = ? WHERE revoked_at IS NULL AND id_hash <> ?', [this.clock.nowIso(), except ?? '']), { cls: 'guvenlik' })).changes
  }

  /** Oturumun CSRF belirtecini yeniler (yeni değer yalnız yanıtta; DB'de özet). `GET /me` ön yüze verir. */
  async rotateCsrf(idHash: string): Promise<string> {
    const csrfToken = b64url(randomBytes(32))
    await this.db.tx(() => this.db.run('UPDATE session SET csrf_token_hash = ? WHERE id_hash = ? AND revoked_at IS NULL', [sha256Hex(csrfToken), idHash]), { aux: true })
    return csrfToken
  }

  async setCustomerView(idHash: string, on: boolean): Promise<void> {
    await this.db.run('UPDATE session SET customer_view = ? WHERE id_hash = ?', [on ? 1 : 0, idHash])
  }

  /** SSE akışı için salt okunur durum: oturum hâlâ geçerli mi ve müşteri görünümü açık mı (kayan süreyi uzatmaz). */
  async streamState(idHash: string): Promise<{ valid: boolean; customerView: boolean }> {
    const r = (await this.db.get('SELECT expires_at, revoked_at, customer_view FROM session WHERE id_hash = ?', [idHash])) as { expires_at: string; revoked_at: string | null; customer_view: number }
      | undefined
    if (!r || r.revoked_at !== null || r.expires_at <= this.clock.nowIso()) return { valid: false, customerView: false }
    return { valid: true, customerView: r.customer_view === 1 }
  }
}
