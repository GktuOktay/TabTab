import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify'
import { domainClock } from '../../src/clock.js'
import { buildApp } from '../../src/app.js'
import { ulidIdGen } from '../../src/ids.js'
import { AuditService } from '../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { NotificationService } from '../../src/notifications/service.js'
import { createServices, type ServicesDeps } from '../../src/services.js'
import { asSystem, fakeClock, memoryLogger, testConfig } from '../helpers.js'
import { tempDb } from '../db/testdb.js'
import { hashPassword } from '../../src/auth/password.js'
import { FakeAuthenticator } from './fake-authenticator.js'

export const ORIGIN = 'https://tabtab.home.arpa'
/** Test süper adminin kimlik bilgileri (parola girişi testleri). */
export const ADMIN = { username: 'ceo', password: 'kirmizi-armut-12-gece' } as const
// scrypt (N=2^15) pahalıdır: özet işçi başına bir kez üretilir, `seedAdmin` doğrudan DB'ye yazar.
let adminHash: Promise<string> | undefined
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
  const audit = new AuditService({ db: t.adb, clock: dclock, ids, spool })
  const notifications = new NotificationService(t.adb, dclock, ids)
  const config = testConfig(configOver)
  const services = createServices({ db: t.db, adb: t.adb, config, clock: dclock, ids, logger: mem.logger, audit, notifications, ...extra })
  const app: FastifyInstance = buildApp({ config, logger: mem.logger, clock, services })

  const req = (method: InjectOptions['method'], path: string, o: { session?: Session | undefined; origin?: string | null; body?: unknown; headers?: Record<string, string>; remoteAddress?: string; csrf?: boolean } = {}): Promise<LightMyRequestResponse> => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) }
    if (o.origin !== null && (method !== 'GET' || o.origin !== undefined)) headers.origin = o.origin ?? config.origin
    if (o.session) {
      headers.cookie = `${config.sessionCookie.name}=${o.session.cookie}`
      if (o.csrf !== false && method !== 'GET') headers['x-csrf-token'] = o.session.csrf
    }
    return app.inject({ method, url: `${P}${path}`, headers, ...(o.body !== undefined ? { payload: o.body as object } : {}), ...(o.remoteAddress ? { remoteAddress: o.remoteAddress } : {}) })
  }

  const cookieOf = (r: LightMyRequestResponse): string => {
    const c = r.cookies.find((x) => x.name === config.sessionCookie.name)
    if (!c) throw new Error(`oturum çerezi yok (durum ${r.statusCode}: ${r.body})`)
    return c.value
  }

  /** Süper admini (parola) doğrudan DB'ye yazar (hızlı; HTTP akışı `setupAdmin` ile sınanır). Oturum açmaz. */
  async function seedAdmin(): Promise<void> {
    const now = clock.now().toISOString()
    t.db.prepare("INSERT OR IGNORE INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', ?)").run(now)
    t.db.prepare("UPDATE ceo_user SET username = ?, password_hash = ?, password_changed_at = ? WHERE id = 'ceo'").run(ADMIN.username, await (adminHash ??= hashPassword(ADMIN.password)), now)
  }

  /** `POST /auth/setup-admin` (HTTP yolu); oturum döner. */
  async function setupAdmin(o: { username?: string; password?: string; setupCode?: string; remoteAddress?: string } = {}): Promise<{ res: LightMyRequestResponse; session?: Session }> {
    const res = await req('POST', '/auth/setup-admin', { origin: config.origin, ...(o.remoteAddress ? { remoteAddress: o.remoteAddress } : {}), body: { username: o.username ?? ADMIN.username, password: o.password ?? ADMIN.password, ...(o.setupCode ? { setupCode: o.setupCode } : {}) } })
    return res.statusCode === 200 ? { res, session: { cookie: cookieOf(res), csrf: (res.json() as { csrfToken: string }).csrfToken } } : { res }
  }

  /** `POST /auth/login` (parola). */
  async function passwordLogin(o: { username?: string; password?: string; previous?: Session; remoteAddress?: string } = {}): Promise<{ res: LightMyRequestResponse; session?: Session }> {
    const res = await req('POST', '/auth/login', { session: o.previous, ...(o.remoteAddress ? { remoteAddress: o.remoteAddress } : {}), body: { username: o.username ?? ADMIN.username, password: o.password ?? ADMIN.password } })
    return res.statusCode === 200 ? { res, session: { cookie: cookieOf(res), csrf: (res.json() as { csrfToken: string }).csrfToken } } : { res }
  }

  /** İlk kurulum: kod → seçenekler → attestation → doğrulama. */
  async function enroll(auth = new FakeAuthenticator({ origin: config.origin, rpId: config.rpId })): Promise<{ auth: FakeAuthenticator; session: Session }> {
    const { code } = await asSystem(() => services.codes.issue('enroll'))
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

  return { ...t, clock, config, services, app, req, enroll, seedAdmin, setupAdmin, passwordLogin, login, signed, cookieOf, audit, notifications, spool, auditRows, logs: mem, close: async () => { await app.close(); t.cleanup() } }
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
