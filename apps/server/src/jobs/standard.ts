import type { AuditService } from '../audit/service.js'
import { asAsync } from '../db/async.js'
import type { VerifyJobResult, CleanupResult, CheckpointResult } from './handlers.js'
import { describeIncomplete } from '../backup/archive.js'
import type { BackupService } from '../backup/service.js'
import type { Clock } from '../clock.js'
import type { GitService } from '../git/service.js'
import type { AgentWorkService } from '../agentwork/service.js'
import type { DigestService } from '../digest/service.js'
import type { JobDef } from './runner.js'
import type { JobExecutor } from './worker.js'

// Standart iş seti (spec-0001 §13): artımlı doğrulama saatlik, tam doğrulama Pazar 02:00, yedek 02:30, temizlik ve
// WAL checkpoint saatlik, çapa saatlik. Saatler UTC.

export const JOB_AUDIT_INCREMENTAL = 'audit-verify-incremental'
export const JOB_AUDIT_FULL = 'audit-verify-full'
export const JOB_WEEKLY_DIGEST = 'weekly-digest'

export interface StandardJobsDeps {
  dbPath: string
  clock: Clock
  exec: JobExecutor
  audit: AuditService
  backup: BackupService | null
  anchorsDir?: string | undefined
  /** Çapa spool'u: doğrulama işine `spoolDir` argümanı olarak geçer (toplama gecikmesi, spec 0021 CB-10). */
  spoolDir?: string | undefined
  /** B4: `poll` kipindeki git bağlantılarını yoklar (yalnız yerel klon okuma). */
  git?: GitService | undefined
  /** WP-4: süresi dolan iş kilitlerini düşürür (dakikada bir). */
  agentWork?: AgentWorkService | undefined
  /** Haftalık CEO özeti: önceki tam haftayı üretir (yerel saat dilimiyle haftalık program). */
  digest?: { service: DigestService; day: number; hour: number; minute: number; timezone: string } | undefined
}

export function standardJobs(d: StandardJobsDeps): JobDef[] {
  const verify = (mode: 'incremental' | 'full'): JobDef['run'] => async (ctx) => {
    const cp = mode === 'incremental' ? await ctx.lastOk([JOB_AUDIT_INCREMENTAL, JOB_AUDIT_FULL]) : null
    const seq = typeof cp?.detail.verifiedSeq === 'number' ? cp.detail.verifiedSeq : 0
    const hash = typeof cp?.detail.verifiedHash === 'string' ? cp.detail.verifiedHash : ''
    const r = await d.exec<VerifyJobResult>('audit-verify', d.dbPath, {
      ...(seq > 0 && hash ? { checkpoint: { seq, hash } } : {}),
      ...(d.anchorsDir ? { anchorsDir: d.anchorsDir } : {}),
      ...(d.anchorsDir && d.spoolDir ? { spoolDir: d.spoolDir } : {}),
    })
    const chainOk = r.chain.ok
    const anchorsOk = r.anchors?.ok ?? true
    const ok = chainOk && anchorsOk
    // Başarısızlıkta kontrol noktası ilerletilmez: bir sonraki çalışma aynı yerden tekrar bakar ve alarm sürer.
    const detail: Record<string, unknown> = {
      mode,
      ok,
      verifiedSeq: r.chain.verifiedSeq,
      verifiedHash: r.chain.verifiedHash,
      count: r.chain.count,
      ...(r.chain.ok ? {} : { brokenAtSeq: r.chain.brokenAtSeq, reason: r.chain.reason }),
      ...(r.anchors ? { anchors: { ok: r.anchors.ok, checked: r.anchors.checked, lastAnchorSeq: r.anchors.lastAnchorSeq, lastAnchorAt: r.anchors.lastAnchorAt, mismatches: r.anchors.mismatches.slice(0, 20) } } : {}),
    }
    return {
      ok,
      detail,
      alarm: 'audit_alarm',
      alarmTitle: !chainOk ? `Denetim zinciri bozuk (seq ${(r.chain as { brokenAtSeq: number }).brokenAtSeq})` : 'Denetim çapası DB ile uyuşmuyor',
    }
  }

  const jobs: JobDef[] = [
    { name: 'audit-anchor', schedule: { kind: 'hourly' }, run: async () => ({ ok: true, detail: { anchored: await d.audit.periodicAnchor() } }) },
    { name: JOB_AUDIT_INCREMENTAL, schedule: { kind: 'hourly' }, run: verify('incremental') },
    { name: JOB_AUDIT_FULL, schedule: { kind: 'weekly', day: 0, hour: 2, minute: 0 }, run: verify('full') },
    {
      name: 'cleanup',
      schedule: { kind: 'hourly' },
      run: async () => {
        const r = await d.exec<CleanupResult>('cleanup', d.dbPath, { nowIso: d.clock.now().toISOString() })
        return { ok: true, detail: { ...r, burstSummaries: await d.audit.flushBursts() } }
      },
    },
    {
      name: 'wal-checkpoint',
      schedule: { kind: 'hourly' },
      run: async () => {
        const r = await d.exec<CheckpointResult>('wal-checkpoint', d.dbPath)
        return { ok: r.busy === 0, detail: { ...r } }
      },
    },
  ]
  if (d.git) {
    const git = d.git
    jobs.push({
      name: 'git-sync',
      schedule: { kind: 'every', minutes: 5 },
      run: async () => {
        const r = await git.pollAll()
        // Okunamayan klon bağlantı satırında görünür; tek tek iş alarmı üretmez (gürültü), tümü başarısızsa alarm.
        return { ok: r.failed === 0 || r.ok > 0, detail: { ...r } }
      },
    })
  }
  if (d.agentWork) {
    const aw = d.agentWork
    jobs.push({ name: 'claim-expiry', schedule: { kind: 'every', minutes: 1 }, run: async () => ({ ok: true, detail: { expired: await asAsync(aw).expireDue() } }) })
  }
  if (d.digest) {
    const dg = d.digest
    jobs.push({
      name: JOB_WEEKLY_DIGEST,
      schedule: { kind: 'weekly', day: dg.day, hour: dg.hour, minute: dg.minute, tz: dg.timezone },
      run: async () => ({ ok: true, detail: { ...(await asAsync(dg.service).runScheduled()) } }),
    })
  }
  if (d.backup) {
    const backup = d.backup
    jobs.push({
      name: 'backup',
      schedule: { kind: 'daily', hour: 2, minute: 30 },
      run: async () => {
        const r = await backup.run()
        const detail: Record<string, unknown> = { file: r.file, weeklyFile: r.weeklyFile, monthlyFile: r.monthlyFile, bytes: r.bytes, pruned: r.pruned, kind: r.kind, filesBackedUp: r.filesBackedUp, filesMissing: r.missing.length }
        if (r.complete) return { ok: true, detail }
        // Eksik yedek: iş `failed` yazılır, CEO'ya bildirim gider. Ayrıntıda en çok 20 özet; ad/yol yok.
        const inc = describeIncomplete(r)
        return { ok: false, detail: { ...detail, reason: r.reason, missing: r.missing.slice(0, 20) }, alarmTitle: inc.title }
      },
    })
  }
  return jobs
}
