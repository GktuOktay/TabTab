import { buildApp } from './app.js'
import { ConfigError, loadConfig } from './config.js'
import { createLogger } from './logger.js'
import { systemClock } from './clock.js'
import { openDatabase } from './db/connection.js'
import { migrate, MigrationError } from './db/migrate.js'
import { dbReadyCheck } from './db/ready.js'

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
  const readDb = openDatabase(config.dbFile, { readonly: true, busyTimeoutMs: 200 })
  const app = buildApp({ config, logger, readyChecks: [dbReadyCheck(readDb, systemClock)] })
  app.addHook('onClose', async () => {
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
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
