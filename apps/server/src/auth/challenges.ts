import { randomBytes } from 'node:crypto'
import type { Clock as DomainClock } from '@tabtab/domain'
import { asyncOf, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { b64url } from './crypto.js'

// WebAuthn challenge deposu (spec-0001 §6.1 `webauthn_challenge`, §10, §20.11). 120 sn, tek kullanım (`used_at`),
// kimliksiz challenge toplamı 200 ile sınırlı (B-13). `challenge` metni authenticator'a gönderilen değerdir
// (base64url); imza türü challenge'larda doğrulamada DB'deki alanlardan yeniden hesaplanır (§20.11).

export const CHALLENGE_TTL_MS = 120_000
export const OPEN_UNAUTH_CAP = 200

export type ChallengePurpose = 'login' | 'register' | 'sign' | 'approve'

export interface ChallengeRow {
  nonce: string
  purpose: ChallengePurpose
  subjectType: string | null
  subjectId: string | null
  versionN: number | null
  bodyHash: string | null
  challenge: string
  sessionId: string | null
  bind: Record<string, unknown> | null
}

export interface CreateChallenge {
  purpose: ChallengePurpose
  subjectType?: string
  subjectId?: string
  versionN?: number
  bodyHash?: string
  sessionId?: string
  bind?: Record<string, unknown>
  /** Verilmezse 32 bayt rastgele; imza türü challenge'larda domain fonksiyonunun çıktısı (nonce'a bağlı). */
  challenge?: (nonce: string) => Uint8Array
}

export interface ConsumeExpect {
  purpose: ChallengePurpose
  /** `null`: oturumsuz (login/register); dize: bu oturuma bağlı olmalı. */
  sessionId: string | null
  subjectType?: string
  subjectId?: string
}

interface Raw {
  nonce: string
  purpose: ChallengePurpose
  subject_type: string | null
  subject_id: string | null
  version_n: number | null
  body_hash: string | null
  challenge: string
  session_id: string | null
  bind_json: string | null
}

export class ChallengeService {
  constructor(
    private readonly conn: Db,
    private readonly clock: DomainClock,
  ) {}

  private get db(): AsyncDb {
    return asyncOf(this.conn)
  }

  async create(i: CreateChallenge): Promise<{ nonce: string; challenge: string; expiresAt: string }> {
    const nonce = b64url(randomBytes(16))
    const bytes = i.challenge ? i.challenge(nonce) : randomBytes(32)
    const challenge = b64url(bytes)
    const now = this.clock.nowIso()
    const expiresAt = new Date(Date.parse(now) + CHALLENGE_TTL_MS).toISOString()
    await this.db.tx(
      async () => {
        if (i.sessionId === undefined) await this.capUnauth(now)
        await this.db.run(
          `INSERT INTO webauthn_challenge (nonce, purpose, subject_type, subject_id, version_n, body_hash, challenge, session_id, bind_json, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [nonce, i.purpose, i.subjectType ?? null, i.subjectId ?? null, i.versionN ?? null, i.bodyHash ?? null, challenge, i.sessionId ?? null, i.bind ? JSON.stringify(i.bind) : null, now, expiresAt],
        )
      },
      { aux: true },
    )
    return { nonce, challenge, expiresAt }
  }

  /** Açık (kullanılmamış, süresi geçmemiş) kimliksiz challenge sayısı 200'ü aşmaz; en eskiler silinir (§8.3, B-13). */
  private async capUnauth(nowIso: string): Promise<void> {
    const open = (await this.db.get('SELECT COUNT(*) AS c FROM webauthn_challenge WHERE session_id IS NULL AND used_at IS NULL AND expires_at > ?', [nowIso])) as { c: number }
    const excess = open.c - (OPEN_UNAUTH_CAP - 1)
    if (excess > 0) {
      await this.db.run('DELETE FROM webauthn_challenge WHERE nonce IN (SELECT nonce FROM webauthn_challenge WHERE session_id IS NULL AND used_at IS NULL AND expires_at > ? ORDER BY created_at, nonce LIMIT ?)', [nowIso, excess])
    }
  }

  /**
   * Nonce'u atomik olarak yakar (tek kullanım). Süresi geçmiş/kullanılmış/başka amaç-oturum-konu için null.
   * Beklenti uyuşmazlığında da nonce yanmış kalır (deneme tekrar edilemez).
   */
  async consume(nonce: string, expect: ConsumeExpect): Promise<ChallengeRow | null> {
    // Kendi kısa işlemi: imza doğrulamasından önce COMMIT olur; yardımcı yazma sayılır (asıl yazma yetkiyi yine sorar).
    const r = (await this.db.tx(
      async () => {
        const now = this.clock.nowIso()
        return this.db.get('UPDATE webauthn_challenge SET used_at = ? WHERE nonce = ? AND used_at IS NULL AND expires_at > ? RETURNING *', [now, nonce, now])
      },
      { aux: true },
    )) as Raw | undefined
    if (!r) return null
    if (r.purpose !== expect.purpose) return null
    if ((r.session_id ?? null) !== expect.sessionId) return null
    if (expect.subjectType !== undefined && r.subject_type !== expect.subjectType) return null
    if (expect.subjectId !== undefined && r.subject_id !== expect.subjectId) return null
    return {
      nonce: r.nonce,
      purpose: r.purpose,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      versionN: r.version_n,
      bodyHash: r.body_hash,
      challenge: r.challenge,
      sessionId: r.session_id,
      bind: r.bind_json ? (JSON.parse(r.bind_json) as Record<string, unknown>) : null,
    }
  }
}
