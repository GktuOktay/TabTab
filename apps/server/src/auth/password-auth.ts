import { randomBytes } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Clock as DomainClock, Principal } from '@tabtab/domain'
import type { AuditService } from '../audit/service.js'
import type { Config } from '../config.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { AppError } from '../http/problem.js'
import { bearerSources } from '../http/sources.js'
import type { NotificationService } from '../notifications/service.js'
import { safeEqual } from './crypto.js'
import { DISABLED_HASH, dummyVerify, hashPassword, passwordIssue, verifyPassword } from './password.js'
import type { RequestCtx } from './identity.js'
import { SessionService, type CreatedSession } from './sessions.js'
import { codeHash, generateCode, normalizeCode } from './words.js'

// Parola girişi ve süper admin (ADR-0008). Tek kullanıcılı sistem: `ceo_user` (id='ceo') süper adminin kaydıdır.
// Tüm yazmalar tek işlemde ve denetimle birliktedir; parola ve kodlar denetime/log'a girmez.

/** Kilit: 5 art arda hatadan sonra 30 sn, her yeni hatada iki katı, en çok 15 dk. 1 saat sessizlik sayacı sıfırlar. */
export const LOCK_AFTER = 5
export const LOCK_BASE_MS = 30_000
export const LOCK_MAX_MS = 15 * 60_000
const RESET_AFTER_MS = 3_600_000
export const RESET_TTL_MS = 10 * 60_000

/** Veri dizinindeki kurulum kodu dosyası (süper admin oluşunca silinir). */
export const SETUP_CODE_FILE = 'setup-code.txt'

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
export const isLoopbackIp = (ip: string): boolean => LOOPBACK.has(ip) || /^::ffff:127\.\d+\.\d+\.\d+$/.test(ip) || /^127\.\d+\.\d+\.\d+$/.test(ip)

export type SetupPolicy = Pick<Config, 'localMode' | 'setupOpenSource'>

/**
 * spec-0025: kodsuz kuruluma adres izni. Yerel kipte hem `request.ip` hem soket adresi loopback ya da ayardaki tek adres olmalı
 * (yalnız `X-Forwarded-For` yetmez). Ağ kipinde ayar etkisizdir; güvenilir Caddy arkasındaki loopback bugünkü gibidir.
 */
export function setupSourceAllowed(policy: SetupPolicy, ip: string, socketIp: string): boolean {
  if (!policy.localMode) return isLoopbackIp(ip)
  const open = bearerSources(policy.setupOpenSource ? [policy.setupOpenSource] : [])
  const allowed = (a: string): boolean => isLoopbackIp(a) || open(a)
  return allowed(ip) && allowed(socketIp)
}

/** Kurtarma anahtarı: 8 kelime; DB'de yalnız özeti durur. */
const recoveryHash = (canonical: string): string => codeHash(`reckey:${canonical}`)
const newRecoveryKey = (): { key: string; hash: string } => {
  const key = generateCode()
  return { key, hash: recoveryHash(key) }
}

const unauthenticated = (): AppError => new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication failed.')
const invalid = (path: string, code: string): AppError => new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors: [{ path, message: code }] })

interface UserRow {
  username: string | null
  password_hash: string | null
  failed_logins: number
  locked_until: string | null
  last_failed_at: string | null
}

export interface PasswordAuthDeps {
  db: Db
  clock: DomainClock
  audit: AuditService
  notifications: NotificationService
  sessions: SessionService
  /** Kurulum kodunun yazılacağı veri dizini (`setup-code.txt`, mod 0600). Yoksa dosya yazılmaz. */
  dataDir?: string
}

export class PasswordAuthService {
  /** Süreç ömrü boyunca geçerli kurulum kodu (admin yokken üretilir, sunucu günlüğüne basılır; DB'ye yazılmaz). */
  private setupCodeValue: string | null = null

  constructor(private readonly d: PasswordAuthDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get sessions(): Async<SessionService> {
    return asAsync(this.d.sessions)
  }

  private async user(): Promise<UserRow | undefined> {
    return (await this.db.get("SELECT username, password_hash, failed_logins, locked_until, last_failed_at FROM ceo_user WHERE id = 'ceo'")) as UserRow | undefined
  }

  async adminExists(): Promise<boolean> {
    return (await this.user())?.password_hash != null
  }

  async username(): Promise<string | null> {
    return (await this.user())?.username ?? null
  }

  /* ---------- kurulum kodu (LAN ele geçirmeye karşı) ---------- */

  /** Admin yoksa kurulum kodunu (yoksa üretip) döner; varsa null. Sunucu açılışında günlüğe basılır. */
  async setupCode(): Promise<string | null> {
    if (await this.adminExists()) return null
    if (this.setupCodeValue === null) {
      this.setupCodeValue = randomBytes(10).toString('hex').replace(/(.{5})(?=.)/g, '$1-')
      this.writeCodeFile(this.setupCodeValue)
    }
    return this.setupCodeValue
  }

  private get codeFile(): string | undefined {
    return this.d.dataDir ? join(this.d.dataDir, SETUP_CODE_FILE) : undefined
  }

  /** Kodu veri hacmine yazar ki kullanıcı günlük aramadan `cat` ile okuyabilsin. Best-effort; hacime erişen zaten günlüğe de erişir. */
  private writeCodeFile(code: string): void {
    const f = this.codeFile
    if (!f) return
    try {
      writeFileSync(f, `${code}\n`, { mode: 0o600 })
    } catch {
      /* yazılamıyorsa günlük yolu kalır */
    }
  }

  private removeCodeFile(): void {
    const f = this.codeFile
    if (!f) return
    try {
      rmSync(f, { force: true })
    } catch {
      /* yok sayılır */
    }
  }

  /** `ceo_user`, `agent_token` ve `project` tablolarında satır yok. */
  private async databaseEmpty(): Promise<boolean> {
    return ((await this.db.get('SELECT CASE WHEN EXISTS(SELECT 1 FROM ceo_user) OR EXISTS(SELECT 1 FROM agent_token) OR EXISTS(SELECT 1 FROM project) THEN 0 ELSE 1 END AS e')) as { e: number }).e === 1
  }

  /** Tek karar (spec-0025): veritabanı boş VE adres izinli. Kurulum durumu ve `setupAccess` bunu kullanır. */
  async codelessSetup(policy: SetupPolicy, ip: string, socketIp: string): Promise<boolean> {
    return (await this.databaseEmpty()) && setupSourceAllowed(policy, ip, socketIp)
  }

  private async codeMatches(code: string | undefined): Promise<boolean> {
    const want = await this.setupCode()
    return code !== undefined && want !== null && safeEqual(code.trim().toLowerCase(), want)
  }

  /** İlk admin için erişim: admin yok VE (kodsuz kurulum ya da doğru kurulum kodu). Aksi neden kodu döner. */
  async setupAccess(policy: SetupPolicy, ip: string, socketIp: string, code: string | undefined): Promise<'ok' | 'admin_exists' | 'code_required'> {
    if (await this.adminExists()) return 'admin_exists'
    return (await this.codelessSetup(policy, ip, socketIp)) || (await this.codeMatches(code)) ? 'ok' : 'code_required'
  }

  /* ---------- ilk süper admin ---------- */

  /** Adres denetimi `setupAccess`'tedir; boşluk burada, yazma işleminin içinde yeniden denetlenir (scrypt sürerken satır eklenebilir). */
  async createAdmin(input: { username: string; password: string; setupCode?: string | undefined }, ctx: RequestCtx): Promise<CreatedSession & { recoveryKey: string }> {
    const issue = passwordIssue(input.password, input.username)
    if (issue) throw invalid('password', issue)
    const hash = await hashPassword(input.password)
    const now = this.d.clock.nowIso()
    const recovery = newRecoveryKey()
    const created = await this.db.tx(
      async () => {
        if (await this.adminExists()) throw new AppError(409, 'admin_exists', 'Admin exists', 'The super admin already exists.')
        if (!(await this.databaseEmpty()) && !(await this.codeMatches(input.setupCode))) throw new AppError(403, 'forbidden', 'Forbidden', 'Setup is only allowed from this machine or with the setup code.')
        await this.db.run("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', ?) ON CONFLICT (id) DO NOTHING", [now])
        await this.db.run("UPDATE ceo_user SET username = ?, password_hash = ?, password_changed_at = ?, failed_logins = 0, locked_until = NULL, recovery_key_hash = ?, recovery_key_created_at = ? WHERE id = 'ceo'", [input.username, hash, now, recovery.hash, now])
        const s = await this.sessions.create({ ip: ctx.ip, userAgent: ctx.userAgent })
        await this.d.audit.appendAsync({ principal: { kind: 'ceo' }, action: 'createSuperAdmin', recordType: 'ceo_user', recordId: 'ceo', summary: 'Süper admin oluşturuldu', requestId: ctx.requestId, payload: { username: input.username, recoveryKeyIssued: true } }, { anchor: true })
        return s
      },
      { critical: true, cls: 'guvenlik' },
    )
    this.setupCodeValue = null
    this.removeCodeFile()
    return { ...created, recoveryKey: recovery.key }
  }

  /* ---------- giriş ---------- */

  private lockedFor(u: UserRow | undefined): number {
    if (!u?.locked_until) return 0
    return Math.max(0, Date.parse(u.locked_until) - Date.parse(this.d.clock.nowIso()))
  }

  private assertNotLocked(u: UserRow | undefined): void {
    const ms = this.lockedFor(u)
    if (ms > 0) throw new AppError(429, 'rate_limited', 'Too many requests', 'Too many failed attempts; try again later.', {}, { 'retry-after': String(Math.ceil(ms / 1000)) })
  }

  /** Hata sayacını artırır; eşik aşıldıysa geri çekilmeli kilit koyar (başarısız deneme sızdırmaz, tek tip 401). */
  private async recordFailure(ctx: RequestCtx, via: string): Promise<void> {
    let alarmError: { error: unknown } | null = null
    await this.db.tx(
      async () => {
        alarmError = await this.countFailure(ctx, via)
      },
      { aux: true },
    )
    // Sayaç ve kilit COMMIT oldu; bildirim hatası ancak şimdi çağırana gider.
    if (alarmError) throw (alarmError as { error: unknown }).error
  }

  private async countFailure(ctx: RequestCtx, via: string): Promise<{ error: unknown } | null> {
    const u = await this.user()
    if (!u) return null
    const nowIso = this.d.clock.nowIso()
    const now = Date.parse(nowIso)
    const stale = u.last_failed_at !== null && now - Date.parse(u.last_failed_at) > RESET_AFTER_MS
    const failed = (stale ? 0 : u.failed_logins) + 1
    const lock = failed >= LOCK_AFTER ? new Date(now + Math.min(LOCK_BASE_MS * 2 ** (failed - LOCK_AFTER), LOCK_MAX_MS)).toISOString() : null
    await this.db.run("UPDATE ceo_user SET failed_logins = ?, locked_until = ?, last_failed_at = ? WHERE id = 'ceo'", [failed, lock, nowIso])
    if (failed !== LOCK_AFTER) return null
    try {
      await this.db.tx(
        async () => {
          await this.d.audit.appendAsync({ principal: { kind: 'ceo' }, action: 'loginLocked', recordType: 'session', recordId: 'ceo', summary: 'Art arda başarısız giriş: hesap geçici kilitlendi', requestId: ctx.requestId, payload: { via, failed } })
          await this.d.notifications.notifyAsync({ event: 'audit_alarm', title: 'Art arda başarısız giriş denemesi', meta: `${failed} hata; geçici kilit`, toPath: '/ayarlar/guvenlik' })
        },
        { aux: true },
      )
      return null
    } catch (error) {
      return { error }
    }
  }

  /** Kullanıcı adı + parola. Her başarısızlık aynı `401` (kullanıcı adı oracle'ı yok); kilitliyse `429`. */
  async login(input: { username: string; password: string }, previousSession: string | null, ctx: RequestCtx): Promise<CreatedSession> {
    const u = await this.user()
    this.assertNotLocked(u)
    // Kapalı parolada da sahte doğrulama koşar: yanıt süresi kullanıcı adını ya da kapalı olduğunu sızdırmaz.
    const known = u?.password_hash != null && u.password_hash !== DISABLED_HASH && u.username !== null && u.username === input.username.trim().toLowerCase()
    let ok = false
    if (known) ok = await verifyPassword(input.password, u!.password_hash!)
    else await dummyVerify(input.password)
    if (!ok) {
      // Yanlış kullanıcı adı da sayaca girer: tek hesaplı sistemde deneme sezmek parola denemesi kadar tehlikelidir.
      await this.recordFailure(ctx, 'password')
      throw unauthenticated()
    }
    return this.db.tx(
      async () => {
        await this.assertStillAllowed(u!.password_hash)
        await this.db.run("UPDATE ceo_user SET failed_logins = 0, locked_until = NULL, last_failed_at = NULL WHERE id = 'ceo'")
        if (previousSession) await this.sessions.revoke(previousSession)
        const s = await this.sessions.create({ ip: ctx.ip, userAgent: ctx.userAgent })
        await this.d.audit.appendAsync({ principal: { kind: 'ceo' }, action: 'login', recordType: 'session', recordId: 'password', summary: 'CEO girişi (parola)', requestId: ctx.requestId })
        return s
      },
      { critical: true, cls: 'guvenlik' },
    )
  }

  /** scrypt sürerken parola kapatıldıysa ya da değiştiyse (`reset-password`) ya da hesap kilitlendiyse istek düşer; yazma işleminin içinde çağrılır. */
  private async assertStillAllowed(hash: string | null | undefined): Promise<void> {
    const u = await this.user()
    if (u?.password_hash !== hash) throw unauthenticated()
    this.assertNotLocked(u)
  }

  /** Oturumlu işlemler için parola yeniden doğrulaması (passkey ekleme). Başarısızlık sayaca girer. */
  async reauth(password: string, ctx: RequestCtx): Promise<void> {
    const u = await this.user()
    this.assertNotLocked(u)
    if (u?.password_hash == null || !(await verifyPassword(password, u.password_hash))) {
      await this.recordFailure(ctx, 'reauth')
      throw unauthenticated()
    }
    // scrypt sürerken yanlış denemeler hesabı kilitlemiş olabilir: sıraya girip kilidi yeniden okur.
    await this.db.tx(async () => this.assertNotLocked(await this.user()), { aux: true })
  }

  /* ---------- parola değiştirme / sıfırlama ---------- */

  /** Ayarlar > Güvenlik: mevcut parola şart; başarıda diğer oturumlar düşer. */
  async changePassword(input: { currentPassword: string; newPassword: string }, principal: Principal & { kind: 'ceo' }, ctx: RequestCtx): Promise<void> {
    if (!principal.sessionId) throw unauthenticated()
    const verifiedHash = (await this.user())?.password_hash
    await this.reauth(input.currentPassword, ctx)
    const username = (await this.username()) ?? undefined
    const issue = passwordIssue(input.newPassword, username)
    if (issue) throw invalid('newPassword', issue)
    if (input.newPassword === input.currentPassword) throw invalid('newPassword', 'same_as_current')
    const hash = await hashPassword(input.newPassword)
    const now = this.d.clock.nowIso()
    const sessionId = principal.sessionId
    await this.db.tx(
      async () => {
        await this.assertStillAllowed(verifiedHash)
        await this.db.run("UPDATE ceo_user SET password_hash = ?, password_changed_at = ?, failed_logins = 0, locked_until = NULL WHERE id = 'ceo'", [hash, now])
        const dropped = await this.sessions.revokeAll(sessionId)
        await this.d.audit.appendAsync({ principal, action: 'changePassword', recordType: 'ceo_user', recordId: 'ceo', summary: 'Parola değiştirildi; diğer oturumlar düştü', requestId: ctx.requestId, payload: { sessionsRevoked: dropped } }, { anchor: true })
      },
      { critical: true, cls: 'guvenlik' },
    )
  }

  /* ---------- kurtarma anahtarı (spec-0025) ---------- */

  async recoveryKeyStatus(): Promise<{ exists: boolean; createdAt?: string }> {
    const r = (await this.db.get("SELECT recovery_key_created_at AS at FROM ceo_user WHERE id = 'ceo' AND recovery_key_hash IS NOT NULL")) as { at: string } | undefined
    return r ? { exists: true, createdAt: r.at } : { exists: false }
  }

  /** Ayarlar > Güvenlik: mevcut parolayla oluştur ya da yenile. scrypt sürerken parola değişir ya da oturum kapanırsa hiçbir şey yazılmaz. */
  async createRecoveryKey(password: string, principal: Principal & { kind: 'ceo' }, ctx: RequestCtx): Promise<{ recoveryKey: string; createdAt: string }> {
    const sessionId = principal.sessionId
    if (!sessionId) throw unauthenticated()
    const verifiedHash = (await this.user())?.password_hash
    await this.reauth(password, ctx)
    const createdAt = this.d.clock.nowIso()
    const recovery = newRecoveryKey()
    await this.db.tx(
      async () => {
        await this.assertStillAllowed(verifiedHash)
        if (!(await this.sessions.streamState(sessionId)).valid) throw unauthenticated()
        const renewed = (await this.recoveryKeyStatus()).exists
        await this.db.run("UPDATE ceo_user SET recovery_key_hash = ?, recovery_key_created_at = ? WHERE id = 'ceo'", [recovery.hash, createdAt])
        await this.d.audit.appendAsync({ principal, action: 'recoveryKeyCreated', recordType: 'ceo_user', recordId: 'ceo', summary: 'Kurtarma anahtarı oluşturuldu', requestId: ctx.requestId, payload: { renewed } }, { anchor: true })
        await this.d.notifications.notifyAsync({ event: 'audit_alarm', title: 'Yeni kurtarma anahtarı oluşturuldu. Siz yapmadıysanız parolanızı değiştirin ve anahtarı yenileyin.', toPath: '/ayarlar/guvenlik' })
      },
      { critical: true, cls: 'guvenlik' },
    )
    return { recoveryKey: recovery.key, createdAt }
  }

  /** Host CLI `reset-password`: tek kullanımlık kod (10 dk). Önceki kullanılmamış kodlar geçersiz olur; aynı işlemde parola kapanır, oturumlar sonlanır. */
  async issueResetCode(): Promise<{ code: string; expiresAt: string }> {
    const code = generateCode()
    const now = this.d.clock.nowIso()
    const expiresAt = new Date(Date.parse(now) + RESET_TTL_MS).toISOString()
    // CLI bunu kendi işleminin içinde çağırır: iç işlemde `critical` istenemez.
    await this.db.tx(async () => {
      if (!(await this.user())?.password_hash) throw new Error('süper admin yok')
      await this.db.run('UPDATE password_reset_code SET used_at = ? WHERE used_at IS NULL', [now])
      await this.db.run('INSERT INTO password_reset_code (code_hash, created_at, expires_at) VALUES (?, ?, ?)', [codeHash(`pwreset:${code}`), now, expiresAt])
      await this.db.run("UPDATE ceo_user SET password_hash = ?, password_changed_at = ?, recovery_key_hash = NULL, recovery_key_created_at = NULL WHERE id = 'ceo'", [DISABLED_HASH, now])
      await this.sessions.revokeAll()
    })
    return { code, expiresAt }
  }

  /** `code`: kurtarma anahtarı ya da host sıfırlama kodu. Kilitliyken de çalışır; redler tek tip 401 ve kilit sayacına girmez. */
  async resetPassword(input: { code: string; newPassword: string }, ctx: RequestCtx): Promise<{ recoveryKey: string }> {
    const canonical = normalizeCode(input.code)
    const want = canonical === null ? null : codeHash(`pwreset:${canonical}`)
    const rows = (await this.db.all('SELECT code_hash FROM password_reset_code WHERE used_at IS NULL AND expires_at > ?', [this.d.clock.nowIso()])) as Array<{ code_hash: string }>
    let found: string | null = null
    for (const r of rows) if (want !== null && safeEqual(r.code_hash, want)) found = r.code_hash
    const keyHash = canonical === null ? null : recoveryHash(canonical)
    const current = ((await this.db.get("SELECT recovery_key_hash AS h FROM ceo_user WHERE id = 'ceo'")) as { h: string | null } | undefined)?.h
    const byKey = keyHash !== null && current != null && safeEqual(current, keyHash)
    if (found === null && !byKey) throw unauthenticated()
    if (!(await this.adminExists())) throw unauthenticated()
    const issue = passwordIssue(input.newPassword, (await this.username()) ?? undefined)
    if (issue) throw invalid('newPassword', issue)
    const hash = await hashPassword(input.newPassword)
    const recovery = newRecoveryKey()
    await this.db.tx(
      async () => {
        const now = this.d.clock.nowIso()
        // Tüketim koşulludur: aynı anahtar ya da kodla yarışan ikinci istek burada düşer. Saat burada okunur: scrypt sırasında süresi dolan kod reddedilir.
        const consumed = byKey
          ? await this.db.run("UPDATE ceo_user SET recovery_key_hash = NULL WHERE id = 'ceo' AND recovery_key_hash = ?", [keyHash])
          : await this.db.run('UPDATE password_reset_code SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?', [now, found, now])
        if (consumed.changes !== 1) throw unauthenticated()
        await this.db.run('UPDATE password_reset_code SET used_at = ? WHERE used_at IS NULL', [now])
        await this.db.run("UPDATE ceo_user SET password_hash = ?, password_changed_at = ?, failed_logins = 0, locked_until = NULL, recovery_key_hash = ?, recovery_key_created_at = ? WHERE id = 'ceo'", [hash, now, recovery.hash, now])
        const dropped = await this.sessions.revokeAll()
        await this.d.audit.appendAsync({ principal: { kind: 'ceo' }, action: 'passwordReset', recordType: 'ceo_user', recordId: 'ceo', summary: `Parola sıfırlandı (${byKey ? 'kurtarma anahtarı' : 'host kodu'}); tüm oturumlar düştü`, requestId: ctx.requestId, payload: { sessionsRevoked: dropped, via: byKey ? 'key' : 'code', recoveryKeyIssued: true } }, { anchor: true })
        await this.d.notifications.notifyAsync(
          byKey
            ? { event: 'recovery_used', title: 'Parola, kurtarma anahtarıyla sıfırlandı. Siz yapmadıysanız parolanızı değiştirin ve anahtarı yenileyin.', toPath: '/ayarlar/guvenlik' }
            : { event: 'recovery_used', title: 'Parola sıfırlama kodu kullanıldı', meta: 'Tüm oturumlar düştü', toPath: '/ayarlar/guvenlik' },
        )
      },
      { critical: true, cls: 'guvenlik' },
    )
    return { recoveryKey: recovery.key }
  }
}
