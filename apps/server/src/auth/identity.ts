import { credChallenge, type Clock as DomainClock, type IdGen, type Principal } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { AuditService } from '../audit/service.js'
import type { Db } from '../db/connection.js'
import { constraintError } from '../db/dialect.js'
import { AppError } from '../http/problem.js'
import type { NotificationService } from '../notifications/service.js'
import { proveStep } from '../core/assertion.js'
import { ChallengeService, type ChallengePurpose } from './challenges.js'
import { b64url } from './crypto.js'
import { EnrollCodeService } from './enroll-codes.js'
import { SessionService, type CreatedSession } from './sessions.js'
import { SignRegistry, type SignRequest } from './sign.js'
import { AssertionError, WebAuthn, type AssertionInput, type AttestationInput, type StoredCredential } from './webauthn.js'

// Passkey akışları (spec-0001 §10.1-10.3, §20.4, §20.11; ADR-0008: passkey İSTEĞE BAĞLI ek giriş/imza yöntemidir): kayıt (oturum +
// parola yeniden doğrulaması, kurtarma, eski kayıt kodu), passkey ile giriş, liste/silme ve imza/onay için bağlı assertion
// doğrulaması (`verifyBound`). Parola girişi `password-auth.ts`'tedir.
// Tüm yazmalar tek işlemde ve denetimle birliktedir (§20.5); gizli değerler (kod, assertion, çerez) denetime girmez.

export interface RequestCtx {
  requestId: string | null
  ip?: string | undefined
  userAgent?: string | undefined
}

export interface CredentialView {
  id: string
  label: string
  createdAt: string
  lastUsedAt: string | null
  deviceType: 'platform' | 'phone' | 'security_key' | 'unknown'
}

/** `transports` -> cihaz türü: dahili = bu cihaz, hybrid = telefon, usb/nfc/ble = güvenlik anahtarı. */
export function deviceTypeOf(transports: string | null): CredentialView['deviceType'] {
  let t: string[]
  try {
    t = transports ? (JSON.parse(transports) as string[]) : []
  } catch {
    t = []
  }
  if (t.includes('hybrid')) return 'phone'
  if (t.includes('internal')) return 'platform'
  if (t.some((x) => x === 'usb' || x === 'nfc' || x === 'ble')) return 'security_key'
  return 'unknown'
}

interface CredRow {
  id: string
  public_key: Buffer
  sign_count: number
  transports: string | null
  label: string | null
  created_at: string
  last_used_at: string | null
}

const unauthenticated = (detail = 'Authentication failed.'): AppError => new AppError(401, 'unauthenticated', 'Unauthenticated', detail)
const assertionInvalid = (): AppError => new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')

export interface IdentityDeps {
  db: Db
  clock: DomainClock
  ids: IdGen
  logger: Logger
  audit: AuditService
  notifications: NotificationService
  webauthn: WebAuthn
  challenges: ChallengeService
  sessions: SessionService
  codes: EnrollCodeService
  sign: SignRegistry
}

export class IdentityService {
  constructor(private readonly d: IdentityDeps) {
    // `credential` konusu: ek passkey (`add`) ve silme (`remove`).
    d.sign.register('credential', (req) => this.credentialSubject(req))
  }

  /* ---------- passkey deposu ---------- */

  private activeRows(): CredRow[] {
    return this.d.db.prepare('SELECT id, public_key, sign_count, transports, label, created_at, last_used_at FROM webauthn_credential WHERE revoked_at IS NULL ORDER BY created_at, id').all() as CredRow[]
  }

  activeCredentialCount(): number {
    return (this.d.db.prepare('SELECT COUNT(*) AS c FROM webauthn_credential WHERE revoked_at IS NULL').get() as { c: number }).c
  }

  activeIds(): string[] {
    return this.activeRows().map((r) => r.id)
  }

  isKnownCredential(id: string): boolean {
    return this.d.db.prepare('SELECT 1 FROM webauthn_credential WHERE id = ? AND revoked_at IS NULL').get(id) !== undefined
  }

  private stored(id: string): StoredCredential | null {
    const r = this.d.db.prepare('SELECT id, public_key, sign_count, transports FROM webauthn_credential WHERE id = ? AND revoked_at IS NULL').get(id) as Pick<CredRow, 'id' | 'public_key' | 'sign_count' | 'transports'> | undefined
    return r ? { id: r.id, publicKey: r.public_key, signCount: r.sign_count, transports: r.transports ? (JSON.parse(r.transports) as string[]) : [] } : null
  }

  list(): CredentialView[] {
    return this.activeRows().map((r) => ({ id: r.id, label: r.label ?? 'Passkey', createdAt: r.created_at, lastUsedAt: r.last_used_at, deviceType: deviceTypeOf(r.transports) }))
  }

  /** `PATCH /credentials/{id}` (C+W): yalnız ad değişir; denetlenir, oturumlar düşmez. */
  rename(id: string, label: string, principal: Principal, ctx: RequestCtx): CredentialView {
    const name = label.trim()
    this.d.db
      .transaction(() => {
        if (!this.isKnownCredential(id)) throw new AppError(404, 'not_found', 'Not found', 'The credential does not exist.')
        this.d.db.prepare('UPDATE webauthn_credential SET label = ? WHERE id = ?').run(name, id)
        this.d.audit.append({ principal, action: 'renameCredential', recordType: 'credential', recordId: id, summary: 'Passkey adı değiştirildi', requestId: ctx.requestId, payload: {} })
      })
      .immediate()
    return this.list().find((c) => c.id === id)!
  }

  recoveryReviewPending(): boolean {
    return (this.d.db.prepare("SELECT recovery_review_at AS r FROM ceo_user WHERE id = 'ceo'").get() as { r: string | null } | undefined)?.r != null
  }

  dismissRecoveryReview(): void {
    this.d.db.prepare("UPDATE ceo_user SET recovery_review_at = NULL WHERE id = 'ceo'").run()
  }

  /* ---------- bağlı assertion (imza, onay, token, passkey işlemleri) ---------- */

  /**
   * Oturuma bağlı challenge'ı yakar, DB'deki alanlardan yeniden hesaplar ve assertion'ı doğrular (§20.11). Hata her zaman
   * `422 assertion_invalid` (nonce kullanılmış/süresi geçmiş/başka konu, challenge uyuşmazlığı, imza, type/origin/crossOrigin/UV,
   * signCount). Başarıda passkey sayacı güncellenir. T-20 imza ve onay uçları aynı yardımcıyı kullanır.
   */
  async verifyBound(a: {
    sessionId: string
    nonce: string
    subjectType: string
    subjectId: string
    purpose?: ChallengePurpose
    /** Domain challenge fonksiyonu: nonce ve DB'deki `bind_json` ile ham baytları yeniden üretir. */
    recompute: (nonce: string, bind: Record<string, unknown> | null) => Uint8Array
    assertion: AssertionInput
  }): Promise<{ credentialId: string }> {
    const row = this.d.challenges.consume(a.nonce, { purpose: a.purpose ?? 'sign', sessionId: a.sessionId, subjectType: a.subjectType, subjectId: a.subjectId })
    if (!row) throw assertionInvalid()
    const expected = b64url(a.recompute(a.nonce, row.bind))
    if (expected !== row.challenge) throw assertionInvalid()
    const cred = this.stored(a.assertion.id)
    if (!cred) throw assertionInvalid()
    try {
      const { newCounter } = await this.d.webauthn.verifyAssertion(a.assertion, expected, cred)
      this.d.db.prepare('UPDATE webauthn_credential SET sign_count = ?, last_used_at = ? WHERE id = ?').run(newCounter, this.d.clock.nowIso(), cred.id)
      return { credentialId: cred.id }
    } catch (e) {
      if (e instanceof AssertionError) {
        this.onAssertionFailure(e, cred.id)
        throw assertionInvalid()
      }
      throw e
    }
  }

  private onAssertionFailure(e: AssertionError, credentialId: string): void {
    this.d.logger.warn({ kind: e.kind, reason: e.message, credentialId }, 'webauthn assertion rejected')
    if (e.kind === 'sign_count') {
      this.d.notifications.notify({ event: 'audit_alarm', title: 'Passkey sayacı geriledi (olası klon)', meta: `Passkey ${credentialId.slice(0, 8)}…`, toPath: '/ayarlar/guvenlik' })
    }
  }

  /* ---------- kayıt ---------- */

  /** `register/options`: üç yol birbirini dışlar (§20.4). Kodlar geçersizse hep aynı `401`. */
  async registerOptions(input: { enrollCode: string } | { recoveryCode: string } | { sessionReauth: true } | { assertion: AssertionInput; nonce: string }, principal: Principal | null) {
    let subjectType: 'enroll' | 'recovery' | 'credential'
    let bind: Record<string, unknown> = {}
    let sessionId: string | undefined
    if ('enrollCode' in input) {
      if (this.activeCredentialCount() > 0) throw unauthenticated('Registration code is not valid.')
      const h = this.d.codes.find(input.enrollCode, 'enroll')
      if (!h) throw unauthenticated('Registration code is not valid.')
      subjectType = 'enroll'
      bind = { codeHash: h }
    } else if ('recoveryCode' in input) {
      const h = this.d.codes.find(input.recoveryCode, 'recovery')
      if (!h) throw unauthenticated('Recovery code is not valid.')
      subjectType = 'recovery'
      bind = { codeHash: h }
    } else if ('sessionReauth' in input) {
      // Oturumlu süper admin, parolasını yeniden doğrulamış (rota): ek passkey kaydı (ADR-0008).
      if (principal?.kind !== 'ceo' || !principal.sessionId) throw unauthenticated('A signed-in session is required.')
      subjectType = 'credential'
      sessionId = principal.sessionId
    } else {
      if (principal?.kind !== 'ceo' || !principal.sessionId) throw unauthenticated('A signed-in session is required.')
      await this.verifyBound({
        sessionId: principal.sessionId,
        nonce: input.nonce,
        subjectType: 'credential',
        subjectId: 'add',
        recompute: (nonce) => credChallenge({ action: 'add', nonce }),
        assertion: input.assertion,
      })
      subjectType = 'credential'
      sessionId = principal.sessionId
    }
    const ch = this.d.challenges.create({ purpose: 'register', subjectType, bind, ...(sessionId ? { sessionId } : {}) })
    const options = await this.d.webauthn.registrationOptions({ challenge: Buffer.from(ch.challenge, 'base64url'), displayName: 'CEO', excludeIds: this.activeIds() })
    return { nonce: ch.nonce, options }
  }

  /** `register/verify`: kaydı tek işlemde yazar. İlk kurulumda oturum açar; kurtarma ve ek passkey'de açmaz. */
  async registerVerify(input: { nonce: string; attestation: AttestationInput }, principal: Principal | null, ctx: RequestCtx): Promise<{ credentialId: string; session?: CreatedSession }> {
    const sessionId = principal?.kind === 'ceo' ? (principal.sessionId ?? null) : null
    const row = this.d.challenges.consume(input.nonce, { purpose: 'register', sessionId })
    if (!row) throw assertionInvalid()
    let cred
    try {
      cred = await this.d.webauthn.verifyRegistration(input.attestation, row.challenge)
    } catch (e) {
      if (e instanceof AssertionError) {
        this.d.logger.warn({ reason: e.message }, 'webauthn registration rejected')
        throw assertionInvalid()
      }
      throw e
    }
    const mode = row.subjectType as 'enroll' | 'recovery' | 'credential'
    const codeHash = typeof row.bind?.codeHash === 'string' ? row.bind.codeHash : null
    const now = this.d.clock.nowIso()
    const actor: Principal = { kind: 'ceo', ...(sessionId ? { sessionId } : {}) }
    let created: CreatedSession | undefined

    try {
      this.d.db
        .transaction(() => {
          if (mode === 'enroll') {
            if (!codeHash || this.activeCredentialCount() > 0 || !this.d.codes.consume(codeHash, 'enroll')) throw new AppError(409, 'enroll_used', 'Enrollment code used', 'The registration code was already used or has expired.')
          } else if (mode === 'recovery') {
            if (!codeHash || !this.d.codes.consume(codeHash, 'recovery')) throw new AppError(409, 'enroll_used', 'Recovery code used', 'The recovery code was already used or has expired.')
          } else if (sessionId === null) {
            throw assertionInvalid()
          }
          this.d.db.prepare("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', ?) ON CONFLICT (id) DO NOTHING").run(now)
          const label = `Passkey ${(this.d.db.prepare('SELECT COUNT(*) AS c FROM webauthn_credential').get() as { c: number }).c + 1}`
          this.d.db
            .prepare('INSERT INTO webauthn_credential (id, public_key, sign_count, transports, aaguid, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(cred.id, cred.publicKey, cred.signCount, JSON.stringify(cred.transports), cred.aaguid, label, now)
          const audit = (action: string, summary: string, p: Principal = actor) =>
            this.d.audit.append({ principal: p, action, recordType: 'credential', recordId: cred.id, summary, requestId: ctx.requestId, payload: { mode } }, { anchor: true })
          if (mode === 'enroll') {
            audit('credentialRegistered', 'İlk passkey kaydedildi')
            created = this.d.sessions.create({ ip: ctx.ip, userAgent: ctx.userAgent })
          } else if (mode === 'recovery') {
            // Tüm oturumlar düşer; eski passkey'ler iptal edilmez ama CEO'ya gözden geçirme listesi gösterilir (§20.4).
            const dropped = this.d.sessions.revokeAll()
            this.d.db.prepare("UPDATE ceo_user SET recovery_review_at = ? WHERE id = 'ceo'").run(now)
            this.d.audit.append({ principal: actor, action: 'recoveryUsed', recordType: 'credential', recordId: cred.id, summary: 'Kurtarma kodu kullanıldı; tüm oturumlar düştü', requestId: ctx.requestId, payload: { sessionsRevoked: dropped } }, { anchor: true })
            audit('credentialRegistered', 'Kurtarma ile yeni passkey kaydedildi')
            this.d.notifications.notify({ event: 'recovery_used', title: 'Kurtarma kodu kullanıldı', meta: "Eski passkey'leri gözden geçirin", toPath: '/ayarlar/guvenlik' })
          } else {
            const dropped = this.d.sessions.revokeAll(sessionId ?? undefined)
            this.d.audit.append({ principal: actor, action: 'addCredential', recordType: 'credential', recordId: cred.id, summary: 'Ek passkey eklendi; diğer oturumlar düştü', requestId: ctx.requestId, payload: { sessionsRevoked: dropped } }, { anchor: true })
          }
        })
        .immediate()
    } catch (e) {
      if (constraintError(e)?.kind === 'pk') throw assertionInvalid()
      throw e
    }
    return created ? { credentialId: cred.id, session: created } : { credentialId: cred.id }
  }

  /* ---------- giriş / çıkış ---------- */

  /** `login/options`: keşfedilebilir (resident) credential; istemci bildiği credentialId'yi verirse yalnız onu önerir. */
  async loginOptions(credentialId?: string) {
    const known = credentialId !== undefined && this.isKnownCredential(credentialId) ? [credentialId] : []
    const ch = this.d.challenges.create({ purpose: 'login' })
    const options = await this.d.webauthn.authenticationOptions({ challenge: Buffer.from(ch.challenge, 'base64url'), allowIds: known })
    return { nonce: ch.nonce, options }
  }

  /** `login/verify`: her başarısızlık aynı `401` (oracle yok); tek istisna doğrulanmış imzayla gelen geri giden sayaç (§20.11). */
  async loginVerify(input: { nonce: string; assertion: AssertionInput }, previousSession: string | null, ctx: RequestCtx): Promise<CreatedSession> {
    const row = this.d.challenges.consume(input.nonce, { purpose: 'login', sessionId: null })
    if (!row) throw unauthenticated()
    const cred = this.stored(input.assertion.id)
    if (!cred) throw unauthenticated()
    let newCounter: number
    try {
      ;({ newCounter } = await this.d.webauthn.verifyAssertion(input.assertion, row.challenge, cred))
    } catch (e) {
      if (e instanceof AssertionError) {
        this.onAssertionFailure(e, cred.id)
        if (e.kind === 'sign_count') throw assertionInvalid()
        throw unauthenticated()
      }
      throw e
    }
    const now = this.d.clock.nowIso()
    return this.d.db
      .transaction(() => {
        this.d.db.prepare('UPDATE webauthn_credential SET sign_count = ?, last_used_at = ? WHERE id = ?').run(newCounter, now, cred.id)
        if (previousSession) this.d.sessions.revoke(previousSession)
        const s = this.d.sessions.create({ ip: ctx.ip, userAgent: ctx.userAgent })
        this.d.audit.append({ principal: { kind: 'ceo' }, action: 'login', recordType: 'session', recordId: cred.id, summary: 'CEO girişi', requestId: ctx.requestId })
        return s
      })
      .immediate()
  }

  /* ---------- passkey silme ---------- */

  private credentialSubject(req: SignRequest) {
    const add = req.subjectId === 'add'
    if (!add) {
      if (!this.isKnownCredential(req.subjectId)) throw new AppError(404, 'not_found', 'Not found', 'The credential does not exist.')
    }
    const credentialId = add ? undefined : req.subjectId
    return {
      subjectId: req.subjectId,
      challenge: (nonce: string) => credChallenge({ action: add ? 'add' : 'remove', ...(credentialId ? { credentialId } : {}), nonce }),
    }
  }

  /** `DELETE /credentials/{id}` (C+W). Oturum yeter, assertion isteğe bağlı; passkey isteğe bağlı olduğundan sonuncusu da silinebilir (parola kalır). Silme tüm diğer oturumları düşürür (V3.3.3). */
  async deleteCredential(id: string, input: { nonce?: string | undefined; assertion?: unknown }, principal: Principal & { kind: 'ceo' }, ctx: RequestCtx): Promise<void> {
    if (!principal.sessionId) throw unauthenticated()
    const sessionId = principal.sessionId
    await proveStep({
      require: false,
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) => this.verifyBound({ sessionId, nonce, subjectType: 'credential', subjectId: id, recompute: (n) => credChallenge({ action: 'remove', credentialId: id, nonce: n }), assertion }),
    })
    this.d.db
      .transaction(() => {
        if (!this.isKnownCredential(id)) throw new AppError(404, 'not_found', 'Not found', 'The credential does not exist.')
        this.d.db.prepare('UPDATE webauthn_credential SET revoked_at = ? WHERE id = ?').run(this.d.clock.nowIso(), id)
        const dropped = this.d.sessions.revokeAll(sessionId)
        this.d.audit.append({ principal, action: 'deleteCredential', recordType: 'credential', recordId: id, summary: 'Passkey silindi; diğer oturumlar düştü', requestId: ctx.requestId, payload: { sessionsRevoked: dropped } }, { anchor: true })
      })
      .immediate()
  }
}
