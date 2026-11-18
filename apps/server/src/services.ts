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
import { IdempotencyStore } from './core/idempotency.js'
import { Uow } from './core/tx.js'
import type { CoreDeps } from './core/deps.js'
import { ApprovalService } from './approvals/service.js'
import { MiscService } from './misc/service.js'
import { DocsRepo } from './docs/repo.js'
import { DocsService } from './docs/service.js'
import { FileService } from './files/service.js'
import { ImportService } from './import/bookstack.js'
import { SearchService } from './search/service.js'
import { CommentService, DecisionService, QuestionService } from './questions/service.js'
import { QuestionRepo } from './questions/repo.js'
import { SpecRepo } from './specs/repo.js'
import { SpecService } from './specs/service.js'
import { IssueService } from './work/issues.js'
import { ProjectService } from './work/projects.js'
import { WorkRepo } from './work/repo.js'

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
  /** Genel Idempotency matrisi (T-15). */
  idem: IdempotencyStore
  uow: Uow
  projects: ProjectService
  issues: IssueService
  /** T-18..T-21 */
  questions: QuestionService
  decisions: DecisionService
  comments: CommentService
  specs: SpecService
  approvals: ApprovalService
  misc: MiscService
  /** B3 (spec-0003) */
  docs: DocsService
  files: FileService
  search: SearchService
  importer: ImportService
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
  const repo = new WorkRepo(d.db)
  const uow = new Uow(d.db, d.audit, d.logger)
  const work = { repo, uow, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit }
  const core: CoreDeps = { db: d.db, config: d.config, repo, questions: new QuestionRepo(d.db), specs: new SpecRepo(d.db), uow, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit, notifications: d.notifications, identity, sign }
  const specs = new SpecService(core)
  const projects = new ProjectService(work)
  const docs = new DocsService(core, new DocsRepo(d.db))
  return {
    audit: d.audit,
    notifications: d.notifications,
    sessions,
    challenges,
    codes,
    sign,
    identity,
    agents,
    idempotency: new SecretIdempotency(d.db, d.clock),
    idem: new IdempotencyStore(d.db, d.clock),
    uow,
    projects,
    issues: new IssueService(work),
    questions: new QuestionService(core),
    decisions: new DecisionService(core),
    comments: new CommentService(core),
    specs,
    approvals: new ApprovalService(core, specs),
    misc: new MiscService(core),
    docs,
    files: new FileService(core),
    search: new SearchService(d.db, repo),
    importer: new ImportService(core, projects, docs),
  }
}
