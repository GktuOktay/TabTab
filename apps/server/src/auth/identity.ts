import { credChallenge, type Clock as DomainClock, type IdGen, type Principal } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { AuditService } from '../audit/service.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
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

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get sessions(): Async<SessionService> {
    return asAsync(this.d.sessions)
  }

  /* ---------- passkey deposu ---------- */

  private async activeRows(): Promise<CredRow[]> {
    return (await this.db.all('SELECT id, public_key, sign_count, transports, label, created_at, last_used_at FROM webauthn_credential WHERE revoked_at IS NULL ORDER BY created_at, id')) as CredRow[]
  }

  async activeCredentialCount(): Promise<number> {
    return ((await this.db.get('SELECT COUNT(*) AS c FROM webauthn_credential WHERE revoked_at IS NULL')) as { c: number }).c
  }

  async activeIds(): Promise<string[]> {
    return (await this.activeRows()).map((r) => r.id)
  }

  async isKnownCredential(id: string): Promise<boolean> {
    return (await this.db.get('SELECT 1 FROM webauthn_credential WHERE id = ? AND revoked_at IS NULL', [id])) !== undefined
  }

  private async stored(id: string): Promise<StoredCredential | null> {
    const r = (await this.db.get('SELECT id, public_key, sign_count, transports FROM webauthn_credential WHERE id = ? AND revoked_at IS NULL', [id])) as Pick<CredRow, 'id' | 'public_key' | 'sign_count' | 'transports'> | undefined
    return r ? { id: r.id, publicKey: r.public_key, signCount: r.sign_count, transports: r.transports ? (JSON.parse(r.transports) as string[]) : [] } : null
  }

  async list(): Promise<CredentialView[]> {
    return (await this.activeRows()).map((r) => ({ id: r.id, label: r.label ?? 'Passkey', createdAt: r.created_at, lastUsedAt: r.last_used_at, deviceType: deviceTypeOf(r.transports) }))
  }

  /** `PATCH /credentials/{id}` (C+W): yalnız ad değişir; denetlenir, oturumlar düşmez. */
  async rename(id: string, label: string, principal: Principal, ctx: RequestCtx): Promise<CredentialView> {
    const name = label.trim()
    await this.db.tx(async () => {
      if (!(await this.isKnownCredential(id))) throw new AppError(404, 'not_found', 'Not found', 'The credential does not exist.')
      await this.db.run('UPDATE webauthn_credential SET label = ? WHERE id = ?', [name, id])
      await this.d.audit.appendAsync({ principal, action: 'renameCredential', recordType: 'credential', recordId: id, summary: 'Passkey adı değiştirildi', requestId: ctx.requestId, payload: {} })
    })
    return (await this.list()).find((c) => c.id === id)!
  }

  async recoveryReviewPending(): Promise<boolean> {
    return ((await this.db.get("SELECT recovery_review_at AS r FROM ceo_user WHERE id = 'ceo'")) as { r: string | null } | undefined)?.r != null
  }

  async dismissRecoveryReview(): Promise<void> {
    await this.db.run("UPDATE ceo_user SET recovery_review_at = NULL WHERE id = 'ceo'")
  }

  /* ---------- bağlı assertion (imza, onay, token, passkey işlemleri) ---------- */

  /**
   * Oturuma bağlı challenge'ı yakar, DB'deki alanlardan yeniden hesaplar ve assertion'ı doğrular (§20.11). Hata her zaman
   * `422 assertion_invalid` (nonce kullanılmış/süresi geçmiş/başka konu, challenge uyuşmazlığı, imza, type/origin/crossOrigin/UV,
   * signCount, ya da passkey artık etkin değil). Başarıda passkey sayacı güncellenir. T-20 imza ve onay uçları aynı yardımcıyı kullanır.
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
    const row = await this.d.challenges.consume(a.nonce, { purpose: a.purpose ?? 'sign', sessionId: a.sessionId, subjectType: a.subjectType, subjectId: a.subjectId })
    if (!row) throw assertionInvalid()
    const expected = b64url(a.recompute(a.nonce, row.bind))
    if (expected !== row.challenge) throw assertionInvalid()
    const cred = await this.stored(a.assertion.id)
    if (!cred) throw assertionInvalid()
    let newCounter: number
    try {
      ;({ newCounter } = await this.d.webauthn.verifyAssertion(a.assertion, expected, cred))
    } catch (e) {
      if (e instanceof AssertionError) {
        await this.onAssertionFailure(e, cred.id)
        throw assertionInvalid()
      }
      throw e
    }
    if (!(await this.db.tx(() => this.advanceCounter(cred.id, newCounter), { aux: true }))) {
      await this.onLostCounter(cred.id)
      throw assertionInvalid()
    }
    return { credentialId: cred.id }
  }

  /** Koşullu yazma: passkey hâlâ etkin ve sayaç ileri gidiyor (sayacı hep 0 olan passkey hariç). false: 0 satır. */
  private async advanceCounter(id: string, counter: number): Promise<boolean> {
    const r = await this.db.run('UPDATE webauthn_credential SET sign_count = ?, last_used_at = ? WHERE id = ? AND revoked_at IS NULL AND (sign_count < ? OR (sign_count = 0 AND ? = 0))', [counter, this.d.clock.nowIso(), id, counter, counter])
    return r.changes === 1
  }

  /** `advanceCounter` 0 satır: passkey hâlâ etkinse sayaç başka doğrulamayla geçilmiştir (olası klon). */
  private async onLostCounter(id: string): Promise<boolean> {
    if (!(await this.isKnownCredential(id))) return false
    await this.onAssertionFailure(new AssertionError('sign_count', 'signCount artmadı'), id)
    return true
  }

  private async onAssertionFailure(e: AssertionError, credentialId: string): Promise<void> {
    this.d.logger.warn({ kind: e.kind, reason: e.message, credentialId }, 'webauthn assertion rejected')
    if (e.kind !== 'sign_count') return
    try {
      await this.db.tx(() => this.d.notifications.notifyAsync({ event: 'audit_alarm', title: 'Passkey sayacı geriledi (olası klon)', meta: `Passkey ${credentialId.slice(0, 8)}…`, toPath: '/ayarlar/guvenlik' }), { aux: true })
    } catch (err) {
      // Alarm yazılamazsa yanıt değişmez.
      this.d.logger.error({ err }, 'clone alarm write failed')
    }
  }

  /* ---------- kayıt ---------- */

  /** `register/options`: üç yol birbirini dışlar (§20.4). Kodlar geçersizse hep aynı `401`. */
  async registerOptions(input: { enrollCode: string } | { recoveryCode: string } | { sessionReauth: true } | { assertion: AssertionInput; nonce: string }, principal: Principal | null) {
    let subjectType: 'enroll' | 'recovery' | 'credential'
    let bind: Record<string, unknown> = {}
    let sessionId: string | undefined
    if ('enrollCode' in input) {
      if ((await this.activeCredentialCount()) > 0) throw unauthenticated('Registration code is not valid.')
      const h = await this.d.codes.find(input.enrollCode, 'enroll')
      if (!h) throw unauthenticated('Registration code is not valid.')
      subjectType = 'enroll'
      bind = { codeHash: h }
    } else if ('recoveryCode' in input) {
      const h = await this.d.codes.find(input.recoveryCode, 'recovery')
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
      const proof = await this.verifyBound({
        sessionId: principal.sessionId,
        nonce: input.nonce,
        subjectType: 'credential',
        subjectId: 'add',
        recompute: (nonce) => credChallenge({ action: 'add', nonce }),
        assertion: input.assertion,
      })
      subjectType = 'credential'
      sessionId = principal.sessionId
      bind = { credentialId: proof.credentialId }
    }
    const ch = await this.d.challenges.create({ purpose: 'register', subjectType, bind, ...(sessionId ? { sessionId } : {}) })
    const options = await this.d.webauthn.registrationOptions({ challenge: Buffer.from(ch.challenge, 'base64url'), displayName: 'CEO', excludeIds: await this.activeIds() })
    return { nonce: ch.nonce, options }
  }

  /** `register/verify`: kaydı tek işlemde yazar. İlk kurulumda oturum açar; kurtarma ve ek passkey'de açmaz. */
  async registerVerify(input: { nonce: string; attestation: AttestationInput }, principal: Principal | null, ctx: RequestCtx): Promise<{ credentialId: string; session?: CreatedSession }> {
    const sessionId = principal?.kind === 'ceo' ? (principal.sessionId ?? null) : null
    const row = await this.d.challenges.consume(input.nonce, { purpose: 'register', sessionId })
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
    const provedBy = typeof row.bind?.credentialId === 'string' ? row.bind.credentialId : null
    const now = this.d.clock.nowIso()
    const actor: Principal = { kind: 'ceo', ...(sessionId ? { sessionId } : {}) }
    let created: CreatedSession | undefined

    try {
      await this.db.tx(
        async () => {
          if (mode === 'enroll') {
            if (!codeHash || (await this.activeCredentialCount()) > 0 || !(await this.d.codes.consume(codeHash, 'enroll'))) throw new AppError(409, 'enroll_used', 'Enrollment code used', 'The registration code was already used or has expired.')
          } else if (mode === 'recovery') {
            if (!codeHash || !(await this.d.codes.consume(codeHash, 'recovery'))) throw new AppError(409, 'enroll_used', 'Recovery code used', 'The recovery code was already used or has expired.')
          } else if (sessionId === null || (provedBy !== null && !(await this.isKnownCredential(provedBy)))) {
            throw assertionInvalid()
          }
          await this.db.run("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', ?) ON CONFLICT (id) DO NOTHING", [now])
          const label = `Passkey ${((await this.db.get('SELECT COUNT(*) AS c FROM webauthn_credential')) as { c: number }).c + 1}`
          await this.db.run('INSERT INTO webauthn_credential (id, public_key, sign_count, transports, aaguid, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [cred.id, cred.publicKey, cred.signCount, JSON.stringify(cred.transports), cred.aaguid, label, now])
          const audit = (action: string, summary: string, p: Principal = actor) =>
            this.d.audit.appendAsync({ principal: p, action, recordType: 'credential', recordId: cred.id, summary, requestId: ctx.requestId, payload: { mode } }, { anchor: true })
          if (mode === 'enroll') {
            await audit('credentialRegistered', 'İlk passkey kaydedildi')
            created = await this.sessions.create({ ip: ctx.ip, userAgent: ctx.userAgent })
          } else if (mode === 'recovery') {
            // Tüm oturumlar düşer; eski passkey'ler iptal edilmez ama CEO'ya gözden geçirme listesi gösterilir (§20.4).
            const dropped = await this.sessions.revokeAll()
            await this.db.run("UPDATE ceo_user SET recovery_review_at = ? WHERE id = 'ceo'", [now])
            await this.d.audit.appendAsync({ principal: actor, action: 'recoveryUsed', recordType: 'credential', recordId: cred.id, summary: 'Kurtarma kodu kullanıldı; tüm oturumlar düştü', requestId: ctx.requestId, payload: { sessionsRevoked: dropped } }, { anchor: true })
            await audit('credentialRegistered', 'Kurtarma ile yeni passkey kaydedildi')
            await this.d.notifications.notifyAsync({ event: 'recovery_used', title: 'Kurtarma kodu kullanıldı', meta: "Eski passkey'leri gözden geçirin", toPath: '/ayarlar/guvenlik' })
          } else {
            const dropped = await this.sessions.revokeAll(sessionId ?? undefined)
            await this.d.audit.appendAsync({ principal: actor, action: 'addCredential', recordType: 'credential', recordId: cred.id, summary: 'Ek passkey eklendi; diğer oturumlar düştü', requestId: ctx.requestId, payload: { sessionsRevoked: dropped } }, { anchor: true })
          }
        },
        // Nonce yandı: kullanıcı passkey'ini boşuna onaylamasın (süre sınıfı); yetki denetimi sürer.
        { critical: true, cls: 'guvenlik' },
      )
    } catch (e) {
      if (constraintError(e)?.kind === 'pk') throw assertionInvalid()
      throw e
    }
    return created ? { credentialId: cred.id, session: created } : { credentialId: cred.id }
  }

  /* ---------- giriş / çıkış ---------- */

  /** `login/options`: keşfedilebilir (resident) credential; istemci bildiği credentialId'yi verirse yalnız onu önerir. */
  async loginOptions(credentialId?: string) {
    const known = credentialId !== undefined && (await this.isKnownCredential(credentialId)) ? [credentialId] : []
    const ch = await this.d.challenges.create({ purpose: 'login' })
    const options = await this.d.webauthn.authenticationOptions({ challenge: Buffer.from(ch.challenge, 'base64url'), allowIds: known })
    return { nonce: ch.nonce, options }
  }

  /** `login/verify`: her başarısızlık aynı `401` (oracle yok); tek istisna doğrulanmış imzayla gelen geri giden sayaç (§20.11). */
  async loginVerify(input: { nonce: string; assertion: AssertionInput }, previousSession: string | null, ctx: RequestCtx): Promise<CreatedSession> {
    const row = await this.d.challenges.consume(input.nonce, { purpose: 'login', sessionId: null })
    if (!row) throw unauthenticated()
    const cred = await this.stored(input.assertion.id)
    if (!cred) throw unauthenticated()
    let newCounter: number
    try {
      ;({ newCounter } = await this.d.webauthn.verifyAssertion(input.assertion, row.challenge, cred))
    } catch (e) {
      if (e instanceof AssertionError) {
        await this.onAssertionFailure(e, cred.id)
        if (e.kind === 'sign_count') throw assertionInvalid()
        throw unauthenticated()
      }
      throw e
    }
    const session = await this.db.tx(
      async () => {
        if (!(await this.advanceCounter(cred.id, newCounter))) return null
        if (previousSession) await this.sessions.revoke(previousSession)
        const s = await this.sessions.create({ ip: ctx.ip, userAgent: ctx.userAgent })
        await this.d.audit.appendAsync({ principal: { kind: 'ceo' }, action: 'login', recordType: 'session', recordId: cred.id, summary: 'CEO girişi', requestId: ctx.requestId })
        return s
      },
      { critical: true, cls: 'guvenlik' },
    )
    if (session) return session
    if (await this.onLostCounter(cred.id)) throw assertionInvalid()
    throw unauthenticated()
  }

  /* ---------- passkey silme ---------- */

  private async credentialSubject(req: SignRequest) {
    const add = req.subjectId === 'add'
    if (!add) {
      if (!(await this.isKnownCredential(req.subjectId))) throw new AppError(404, 'not_found', 'Not found', 'The credential does not exist.')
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
    const proof = await proveStep({
      require: false,
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) => this.verifyBound({ sessionId, nonce, subjectType: 'credential', subjectId: id, recompute: (n) => credChallenge({ action: 'remove', credentialId: id, nonce: n }), assertion }),
    })
    await this.db.tx(
      async () => {
        if (!(await this.isKnownCredential(id))) throw new AppError(404, 'not_found', 'Not found', 'The credential does not exist.')
        if (proof.method === 'passkey' && !(await this.isKnownCredential(proof.credentialId))) throw assertionInvalid()
        await this.db.run('UPDATE webauthn_credential SET revoked_at = ? WHERE id = ?', [this.d.clock.nowIso(), id])
        const dropped = await this.sessions.revokeAll(sessionId)
        await this.d.audit.appendAsync({ principal, action: 'deleteCredential', recordType: 'credential', recordId: id, summary: 'Passkey silindi; diğer oturumlar düştü', requestId: ctx.requestId, payload: { sessionsRevoked: dropped } }, { anchor: true })
      },
      { critical: true, ...(proof.method === 'passkey' ? { cls: 'guvenlik' as const } : {}) },
    )
  }
}
