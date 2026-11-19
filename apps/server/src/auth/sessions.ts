import { randomBytes } from 'node:crypto'
import type { Clock as DomainClock } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { b64url, safeEqual, sha256Hex } from './crypto.js'

// Oturum (spec-0001 §6.1 `session`, §11.1 V3): 32 bayt rastgele, DB'de yalnız sha256; boşta 12 sa (kayan), mutlak 7 gün.
// Çerez değeri ham belirteçtir; `Principal.sessionId` DB'deki özettir (ham değer hiçbir yere yazılmaz).

export const COOKIE_NAME = '__Host-tt_sid'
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
    private readonly db: Db,
    private readonly clock: DomainClock,
    private readonly idleMs: number = IDLE_MS,
  ) {}

  /** Her girişte yeni belirteç (V3.2.3). */
  create(meta: { ip?: string | undefined; userAgent?: string | undefined } = {}): CreatedSession {
    const id = b64url(randomBytes(32))
    const csrfToken = b64url(randomBytes(32))
    const now = this.clock.nowIso()
    const expiresAt = new Date(Date.parse(now) + ABSOLUTE_MS).toISOString()
    this.db
      .prepare('INSERT INTO session (id_hash, created_at, last_seen_at, expires_at, user_agent, ip, csrf_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(sha256Hex(id), now, now, expiresAt, meta.userAgent?.slice(0, 256) ?? null, meta.ip ?? null, sha256Hex(csrfToken))
    return { id, csrfToken, expiresAt }
  }

  /** Geçerli oturum ya da null (yok, iptal, mutlak süre ya da boşta süre dolmuş). Kayan süreyi uzatır. */
  authenticate(rawId: string): SessionInfo | null {
    if (!SID_RE.test(rawId)) return null
    const idHash = sha256Hex(rawId)
    const r = this.db.prepare('SELECT id_hash, last_seen_at, expires_at, csrf_token_hash, revoked_at, customer_view FROM session WHERE id_hash = ?').get(idHash) as
      | { id_hash: string; last_seen_at: string; expires_at: string; csrf_token_hash: string; revoked_at: string | null; customer_view: number }
      | undefined
    if (!r || r.revoked_at !== null) return null
    const now = this.clock.nowIso()
    const nowMs = Date.parse(now)
    if (r.expires_at <= now || nowMs - Date.parse(r.last_seen_at) >= this.idleMs) return null
    if (nowMs - Date.parse(r.last_seen_at) >= TOUCH_EVERY_MS) this.db.prepare('UPDATE session SET last_seen_at = ? WHERE id_hash = ?').run(now, idHash)
    return { idHash, csrfHash: r.csrf_token_hash, customerView: r.customer_view === 1 }
  }

  verifyCsrf(s: SessionInfo, token: string | undefined): boolean {
    return token !== undefined && token.length > 0 && token.length <= 128 && safeEqual(sha256Hex(token), s.csrfHash)
  }

  revoke(idHash: string): boolean {
    return this.db.prepare('UPDATE session SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL').run(this.clock.nowIso(), idHash).changes > 0
  }

  /** Tüm (ya da `except` dışındaki) açık oturumları düşürür; sayıyı döner (V3.3.3). */
  revokeAll(except?: string): number {
    return this.db
      .prepare('UPDATE session SET revoked_at = ? WHERE revoked_at IS NULL AND id_hash <> ?')
      .run(this.clock.nowIso(), except ?? '').changes
  }

  /** Oturumun CSRF belirtecini yeniler (yeni değer yalnız yanıtta; DB'de özet). `GET /me` ön yüze verir. */
  rotateCsrf(idHash: string): string {
    const csrfToken = b64url(randomBytes(32))
    this.db.prepare('UPDATE session SET csrf_token_hash = ? WHERE id_hash = ? AND revoked_at IS NULL').run(sha256Hex(csrfToken), idHash)
    return csrfToken
  }

  setCustomerView(idHash: string, on: boolean): void {
    this.db.prepare('UPDATE session SET customer_view = ? WHERE id_hash = ?').run(on ? 1 : 0, idHash)
  }

  /** SSE akışı için salt okunur durum: oturum hâlâ geçerli mi ve müşteri görünümü açık mı (kayan süreyi uzatmaz). */
  streamState(idHash: string): { valid: boolean; customerView: boolean } {
    const r = this.db.prepare('SELECT expires_at, revoked_at, customer_view FROM session WHERE id_hash = ?').get(idHash) as { expires_at: string; revoked_at: string | null; customer_view: number } | undefined
    if (!r || r.revoked_at !== null || r.expires_at <= this.clock.nowIso()) return { valid: false, customerView: false }
    return { valid: true, customerView: r.customer_view === 1 }
  }
}
