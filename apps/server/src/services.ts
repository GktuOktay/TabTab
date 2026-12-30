import type { Clock as DomainClock, IdGen } from '@tabtab/domain'
import type { Logger } from 'pino'
import { QuotaService } from './agents/quota.js'
import { AgentService } from './agents/service.js'
import { AgentWorkService } from './agentwork/service.js'
import { WorkSummaryService } from './summaries/service.js'
import { PlansService } from './plans/service.js'
import { TransferService } from './transfer/service.js'
import { DashboardService } from './dashboard/service.js'
import { SummaryService } from './summary/service.js'
import type { AuditService } from './audit/service.js'
import { ChallengeService } from './auth/challenges.js'
import { EnrollCodeService } from './auth/enroll-codes.js'
import { IdentityService } from './auth/identity.js'
import { SessionService } from './auth/sessions.js'
import { SignRegistry } from './auth/sign.js'
import { PasswordAuthService } from './auth/password-auth.js'
import { WebAuthn } from './auth/webauthn.js'
import type { Config } from './config.js'
import type { AsyncDb } from './db/async.js'
import type { Db } from './db/connection.js'
import { SecretIdempotency } from './idempotency.js'
import { EventService } from './events/service.js'
import { ChatService } from './chat/service.js'
import { ScheduleService } from './schedules/service.js'
import type { NotificationService } from './notifications/service.js'
import { ExternalNotifier, type ExternalTransport } from './notifications/external.js'
import { IdempotencyStore } from './core/idempotency.js'
import { Uow } from './core/tx.js'
import type { CoreDeps } from './core/deps.js'
import { ApprovalService } from './approvals/service.js'
import { PolicyService } from './approvals/policy.js'
import { GitCliExecutor, GitCliReader, FakeGitExecutor, fakeLogPath } from './git/cli.js'
import type { CiFetcher, GitExecutor, GitReader } from './git/ports.js'
import { GitService } from './git/service.js'
import { GitCiService } from './git/ci.js'
import { GithubCiFetcher } from './git/ci-github.js'
import { ReleaseNotesService } from './git/release.js'
import { GitRepo } from './git/repo.js'
import { CaptureService } from './capture/service.js'
import { UpdateService } from './update/service.js'
import type { JobExecutor } from './jobs/worker.js'
import { MiscService } from './misc/service.js'
import { PlanningService } from './planning/service.js'
import { DocsRepo } from './docs/repo.js'
import { DocsService } from './docs/service.js'
import { DiagramExtraService } from './docs/diagram-extra.js'
import { FileService } from './files/service.js'
import { ImportService } from './import/bookstack.js'
import { PlaneImportService } from './import/plane.js'
import { RepairService } from './import/repair.js'
import { SearchService } from './search/service.js'
import { ClaudeConnectService } from './setup/claude-connect.js'
import { SetupService } from './setup/service.js'
import { PenpotService } from './penpot/service.js'
import { InsightService } from './insight/service.js'
import { DigestService } from './digest/service.js'
import { GlossaryService } from './glossary/service.js'
import { CommentService, DecisionService, QuestionService } from './questions/service.js'
import { QuestionRepo } from './questions/repo.js'
import { SpecRepo } from './specs/repo.js'
import { SpecService } from './specs/service.js'
import { SignatureSourceService } from './specs/source.js'
import { IssueService } from './work/issues.js'
import { ProjectService } from './work/projects.js'
import { WorkRepo } from './work/repo.js'

// Kimlik ve ajan servislerinin birleşik kurulumu (süreç girişi ve testler aynı fabrikayı kullanır).
export interface Services {
  audit: AuditService
  notifications: NotificationService
  /** WP-13 ek: dış bildirim (e-posta/ntfy) */
  external: ExternalNotifier
  sessions: SessionService
  challenges: ChallengeService
  codes: EnrollCodeService
  sign: SignRegistry
  identity: IdentityService
  /** ADR-0008: parola girişi, süper admin, kilit, parola değiştirme/sıfırlama. */
  password: PasswordAuthService
  agents: AgentService
  /** spec-0041: ajan başına günlük kota */
  quota: QuotaService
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
  /** spec-0046: projenin imza kaynağı */
  signatureSource: SignatureSourceService
  approvals: ApprovalService
  policies: PolicyService
  misc: MiscService
  /** WP-3: faz, iş paketi, amaç, ister, risk, teslim, rapor */
  planning: PlanningService
  /** B2 (spec-0002) */
  events: EventService
  chat: ChatService
  schedules: ScheduleService
  /** B4 */
  git: GitService
  updates: UpdateService
  /** B3 (spec-0003) */
  docs: DocsService
  diagramExtra: DiagramExtraService
  files: FileService
  search: SearchService
  importer: ImportService
  planeImporter: PlaneImportService
  importRepair: RepairService
  /** İlk kurulum sihirbazı */
  setup: SetupService
  claudeConnect: ClaudeConnectService
  /** WP-4: ajan iş alımı ve kilit */
  agentWork: AgentWorkService
  /** WP-9 */
  penpot: PenpotService
  /** WP-19: karar zaman çizelgesi, ajan karnesi, sözlük */
  insight: InsightService
  /** Haftalık CEO özeti (report kaydı, tür haftalik_ozet) */
  digest: DigestService
  glossary: GlossaryService
  summaries: WorkSummaryService
  /** WP-10: hızlı yakalama, proje açılışı, proje isteği */
  capture: CaptureService
  /** WP-11: CI sonucu ve sürüm notu */
  gitCi: GitCiService
  releaseNotes: ReleaseNotesService
  /** WP-8: müşteri planı / teknik plan, müşteri özeti, dışa aktarma */
  plans: PlansService
  /** Pano özeti (tek istek) */
  dashboard: DashboardService
  /** spec-0008: taşıma paketi (dışa/içe aktarma) */
  transfer: TransferService
  /** WP-18: özet sayfaları, komşular, bağ çözümü */
  summary: SummaryService
}

export interface ServicesDeps {
  /** Ham bağlantı; yalnız senkron kalan sınıflara gider. */
  db: Db
  /** O bağlantının tek async örneği. */
  adb: AsyncDb
  config: Config
  clock: DomainClock
  ids: IdGen
  logger: Logger
  audit: AuditService
  notifications: NotificationService
  /** Test/geliştirme: git okuyucu ve yürütücü (varsayılan: gerçek `git` CLI; `TABTAB_GIT_EXECUTOR=fake` ile sahte). */
  gitReader?: GitReader
  gitExecutor?: GitExecutor
  /** Test: Penpot API çağrıları için sahte fetch (gerçek Penpot'a asla gidilmez). */
  penpotFetch?: (input: string, init?: RequestInit) => Promise<Response>
  /** Test: uzak CI okuyucu (varsayılan: GitHub REST + belirteç dosyası). */
  gitCiFetcher?: CiFetcher
  /** Test: dış bildirim aktarımı (e-posta/ntfy); varsayılan gerçek aktarım. Testler gerçek servise asla gitmez. */
  externalTransport?: ExternalTransport
  externalReadSecret?: (path: string) => string
  /** Test: ağır işler (denetim doğrulama) için yürütücü; varsayılan `worker_threads` işçisi. */
  exec?: JobExecutor
}

export function createServices(d: ServicesDeps): Services {
  const db = d.adb
  const sessions = new SessionService(db, d.clock, d.config.sessionIdleMs, d.logger)
  const challenges = new ChallengeService(db, d.clock)
  const codes = new EnrollCodeService(db, d.clock)
  const sign = new SignRegistry()
  const webauthn = new WebAuthn({ rpId: d.config.rpId, origin: d.config.origin })
  const identity = new IdentityService({ db: db, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit, notifications: d.notifications, webauthn, challenges, sessions, codes, sign })
  const password = new PasswordAuthService({ db: db, clock: d.clock, audit: d.audit, notifications: d.notifications, sessions, dataDir: d.config.dataDir })
  const quota = new QuotaService({ db, clock: d.clock, logger: d.logger, audit: d.audit, notifications: d.notifications, timezone: d.config.digest.timezone })
  const agents = new AgentService({ quota, db: db, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit, notifications: d.notifications, identity, sign })
  const repo = new WorkRepo(db)
  const events = new EventService(db, d.clock, d.ids)
  d.notifications.setEvents(events)
  const external = new ExternalNotifier({ db, clock: d.clock, ids: d.ids, logger: d.logger, config: d.config, ...(d.externalTransport ? { transport: d.externalTransport } : {}), ...(d.externalReadSecret ? { readSecret: d.externalReadSecret } : {}) })
  d.notifications.setExternal(external)
  const uow = new Uow(db, d.audit, d.logger, events)
  const work = { db: db, repo, uow, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit }
  const core: CoreDeps = { db, dbPath: d.db.name, config: d.config, repo, questions: new QuestionRepo(db), specs: new SpecRepo(db), uow, clock: d.clock, ids: d.ids, logger: d.logger, audit: d.audit, notifications: d.notifications, external, identity, sign, events, quota }
  const specs = new SpecService(core)
  const policies = new PolicyService(core)
  const approvals = new ApprovalService(core, specs, policies)
  const executor = d.gitExecutor ?? (d.config.gitExecutor === 'fake' ? new FakeGitExecutor(fakeLogPath(d.config.dataDir)) : new GitCliExecutor())
  const misc = new MiscService(core, d.exec ? { exec: d.exec } : {})
  const planning = new PlanningService(core)
  const issues = new IssueService(work)
  const projects = new ProjectService(work)
  const docsRepo = new DocsRepo(db)
  const docs = new DocsService(core, docsRepo)
  const files = new FileService(core)
  const questions = new QuestionService(core)
  const gitReader = d.gitReader ?? new GitCliReader()
  const gitCi = new GitCiService(core, new GitRepo(db), d.gitCiFetcher ?? new GithubCiFetcher(d.config.githubApi, d.config.githubTokenFile))
  const git = new GitService(core, approvals, { reader: gitReader, executor, ci: gitCi })
  return {
    audit: d.audit,
    notifications: d.notifications,
    external,
    sessions,
    challenges,
    codes,
    sign,
    identity,
    password,
    agents,
    quota,
    idempotency: new SecretIdempotency(db, d.clock),
    idem: new IdempotencyStore(db, d.clock),
    uow,
    projects,
    issues,
    questions,
    decisions: new DecisionService(core),
    comments: new CommentService(core),
    specs,
    signatureSource: new SignatureSourceService(core, specs),
    approvals,
    policies,
    misc,
    planning,
    dashboard: new DashboardService(core, { questions, approvals, misc, planning }),
    summary: new SummaryService(core),
    git,
    updates: new UpdateService({ db: db, config: d.config, clock: d.clock, ids: d.ids, audit: d.audit, notifications: d.notifications }),
    events,
    chat: new ChatService(core, { questions, misc, approvals, issues, docs }),
    schedules: new ScheduleService(core, { misc, issues }),
    docs,
    diagramExtra: new DiagramExtraService(core, docsRepo, issues),
    files,
    search: new SearchService(db, repo),
    importer: new ImportService(core, projects, docs, files),
    planeImporter: new PlaneImportService(core, projects),
    importRepair: new RepairService(core),
    setup: new SetupService({ db: db, config: d.config, clock: d.clock, audit: d.audit }),
    claudeConnect: new ClaudeConnectService({ agents, clock: d.clock, origin: d.config.origin }),
    agentWork: new AgentWorkService(core),
    penpot: new PenpotService(core, d.penpotFetch ?? ((i, init) => fetch(i, init))),
    insight: new InsightService(core),
    digest: new DigestService(core, planning, d.config.digest.timezone),
    glossary: new GlossaryService(core),
    summaries: new WorkSummaryService(core),
    capture: new CaptureService(core, { projects, issues, misc, docs, approvals, git }),
    gitCi,
    releaseNotes: new ReleaseNotesService(core, new GitRepo(db), gitReader, docs),
    plans: new PlansService(core, docs),
    transfer: new TransferService({ db: db, config: d.config, clock: d.clock, ids: d.ids, audit: d.audit, store: files.store, logger: d.logger }),
  }
}
