import type { Clock as DomainClock, IdGen } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { QuotaService } from '../agents/quota.js'
import type { AuditService } from '../audit/service.js'
import type { IdentityService } from '../auth/identity.js'
import type { SignRegistry } from '../auth/sign.js'
import type { Config } from '../config.js'
import type { EventService } from '../events/service.js'
import type { ExternalNotifier } from '../notifications/external.js'
import type { NotificationService } from '../notifications/service.js'
import type { QuestionRepo } from '../questions/repo.js'
import type { SpecRepo } from '../specs/repo.js'
import type { WorkRepo } from '../work/repo.js'
import type { Uow } from './tx.js'
import type { AsyncDb } from '../db/async.js'

/** T-18..T-21 servislerinin ortak bağımlılıkları (çekirdek kaynak `WorkDeps` + bildirim, kimlik, imza kayıt defteri). */
export interface CoreDeps {
  db: AsyncDb
  /** Veritabanı dosyası: ayrı iş parçacığındaki doğrulama işi için. */
  dbPath: string
  config: Config
  repo: WorkRepo
  questions: QuestionRepo
  specs: SpecRepo
  uow: Uow
  clock: DomainClock
  ids: IdGen
  logger: Logger
  audit: AuditService
  notifications: NotificationService
  /** WP-13 ek: dış bildirim (e-posta/ntfy). */
  external: ExternalNotifier
  identity: IdentityService
  sign: SignRegistry
  /** B2 (spec-0002): olay dağıtıcısı. */
  events: EventService
  /** spec-0041: ajan günlük kotası. */
  quota: QuotaService
}
