import type { z } from 'zod'
import type { UpdateRecordInput } from '@tabtab/api-contract'
import type { Clock as DomainClock, IdGen } from '@tabtab/domain'
import type { AuditService } from '../audit/service.js'
import type { Config } from '../config.js'
import type { Db } from '../db/connection.js'
import { GitRepo, type UpdateRunRow } from '../git/repo.js'
import { AppError } from '../http/problem.js'
import type { NotificationService } from '../notifications/service.js'
import { COSIGN_ISSUER, TAG_REF_PATTERN, WORKFLOW_PATH } from './policy.js'

// Sunucu tarafı güncelleme durumu (spec-0004 §5.3). Sunucu kayıt defterine BAĞLANMAZ ve güncellemeyi başlatmaz; yalnız
// (a) bakım bayrağını uygular (yazma 503), (b) host güncelleyicisinin `update-record` CLI çağrısını kaydeder, (c) durumu gösterir.

const MAINTENANCE = 'maintenance'

export interface UpdateDeps {
  db: Db
  config: Config
  clock: DomainClock
  ids: IdGen
  audit: AuditService
  notifications: NotificationService
}

const mapRun = (r: UpdateRunRow) => ({
  id: r.id,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  fromVersion: r.from_version,
  toVersion: r.to_version,
  imageDigest: r.image_digest,
  status: r.status,
  reason: r.reason,
  steps: JSON.parse(r.steps_json) as Array<{ name: string; ok: boolean; detail?: string }>,
})

export class UpdateService {
  private readonly repo: GitRepo

  constructor(private readonly d: UpdateDeps) {
    this.repo = new GitRepo(d.db)
  }

  isMaintenance(): boolean {
    return this.repo.flag(MAINTENANCE) !== null
  }

  /** Yazma yolları (REST ve MCP) çağırır: bakımda 503 `maintenance`. */
  assertWritable(): void {
    if (this.isMaintenance()) throw new AppError(503, 'maintenance', 'Maintenance', 'The system is being updated; writes are paused.', {}, { 'retry-after': '30' })
  }

  setMaintenance(on: boolean): void {
    const now = this.d.clock.nowIso()
    this.d.db
      .transaction(() => {
        this.repo.setFlag(MAINTENANCE, on ? now : null, now)
        this.d.audit.append({ principal: { kind: 'system', job: 'updater' }, via: 'cli', action: 'setMaintenance', recordType: 'system', recordId: 'maintenance', summary: `Bakım kipi ${on ? 'açıldı' : 'kapandı'}`, payload: { on } })
      })
      .immediate()
  }

  status() {
    const runs = this.repo.updateRuns(10).map(mapRun)
    return {
      current: { version: this.d.config.version, commit: this.d.config.commit, migration: this.repo.lastMigration() },
      maintenance: this.isMaintenance(),
      policy: { issuer: COSIGN_ISSUER, workflow: WORKFLOW_PATH, tagPattern: TAG_REF_PATTERN },
      lastRun: runs[0] ?? null,
      runs,
    }
  }

  /** Host güncelleyicisinin nihai kaydı (CLI). Denetim satırı + durum başarısızsa acil bildirim. */
  record(input: z.infer<typeof UpdateRecordInput>): string {
    const id = this.d.ids.next('ur')
    this.d.db
      .transaction(() => {
        this.repo.insertUpdateRun({ id, started_at: input.startedAt, finished_at: input.finishedAt, from_version: input.fromVersion, to_version: input.toVersion, image_digest: input.imageDigest, status: input.status, reason: input.reason, steps_json: JSON.stringify(input.steps), backup_file: input.backupFile })
        this.d.audit.append({ principal: { kind: 'system', job: 'updater' }, via: 'cli', action: 'recordUpdate', recordType: 'system', recordId: id, summary: `Güncelleme ${input.status}: ${input.fromVersion} -> ${input.toVersion}`, payload: { status: input.status, imageDigest: input.imageDigest } }, { anchor: true })
        const ok = input.status === 'succeeded'
        this.d.notifications.notify({ event: ok ? 'info' : 'audit_alarm', title: ok ? `TabTab ${input.toVersion} sürümüne güncellendi` : `Güncelleme ${input.status === 'refused' ? 'reddedildi' : input.status === 'rolled_back' ? 'geri alındı' : 'başarısız'}: ${input.toVersion}`, meta: input.reason ?? '', toPath: '/ayarlar?t=guncelleme', record: null })
      })
      .immediate()
    this.d.audit.flushAnchors()
    return id
  }
}
