import type { Clock as DomainClock } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { safeEqual } from './crypto.js'
import { codeHash, generateCode, normalizeCode } from './words.js'

// Kayıt ve kurtarma kodları (spec-0001 §6.1 `enroll_code`, §10.1, §20.4). 128 bit, 10 dk, tek kullanım; DB'de yalnız
// özet; karşılaştırma sabit zamanlı (B-13). Yalnız host CLI üretir (cli.ts); HTTP yolu yoktur.

export const CODE_TTL_MS = 10 * 60_000
export type CodePurpose = 'enroll' | 'recovery'

export class EnrollCodeService {
  constructor(
    private readonly db: Db,
    private readonly clock: DomainClock,
  ) {}

  /** Yeni kod üretir; aynı amaçtaki eski kullanılmamış kodlar geçersiz kılınır (aynı anda tek geçerli kod). */
  issue(purpose: CodePurpose): { code: string; expiresAt: string } {
    const code = generateCode()
    const now = this.clock.nowIso()
    const expiresAt = new Date(Date.parse(now) + CODE_TTL_MS).toISOString()
    this.db.transaction(() => {
      this.db.prepare('UPDATE enroll_code SET used_at = ? WHERE purpose = ? AND used_at IS NULL').run(now, purpose)
      this.db.prepare('INSERT INTO enroll_code (code_hash, purpose, created_at, expires_at) VALUES (?, ?, ?, ?)').run(codeHash(code), purpose, now, expiresAt)
    }).immediate()
    return { code, expiresAt }
  }

  /** Geçerli (kullanılmamış, süresi dolmamış) koda karşılık gelen özet; yoksa null. Tüm adaylarla sabit zamanlı karşılaştırır. */
  find(input: string, purpose: CodePurpose): string | null {
    const canonical = normalizeCode(input)
    if (canonical === null) return null
    const want = codeHash(canonical)
    const rows = this.db.prepare('SELECT code_hash FROM enroll_code WHERE purpose = ? AND used_at IS NULL AND expires_at > ?').all(purpose, this.clock.nowIso()) as Array<{ code_hash: string }>
    let found: string | null = null
    for (const r of rows) if (safeEqual(r.code_hash, want)) found = r.code_hash
    return found
  }

  /** Atomik tüketim (kayıt işleminin içinde çağrılır). false = zaten kullanılmış ya da süresi dolmuş. */
  consume(hash: string, purpose: CodePurpose): boolean {
    const now = this.clock.nowIso()
    return this.db.prepare('UPDATE enroll_code SET used_at = ? WHERE code_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?').run(now, hash, purpose, now).changes === 1
  }
}
