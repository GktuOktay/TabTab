import type { Clock as DomainClock, IdGen } from '@tabtab/domain'
import type { Logger } from 'pino'
import { AgentService } from './agents/service.js'
import type { AuditService } from './audit/service.js'
import { ChallengeService } from './auth/challenges.js'
import { EnrollCodeService } from './auth/enroll-codes.js'
import { IdentityService } from './auth/identity.js'
import { SessionService } from './auth/sessions.js'
import { SignRegistry } from './auth/sign.js'
import { WebAuthn } from './auth/webauthn.js'
import type { Config } from './config.js'
import type { Db } from './db/connection.js'
import { SecretIdempotency } from './idempotency.js'
import type { NotificationService } from './notifications/service.js'

// Kimlik ve ajan servislerinin birleşik kurulumu (süreç girişi ve testler aynı fabrikayı kullanır).
export interface Services {
  audit: AuditService
  notifications: NotificationService
  sessions: SessionService
  challenges: ChallengeService
  codes: EnrollCodeService
  sign: SignRegistry
  identity: IdentityService
  agents: AgentService
  idempotency: SecretIdempotency
}

export interface ServicesDeps {
  db: Db
  config: Config
  clock: DomainClock
  ids: IdGen
  logger: Logger
  audit: AuditService
  notifications: NotificationService
}

export function createServices(d: ServicesDeps): Services {
  const sessions = new SessionService(d.db, d.clock)
  const challenges = new ChallengeService(d.db, d.clock)
  const codes = new EnrollCodeService(d.db, d.clock)
  const sign = new SignRegistry()
  const webauthn = new WebAuthn({ rpId: d.config.rpId, origin: d.config.origin })
  const identity = new IdentityService({ db: d.db, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit, notifications: d.notifications, webauthn, challenges, sessions, codes, sign })
  const agents = new AgentService({ db: d.db, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit, notifications: d.notifications, identity, sign })
  return { audit: d.audit, notifications: d.notifications, sessions, challenges, codes, sign, identity, agents, idempotency: new SecretIdempotency(d.db, d.clock) }
}
