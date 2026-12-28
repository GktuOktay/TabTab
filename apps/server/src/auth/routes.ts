import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  AuthStatus,
  ChangePasswordRequest,
  DeleteCredentialRequest,
  PasswordLoginRequest,
  RenameCredentialRequest,
  ResetPasswordRequest,
  SetupAdminRequest,
  LoginOptionsRequest,
  LoginVerifyRequest,
  RecoveryKeyRequest,
  CustomerViewRequest,
  RegisterOptionsRequest,
  RegisterVerifyRequest,
  SignOptionsRequest,
} from '@tabtab/api-contract'
import { authorize } from '@tabtab/domain'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { AppError, denyToError } from '../http/problem.js'
import type { RateLimiters } from '../http/rate-limit.js'
import { ceoOf, ctxOf, parse } from '../http/route-kit.js'
import { clear as clearSessionCookie, issue as issueSessionCookie } from './session-cookie.js'

// Kimlik uçları (spec-0001 §8.2 "Sistem ve kimlik", §10, §20.4; ADR-0008 parola girişi): /auth/*, /me, /credentials, /sign/options.

export function registerAuthRoutes(app: FastifyInstance, deps: ApiDeps, limit: RateLimiters): void {
  const identity = asAsync(deps.services.identity)
  const sign = asAsync(deps.services.sign)
  const sessions = asAsync(deps.services.sessions)
  const password = asAsync(deps.services.password)
  const setup = asAsync(deps.services.setup)

  // Kimliksiz uçlar (§8.3): IP başına 10/dk; verify uçları ayrıca 50/sa. Bilinen credentialId'li istek IP kovasına değil
  // kendi kovasına düşer (agent kullanıcısının IP seli CEO'yu kilitlemez, C-11).
  const optionsLimit = limit.make({ name: 'auth-options', max: 10, windowMs: 60_000 })
  const verifyLimit = limit.make({ name: 'auth-verify-min', max: 10, windowMs: 60_000 })
  const verifyHourLimit = limit.make({ name: 'auth-verify-hour', max: 50, windowMs: 3_600_000 })
  const verifyBuckets = async (request: FastifyRequest, key: string): Promise<void> => {
    await verifyLimit(request, key)
    await verifyHourLimit(request, key)
  }

  const socketIp = (request: FastifyRequest): string => request.raw.socket.remoteAddress ?? ''

  /* ----- parola girişi ve süper admin (ADR-0008) ----- */
  app.get('/auth/status', { config: { auth: 'public' } }, async (request, reply) => {
    await optionsLimit(request, `ip:${request.ip}`)
    const adminExists = await password.adminExists()
    reply.header('cache-control', 'no-store')
    // canonicalOrigin yalnız yerel kipte (REQ-7); sabit yapılandırma değeri, istemci girdisi yansıtılmaz (REQ-11).
    return AuthStatus.parse({
      adminExists,
      setupCodeRequired: !adminExists && !await password.codelessSetup(deps.config, request.ip, socketIp(request)),
      passkeyLogin: await identity.activeCredentialCount() > 0,
      ...(deps.config.localMode ? { canonicalOrigin: deps.config.origin } : {}),
    })
  })

  app.post('/auth/setup-admin', { config: { auth: 'public', csrf: false } }, async (request, reply) => {
    await verifyBuckets(request, `ip:${request.ip}`)
    const body = parse(SetupAdminRequest, request.body)
    // LAN ele geçirmeye karşı: boş kurulumda izinli adres ya da sunucu günlüğündeki kurulum kodu. Hata gövdesi neden söylemez (kod oracle'ı yok).
    const access = await password.setupAccess(deps.config, request.ip, socketIp(request), body.setupCode)
    if (access === 'admin_exists') throw new AppError(409, 'admin_exists', 'Admin exists', 'The super admin already exists.')
    if (access !== 'ok') throw new AppError(403, 'forbidden', 'Forbidden', 'Setup is only allowed from this machine or with the setup code.')
    const created = await password.createAdmin(body, ctxOf(request))
    await setup.markAdminDone()
    issueSessionCookie(reply, deps.config, created.id)
    return reply.header('cache-control', 'no-store').send({ csrfToken: created.csrfToken, recoveryKey: created.recoveryKey })
  })

  app.post('/auth/login', { config: { auth: 'public', csrf: false } }, async (request, reply) => {
    await verifyBuckets(request, `ip:${request.ip}`)
    const body = parse(PasswordLoginRequest, request.body)
    const created = await password.login(body, request.session?.idHash ?? null, ctxOf(request))
    issueSessionCookie(reply, deps.config, created.id)
    return reply.header('cache-control', 'no-store').send({ csrfToken: created.csrfToken })
  })

  /** Ayarlar > Güvenlik: mevcut parola şart (yeniden doğrulama); diğer oturumlar düşer. */
  app.post('/auth/password', { config: { auth: 'any' } }, async (request, reply) => {
    const p = ceoOf(request)
    await verifyBuckets(request, `ip:${request.ip}`)
    const body = parse(ChangePasswordRequest, request.body)
    await password.changePassword(body, p, ctxOf(request))
    return reply.code(204).send()
  })

  /** Kurtarma anahtarı ya da host CLI `reset-password` kodu ile (oturum gerekmez): yeni parola, tüm oturumlar düşer, yeni anahtar. */
  app.post('/auth/password/reset', { config: { auth: 'public', csrf: false } }, async (request, reply) => {
    await verifyBuckets(request, `ip:${request.ip}`)
    const body = parse(ResetPasswordRequest, request.body)
    const issued = await password.resetPassword(body, ctxOf(request))
    return reply.header('cache-control', 'no-store').send(issued)
  })

  /* ----- kurtarma anahtarı (spec-0025) ----- */
  app.get('/auth/recovery-key', { config: { auth: 'any', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    reply.header('cache-control', 'no-store')
    return await password.recoveryKeyStatus()
  })

  app.post('/auth/recovery-key', { config: { auth: 'any', hiddenInCustomerView: true } }, async (request, reply) => {
    const p = ceoOf(request)
    await verifyBuckets(request, `ip:${request.ip}`)
    const body = parse(RecoveryKeyRequest, request.body)
    const issued = await password.createRecoveryKey(body.password, p, ctxOf(request))
    return reply.header('cache-control', 'no-store').send(issued)
  })

  /* ----- passkey kaydı (isteğe bağlı) ----- */
  app.post('/auth/register/options', { config: { auth: 'public' } }, async (request) => {
    await optionsLimit(request, `ip:${request.ip}`)
    const body = parse(RegisterOptionsRequest, request.body)
    if ('password' in body) {
      // Ek passkey: oturumlu süper admin + parola yeniden doğrulaması (ADR-0008).
      ceoOf(request)
      await password.reauth(body.password, ctxOf(request))
      return await identity.registerOptions({ sessionReauth: true }, request.principal)
    }
    if ('assertion' in body) {
      // Ek passkey: oturum + mevcut passkey assertion'ı (§20.4); yetki matrisi önce.
      const p = ceoOf(request)
      const r = authorize(p, 'addCredential', { assertion: true })
      if (!r.ok) throw denyToError(r)
    }
    return await identity.registerOptions(body, request.principal)
  })

  app.post('/auth/register/verify', { config: { auth: 'public' } }, async (request, reply) => {
    await verifyBuckets(request, `ip:${request.ip}`)
    const body = parse(RegisterVerifyRequest, request.body)
    const r = await identity.registerVerify(body, request.principal, ctxOf(request))
    reply.header('cache-control', 'no-store')
    if (r.session) {
      issueSessionCookie(reply, deps.config, r.session.id)
      return { credentialId: r.credentialId, csrfToken: r.session.csrfToken }
    }
    return { credentialId: r.credentialId }
  })

  /* ----- giriş / çıkış ----- */
  app.post('/auth/login/options', { config: { auth: 'public', csrf: false } }, async (request, reply) => {
    const body = parse(LoginOptionsRequest, request.body)
    const known = body.credentialId !== undefined && await identity.isKnownCredential(body.credentialId)
    await optionsLimit(request, known ? `cred:${body.credentialId}` : `ip:${request.ip}`)
    reply.header('cache-control', 'no-store')
    return await identity.loginOptions(body.credentialId)
  })

  app.post('/auth/login/verify', { config: { auth: 'public', csrf: false } }, async (request, reply) => {
    const body = parse(LoginVerifyRequest, request.body)
    const known = await identity.isKnownCredential(body.assertion.id)
    await verifyBuckets(request, known ? `cred:${body.assertion.id}` : `ip:${request.ip}`)
    const previous = request.session?.idHash ?? null
    const created = await identity.loginVerify(body, previous, ctxOf(request))
    issueSessionCookie(reply, deps.config, created.id)
    // Spec "204 + gövdede csrfToken" çelişkisi: gövde taşındığı için 200 (sözleşme `LoginVerifyResponse`).
    return reply.header('cache-control', 'no-store').send({ csrfToken: created.csrfToken })
  })

  app.post('/auth/logout', { config: { auth: 'any' } }, async (request, reply) => {
    const p = ceoOf(request)
    if (p.sessionId) await sessions.revoke(p.sessionId)
    clearSessionCookie(reply, deps.config)
    return reply.code(204).send()
  })

  /* ----- /me ----- */
  app.get('/me', { config: { auth: 'any' } }, async (request, reply) => {
    const p = request.principal!
    reply.header('cache-control', 'no-store')
    if (p.kind === 'agent') return { kind: 'agent', agentId: p.agentId, scopes: p.scopes, projects: p.projects }
    // Sayfa yenilemede ön yüz CSRF'yi kaybetmesin: her `GET /me` oturumun CSRF belirtecini yeniler ve yenisini döner.
    const csrfToken = p.kind === 'ceo' && p.sessionId ? await sessions.rotateCsrf(p.sessionId) : undefined
    const username = await password.username()
    return { kind: 'ceo', customerView: p.kind === 'ceo' && p.customerView === true, ...(username ? { username } : {}), ...(await identity.recoveryReviewPending() ? { recoveryReview: true } : {}), ...(csrfToken ? { csrfToken } : {}) }
  })

  app.put('/me/customer-view', { config: { action: 'setCustomerView' } }, async (request) => {
    const p = ceoOf(request)
    const { on } = parse(CustomerViewRequest, request.body)
    if (p.sessionId) await sessions.setCustomerView(p.sessionId, on)
    return { on }
  })

  /** Kurtarma sonrası "passkey'leri gözden geçir" uyarısını kapatır (§20.4). */
  app.delete('/me/recovery-review', { config: { action: 'setCustomerView', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    await identity.dismissRecoveryReview()
    return reply.code(204).send()
  })

  /* ----- passkey listesi / silme ----- */
  app.get('/credentials', { config: { action: 'listCredentials', hiddenInCustomerView: true, recordType: 'credential' } }, async (request, reply) => {
    ceoOf(request)
    reply.header('cache-control', 'no-store')
    return await identity.list()
  })

  app.patch('/credentials/:id', { config: { action: 'renameCredential', hiddenInCustomerView: true, recordType: 'credential' } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id } = request.params as { id: string }
    const { label } = parse(RenameCredentialRequest, request.body)
    reply.header('cache-control', 'no-store')
    return await identity.rename(id, label, p, ctxOf(request))
  })

  app.delete('/credentials/:id', { config: { action: 'deleteCredential', hiddenInCustomerView: true, recordType: 'credential' } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id } = request.params as { id: string }
    const body = parse(DeleteCredentialRequest, request.body ?? {})
    await identity.deleteCredential(id, body, p, ctxOf(request))
    return reply.code(204).send()
  })

  /* ----- imza / onay challenge'ı ----- */
  app.post('/sign/options', { config: { action: 'signOptions', hiddenInCustomerView: false, recordType: 'sign' } }, async (request, reply) => {
    const p = ceoOf(request)
    if (!p.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
    const body = parse(SignOptionsRequest, request.body)
    const subject = await sign.resolve({ subjectType: body.subjectType, subjectId: body.subjectId, versionN: body.versionN, bind: body.bind })
    const ch = await asAsync(deps.services.challenges).create({
      purpose: subject.purpose ?? 'sign',
      subjectType: subject.subjectType ?? body.subjectType,
      subjectId: subject.subjectId,
      sessionId: p.sessionId,
      ...(subject.versionN !== undefined ? { versionN: subject.versionN } : {}),
      ...(subject.bodyHash !== undefined ? { bodyHash: subject.bodyHash } : {}),
      ...(subject.bind ? { bind: subject.bind } : {}),
      challenge: (nonce) => subject.challenge(nonce, subject.bind ?? null),
    })
    reply.header('cache-control', 'no-store')
    return { nonce: ch.nonce, challenge: ch.challenge, allowCredentials: (await identity.activeIds()).map((id) => ({ id, type: 'public-key' as const })), timeout: 120000 }
  })
}
