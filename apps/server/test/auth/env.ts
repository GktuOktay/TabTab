import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify'
import { domainClock } from '../../src/clock.js'
import { buildApp } from '../../src/app.js'
import { ulidIdGen } from '../../src/ids.js'
import { AuditService } from '../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { NotificationService } from '../../src/notifications/service.js'
import { createServices, type ServicesDeps } from '../../src/services.js'
import { COOKIE_NAME } from '../../src/auth/sessions.js'
import { fakeClock, memoryLogger, testConfig } from '../helpers.js'
import { tempDb } from '../db/testdb.js'
import { FakeAuthenticator } from './fake-authenticator.js'

export const ORIGIN = 'https://tabtab.home.arpa'
const P = '/api/v1'

export interface Session {
  cookie: string
  csrf: string
}

/** Fastify `inject` + gerçek SQLite + sahte saat + yazılım authenticator'ı. */
export function identityEnv(configOver: Record<string, string> = {}, extra: Pick<ServicesDeps, 'gitReader' | 'gitExecutor' | 'penpotFetch' | 'gitCiFetcher' | 'externalTransport' | 'externalReadSecret'> = {}) {
  const t = tempDb()
  const clock = fakeClock()
  const dclock = domainClock(clock)
  const ids = ulidIdGen(() => clock.now().getTime())
  const mem = memoryLogger()
  const spool = new MemoryAnchorSpool()
  const audit = new AuditService({ db: t.db, clock: dclock, ids, spool })
  const notifications = new NotificationService(t.db, dclock, ids)
  const config = testConfig(configOver)
  const services = createServices({ db: t.db, config, clock: dclock, ids, logger: mem.logger, audit, notifications, ...extra })
  const app: FastifyInstance = buildApp({ config, logger: mem.logger, clock, services })

  const req = (method: InjectOptions['method'], path: string, o: { session?: Session | undefined; origin?: string | null; body?: unknown; headers?: Record<string, string>; remoteAddress?: string; csrf?: boolean } = {}): Promise<LightMyRequestResponse> => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) }
    if (o.origin !== null && (method !== 'GET' || o.origin !== undefined)) headers.origin = o.origin ?? ORIGIN
    if (o.session) {
      headers.cookie = `${COOKIE_NAME}=${o.session.cookie}`
      if (o.csrf !== false && method !== 'GET') headers['x-csrf-token'] = o.session.csrf
    }
    return app.inject({ method, url: `${P}${path}`, headers, ...(o.body !== undefined ? { payload: o.body as object } : {}), ...(o.remoteAddress ? { remoteAddress: o.remoteAddress } : {}) })
  }

  const cookieOf = (r: LightMyRequestResponse): string => {
    const c = r.cookies.find((x) => x.name === COOKIE_NAME)
    if (!c) throw new Error(`oturum çerezi yok (durum ${r.statusCode}: ${r.body})`)
    return c.value
  }

  /** İlk kurulum: kod → seçenekler → attestation → doğrulama. */
  async function enroll(auth = new FakeAuthenticator()): Promise<{ auth: FakeAuthenticator; session: Session }> {
    const { code } = services.codes.issue('enroll')
    const o = await req('POST', '/auth/register/options', { body: { enrollCode: code } })
    if (o.statusCode !== 200) throw new Error(`register/options ${o.statusCode}: ${o.body}`)
    const { nonce, options } = o.json() as { nonce: string; options: { challenge: string } }
    const v = await req('POST', '/auth/register/verify', { body: { nonce, attestation: auth.attestation(options.challenge) } })
    if (v.statusCode !== 200) throw new Error(`register/verify ${v.statusCode}: ${v.body}`)
    return { auth, session: { cookie: cookieOf(v), csrf: (v.json() as { csrfToken: string }).csrfToken } }
  }

  async function login(auth: FakeAuthenticator, over: { previous?: Session } = {}): Promise<Session> {
    const o = await req('POST', '/auth/login/options', { body: {}, session: over.previous })
    const { nonce, options } = o.json() as { nonce: string; options: { challenge: string } }
    const v = await req('POST', '/auth/login/verify', { body: { nonce, assertion: auth.assertion(options.challenge) }, session: over.previous })
    if (v.statusCode !== 200) throw new Error(`login/verify ${v.statusCode}: ${v.body}`)
    return { cookie: cookieOf(v), csrf: (v.json() as { csrfToken: string }).csrfToken }
  }

  /** `/sign/options` + assertion: bağlı alanlarla CEO eylemi için `{nonce, assertion}`. */
  async function signed(session: Session, auth: FakeAuthenticator, subject: { subjectType: string; subjectId: string; bind?: unknown }): Promise<{ nonce: string; assertion: ReturnType<FakeAuthenticator['assertion']> }> {
    const r = await req('POST', '/sign/options', { session, body: subject })
    if (r.statusCode !== 200) throw new Error(`sign/options ${r.statusCode}: ${r.body}`)
    const { nonce, challenge } = r.json() as { nonce: string; challenge: string }
    return { nonce, assertion: auth.assertion(challenge) }
  }

  const auditRows = (where = '1=1', ...args: unknown[]) => t.db.prepare(`SELECT * FROM audit_event WHERE ${where} ORDER BY seq`).all(...args) as Array<Record<string, unknown> & { id: string; action: string; payload_json: string }>

  return { ...t, clock, services, app, req, enroll, login, signed, cookieOf, audit, notifications, spool, auditRows, logs: mem, close: async () => { await app.close(); t.cleanup() } }
}

export type Env = ReturnType<typeof identityEnv>

/** `register/options` ve `login/options` yanıt gövdesi. */
export interface OptionsBody {
  nonce: string
  options: {
    challenge: string
    rp?: { id: string }
    attestation?: string
    authenticatorSelection?: Record<string, unknown>
    excludeCredentials?: Array<{ id: string }>
    allowCredentials?: Array<{ id: string }>
  }
}
