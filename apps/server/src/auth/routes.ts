import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  DeleteCredentialRequest,
  RenameCredentialRequest,
  LoginOptionsRequest,
  LoginVerifyRequest,
  CustomerViewRequest,
  RegisterOptionsRequest,
  RegisterVerifyRequest,
  SignOptionsRequest,
} from '@tabtab/api-contract'
import { authorize } from '@tabtab/domain'
import type { ApiDeps } from '../http/api.js'
import { AppError, denyToError } from '../http/problem.js'
import type { RateLimiters } from '../http/rate-limit.js'
import { ceoOf, ctxOf, parse } from '../http/route-kit.js'
import { COOKIE_NAME, ABSOLUTE_MS } from './sessions.js'

// Kimlik uçları (spec-0001 §8.2 "Sistem ve kimlik", §10, §20.4): /auth/*, /me, /credentials, /sign/options.

const cookieOpts = { path: '/', httpOnly: true, secure: true, sameSite: 'strict' as const }

function setSessionCookie(reply: FastifyReply, id: string): void {
  reply.setCookie(COOKIE_NAME, id, { ...cookieOpts, maxAge: Math.floor(ABSOLUTE_MS / 1000) })
}

export function registerAuthRoutes(app: FastifyInstance, deps: ApiDeps, limit: RateLimiters): void {
  const { identity, sign, sessions } = deps.services

  // Kimliksiz uçlar (§8.3): IP başına 10/dk; verify uçları ayrıca 50/sa. Bilinen credentialId'li istek IP kovasına değil
  // kendi kovasına düşer (agent kullanıcısının IP seli CEO'yu kilitlemez, C-11).
  const optionsLimit = limit.make({ name: 'auth-options', max: 10, windowMs: 60_000 })
  const verifyLimit = limit.make({ name: 'auth-verify-min', max: 10, windowMs: 60_000 })
  const verifyHourLimit = limit.make({ name: 'auth-verify-hour', max: 50, windowMs: 3_600_000 })
  const verifyBuckets = async (request: FastifyRequest, key: string): Promise<void> => {
    await verifyLimit(request, key)
    await verifyHourLimit(request, key)
  }

  /* ----- kayıt ----- */
  app.post('/auth/register/options', { config: { auth: 'public' } }, async (request) => {
    await optionsLimit(request, `ip:${request.ip}`)
    const body = parse(RegisterOptionsRequest, request.body)
    if ('assertion' in body) {
      // Ek passkey: oturum + mevcut passkey assertion'ı (§20.4); yetki matrisi önce.
      const p = ceoOf(request)
      const r = authorize(p, 'addCredential', { assertion: true })
      if (!r.ok) throw denyToError(r)
    }
    return identity.registerOptions(body, request.principal)
  })

  app.post('/auth/register/verify', { config: { auth: 'public' } }, async (request, reply) => {
    await verifyBuckets(request, `ip:${request.ip}`)
    const body = parse(RegisterVerifyRequest, request.body)
    const r = await identity.registerVerify(body, request.principal, ctxOf(request))
    reply.header('cache-control', 'no-store')
    if (r.session) {
      setSessionCookie(reply, r.session.id)
      return { credentialId: r.credentialId, csrfToken: r.session.csrfToken }
    }
    return { credentialId: r.credentialId }
  })

  /* ----- giriş / çıkış ----- */
  app.post('/auth/login/options', { config: { auth: 'public', csrf: false } }, async (request, reply) => {
    const body = parse(LoginOptionsRequest, request.body)
    const known = body.credentialId !== undefined && identity.isKnownCredential(body.credentialId)
    await optionsLimit(request, known ? `cred:${body.credentialId}` : `ip:${request.ip}`)
    reply.header('cache-control', 'no-store')
    return identity.loginOptions(body.credentialId)
  })

  app.post('/auth/login/verify', { config: { auth: 'public', csrf: false } }, async (request, reply) => {
    const body = parse(LoginVerifyRequest, request.body)
    const known = identity.isKnownCredential(body.assertion.id)
    await verifyBuckets(request, known ? `cred:${body.assertion.id}` : `ip:${request.ip}`)
    const previous = request.session?.idHash ?? null
    const created = await identity.loginVerify(body, previous, ctxOf(request))
    setSessionCookie(reply, created.id)
    // Spec "204 + gövdede csrfToken" çelişkisi: gövde taşındığı için 200 (sözleşme `LoginVerifyResponse`).
    return reply.header('cache-control', 'no-store').send({ csrfToken: created.csrfToken })
  })

  app.post('/auth/logout', { config: { auth: 'any' } }, async (request, reply) => {
    const p = ceoOf(request)
    if (p.sessionId) sessions.revoke(p.sessionId)
    reply.clearCookie(COOKIE_NAME, cookieOpts)
    return reply.code(204).send()
  })

  /* ----- /me ----- */
  app.get('/me', { config: { auth: 'any' } }, async (request, reply) => {
    const p = request.principal!
    reply.header('cache-control', 'no-store')
    if (p.kind === 'agent') return { kind: 'agent', agentId: p.agentId, scopes: p.scopes, projects: p.projects }
    // Sayfa yenilemede ön yüz CSRF'yi kaybetmesin: her `GET /me` oturumun CSRF belirtecini yeniler ve yenisini döner.
    const csrfToken = p.kind === 'ceo' && p.sessionId ? sessions.rotateCsrf(p.sessionId) : undefined
    return { kind: 'ceo', customerView: p.kind === 'ceo' && p.customerView === true, ...(identity.recoveryReviewPending() ? { recoveryReview: true } : {}), ...(csrfToken ? { csrfToken } : {}) }
  })

  app.put('/me/customer-view', { config: { action: 'setCustomerView' } }, async (request) => {
    const p = ceoOf(request)
    const { on } = parse(CustomerViewRequest, request.body)
    if (p.sessionId) sessions.setCustomerView(p.sessionId, on)
    return { on }
  })

  /** Kurtarma sonrası "passkey'leri gözden geçir" uyarısını kapatır (§20.4). */
  app.delete('/me/recovery-review', { config: { action: 'setCustomerView', hiddenInCustomerView: true } }, async (request, reply) => {
    ceoOf(request)
    identity.dismissRecoveryReview()
    return reply.code(204).send()
  })

  /* ----- passkey listesi / silme ----- */
  app.get('/credentials', { config: { action: 'listCredentials', hiddenInCustomerView: true, recordType: 'credential' } }, async (request, reply) => {
    ceoOf(request)
    reply.header('cache-control', 'no-store')
    return identity.list()
  })

  app.patch('/credentials/:id', { config: { action: 'renameCredential', hiddenInCustomerView: true, recordType: 'credential' } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id } = request.params as { id: string }
    const { label } = parse(RenameCredentialRequest, request.body)
    reply.header('cache-control', 'no-store')
    return identity.rename(id, label, p, ctxOf(request))
  })

  app.delete('/credentials/:id', { config: { action: 'deleteCredential', hiddenInCustomerView: true, recordType: 'credential' } }, async (request, reply) => {
    const p = ceoOf(request)
    const { id } = request.params as { id: string }
    const body = parse(DeleteCredentialRequest, request.body)
    await identity.deleteCredential(id, body, p, ctxOf(request))
    return reply.code(204).send()
  })

  /* ----- imza / onay challenge'ı ----- */
  app.post('/sign/options', { config: { action: 'signOptions', hiddenInCustomerView: false, recordType: 'sign' } }, async (request, reply) => {
    const p = ceoOf(request)
    if (!p.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
    const body = parse(SignOptionsRequest, request.body)
    const subject = sign.resolve({ subjectType: body.subjectType, subjectId: body.subjectId, versionN: body.versionN, bind: body.bind })
    const ch = deps.services.challenges.create({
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
    return { nonce: ch.nonce, challenge: ch.challenge, allowCredentials: identity.activeIds().map((id) => ({ id, type: 'public-key' as const })), timeout: 120000 }
  })
}
