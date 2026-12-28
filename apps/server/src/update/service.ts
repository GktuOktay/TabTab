import type { z } from 'zod'
import type { UpdateRecordInput } from '@tabtab/api-contract'
import type { Clock as DomainClock, IdGen } from '@tabtab/domain'
import type { AuditService } from '../audit/service.js'
import type { Config } from '../config.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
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

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get rows(): Async<GitRepo> {
    return asAsync(this.repo)
  }

  async isMaintenance(): Promise<boolean> {
    return (await this.rows.flag(MAINTENANCE)) !== null
  }

  /** Yazma yolları (REST ve MCP) çağırır: bakımda 503 `maintenance`. */
  async assertWritable(): Promise<void> {
    if (await this.isMaintenance()) throw new AppError(503, 'maintenance', 'Maintenance', 'The system is being updated; writes are paused.', {}, { 'retry-after': '30' })
  }

  async setMaintenance(on: boolean): Promise<void> {
    const now = this.d.clock.nowIso()
    await this.db.tx(async () => {
      await this.rows.setFlag(MAINTENANCE, on ? now : null, now)
      await this.d.audit.appendAsync({ principal: { kind: 'system', job: 'updater' }, via: 'cli', action: 'setMaintenance', recordType: 'system', recordId: 'maintenance', summary: `Bakım kipi ${on ? 'açıldı' : 'kapandı'}`, payload: { on } })
    })
  }

  async status() {
    return this.db.readTx(async () => {
      const runs = (await this.rows.updateRuns(10)).map(mapRun)
      return {
        current: { version: this.d.config.version, commit: this.d.config.commit, migration: await this.rows.lastMigration() },
        maintenance: await this.isMaintenance(),
        policy: { issuer: COSIGN_ISSUER, workflow: WORKFLOW_PATH, tagPattern: TAG_REF_PATTERN },
        lastRun: runs[0] ?? null,
        runs,
      }
    })
  }

  /** Host güncelleyicisinin nihai kaydı (CLI). Denetim satırı + durum başarısızsa acil bildirim. */
  async record(input: z.infer<typeof UpdateRecordInput>): Promise<string> {
    const id = this.d.ids.next('ur')
    await this.db.tx(async () => {
      await this.rows.insertUpdateRun({ id, started_at: input.startedAt, finished_at: input.finishedAt, from_version: input.fromVersion, to_version: input.toVersion, image_digest: input.imageDigest, status: input.status, reason: input.reason, steps_json: JSON.stringify(input.steps), backup_file: input.backupFile })
      await this.d.audit.appendAsync({ principal: { kind: 'system', job: 'updater' }, via: 'cli', action: 'recordUpdate', recordType: 'system', recordId: id, summary: `Güncelleme ${input.status}: ${input.fromVersion} -> ${input.toVersion}`, payload: { status: input.status, imageDigest: input.imageDigest } }, { anchor: true })
      const ok = input.status === 'succeeded'
      await this.d.notifications.notifyAsync({ event: ok ? 'info' : 'audit_alarm', title: ok ? `TabTab ${input.toVersion} sürümüne güncellendi` : `Güncelleme ${input.status === 'refused' ? 'reddedildi' : input.status === 'rolled_back' ? 'geri alındı' : 'başarısız'}: ${input.toVersion}`, meta: input.reason ?? '', toPath: '/ayarlar?t=guncelleme', record: null })
    })
    await this.d.audit.flushAnchorsAsync()
    return id
  }
}
