import { dirname } from 'node:path'
import { buildApp } from './app.js'
import { ConfigError, loadConfig } from './config.js'
import { assertProxyTrust, proxyTrustReadyCheck, ProxyTrustError } from './http/proxy-guard.js'
import { createLogger } from './logger.js'
import { domainClock, systemClock } from './clock.js'
import { ulidIdGen } from './ids.js'
import { AuditService } from './audit/service.js'
import { FileAnchorSpool } from './audit/anchor-spool.js'
import { anchorReadyCheck, auditChainReadyCheck } from './audit/ready.js'
import { AgeCli } from './backup/age.js'
import { cleanupLeftovers } from './backup/archive.js'
import { BackupService } from './backup/service.js'
import { JobRunner } from './jobs/runner.js'
import { standardJobs } from './jobs/standard.js'
import { workerExecutor } from './jobs/worker.js'
import { NotificationService } from './notifications/service.js'
import { runInContext, SqliteAsyncDb } from './db/async.js'
import { openDatabase } from './db/connection.js'
import { migrate, MigrationError } from './db/migrate.js'
import { dbReadyCheck } from './db/ready.js'
import { createServices } from './services.js'

// Süreç girişi: `node dist/main.js`. Kütüphane yüzeyi index.ts'de.
async function main(): Promise<void> {
  let config
  try {
    config = loadConfig()
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message)
      process.exit(78)
    }
    throw e
  }
  const logger = createLogger(config.logLevel)
  try {
    assertProxyTrust(config, logger)
  } catch (e) {
    if (e instanceof ProxyTrustError) {
      console.error(e.message)
      process.exit(78)
    }
    throw e
  }

  // §14.1: migration bitmeden dinlenmez; başarısızsa süreç başlamaz.
  const db = openDatabase(config.dbFile)
  try {
    const m = migrate(db)
    logger.info({ applied: m.applied, version: m.version }, 'migrations applied')
  } catch (e) {
    logger.fatal({ err: e, code: e instanceof MigrationError ? e.code : undefined }, 'migration failed')
    db.close()
    process.exit(1)
  }
  // Bağlantının tek örneği: `db` üstünde komut hazırlayan servislerden önce kurulur ki senkron yol da bekçiden geçsin.
  const readDb = openDatabase(config.dbFile, { readonly: true, busyTimeoutMs: 200 })
  const asyncDb = new SqliteAsyncDb(db, { logger, read: readDb })
  const ids = ulidIdGen(() => systemClock.now().getTime())
  const dclock = domainClock(systemClock)
  const audit = new AuditService({ db: asyncDb, clock: dclock, ids, logger, ...(config.anchorSpoolDir ? { spool: new FileAnchorSpool(config.anchorSpoolDir) } : {}) })
  const notifications = new NotificationService(asyncDb, dclock, ids)
  const readyChecks = [proxyTrustReadyCheck(config), dbReadyCheck(readDb, systemClock, undefined, logger), auditChainReadyCheck(readDb), ...(config.anchorsDir ? [anchorReadyCheck(config.anchorsDir, systemClock)] : [])]
  const services = createServices({ db, adb: asyncDb, config, clock: dclock, ids, logger, audit, notifications })
  const app = buildApp({ config, logger, readyChecks, services })

  // Ağır işler worker_threads içinde (A-10); zamanlayıcı yalnız tetikler.
  const backup = config.backupDir
    ? new BackupService({ dbPath: config.dbFile, backupDir: config.backupDir, clock: systemClock, encryptor: new AgeCli({ bin: config.ageBin, recipientsFile: config.backupRecipients }), exec: workerExecutor, logger, filesDir: config.filesDir, appVersion: config.version })
    : null
  // Açılış temizliği: 6 saatten eski `.tmp-*` kalıntısı; kesilmiş geri yüklemenin düz verisi (`.restore-*`, veri ve yedek klasöründe) yaşa bakmadan.
  backup?.cleanup()
  for (const dir of [dirname(config.dbFile), config.backupDir ?? `${config.dataDir}/backups`]) cleanupLeftovers(dir, { now: Date.now(), olderThanMs: 0, prefixes: ['.restore-'] })
  const runner = new JobRunner({
    db: asyncDb,
    clock: systemClock,
    domainClock: dclock,
    ids,
    logger,
    notifications,
    jobs: standardJobs({ dbPath: config.dbFile, clock: systemClock, exec: workerExecutor, audit, backup, anchorsDir: config.anchorsDir, spoolDir: config.anchorSpoolDir, git: services.git, agentWork: services.agentWork, ...(config.digest.enabled ? { digest: { service: services.digest, ...config.digest } } : {}) }),
  })
  if (config.jobsEnabled) runner.start()
  // Dış bildirim (e-posta özeti, ntfy): yalnız yapılandırılmışsa 30 sn'de bir dağıtılır.
  if (config.jobsEnabled) services.external.start()
  // Zamanlanmış ajan işleri (spec-0002 K-47): 30 sn'de bir; ağır iş yok (kayıt üretimi), süreç içinde çalışır.
  // Süren tur bitmeden yenisi başlamaz; kapanış onu bekler.
  let scheduling = false
  const tickSchedules = async (): Promise<void> => {
    scheduling = true
    try {
      await services.schedules.tick()
    } finally {
      scheduling = false
    }
  }
  const scheduleTimer = config.jobsEnabled
    ? setInterval(() => {
        if (scheduling) return
        runInContext({ kind: 'system', name: 'schedules' }, tickSchedules).catch((err: unknown) => logger.error({ err }, 'schedule tick failed'))
      }, 30_000)
    : null
  scheduleTimer?.unref()
  // Sıra: zamanlayıcılar durur, süren işler biter, yazma sırası kapanır, sonra bağlantılar.
  app.addHook('onClose', async () => {
    if (scheduleTimer) clearInterval(scheduleTimer)
    runner.stop()
    await Promise.all([services.external.stop(), runner.idle()])
    while (scheduling) await new Promise((r) => setTimeout(r, 25))
    await asyncDb.close()
    readDb.close()
    db.close()
  })

  let closing = false
  const shutdown = (signal: string): void => {
    if (closing) return
    closing = true
    logger.info({ signal }, 'shutting down')
    app.close().then(
      () => process.exit(0),
      (err: unknown) => {
        logger.error({ err }, 'shutdown failed')
        process.exit(1)
      },
    )
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))

  await app.listen({ host: config.host, port: config.port })
  // ADR-0008, spec-0025: süper admin yokken tek kullanımlık kurulum kodu günlüğe basılır (boş kurulumda bu bilgisayardan kod gerekmez).
  const setupCode = await runInContext({ kind: 'system', name: 'lifecycle' }, () => services.password.setupCode())
  if (setupCode) logger.warn(`İlk kurulum: boş kurulumda bu bilgisayardan kod gerekmez; diğer her durumda süper admin şu kurulum koduyla oluşturulur: ${setupCode} (süreç ömrü boyunca geçerli; ${config.origin}/baslangic). Kod ayrıca ${config.dataDir}/setup-code.txt dosyasındadır.`)
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
