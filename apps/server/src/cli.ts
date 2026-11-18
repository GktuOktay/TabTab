import { parseArgs } from 'node:util'
import { createLogger } from './logger.js'
import { ConfigError, loadConfig } from './config.js'
import { systemClock, domainClock } from './clock.js'
import { ulidIdGen } from './ids.js'
import { AgeCli } from './backup/age.js'
import { BackupService } from './backup/service.js'
import { restoreBackup, RestoreError } from './backup/restore.js'
import { FileAnchorSpool } from './audit/anchor-spool.js'
import { openDatabase } from './db/connection.js'
import { migrate } from './db/migrate.js'
import { runInline } from './jobs/worker.js'

// Yönetim komutları (spec-0001 §14): `node dist/cli.js migrate | backup | restore <dosya> [--identity <anahtar>] [--accept-loss]`.
// `./stack tabtab backup|restore` bunları `docker exec` ile çağırır. Çıktı insan okurdur; çıkış kodu 0/1/2/78.

const USAGE = 'kullanım: cli.js migrate | backup | restore <dosya.age> --identity <anahtar> [--accept-loss]\n'

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv
  let config
  try {
    config = loadConfig()
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message)
      return 78
    }
    throw e
  }
  const logger = createLogger(config.logLevel)
  const age = new AgeCli({ bin: config.ageBin, recipientsFile: config.backupRecipients })
  const backupDir = config.backupDir ?? `${config.dataDir}/backups`

  switch (cmd) {
    case 'migrate': {
      const db = openDatabase(config.dbFile)
      try {
        const r = migrate(db)
        console.warn(`migrate ok: version=${r.version} applied=${r.applied.length}`)
      } finally {
        db.close()
      }
      return 0
    }
    case 'backup': {
      const r = await new BackupService({ dbPath: config.dbFile, backupDir, clock: systemClock, encryptor: age, exec: runInline, logger }).run()
      console.warn(`backup ok: ${r.file} (${r.bytes} bayt)${r.weeklyFile ? ` + ${r.weeklyFile}` : ''}`)
      return 0
    }
    case 'restore': {
      const { values, positionals } = parseArgs({ args: rest, options: { identity: { type: 'string' }, 'accept-loss': { type: 'boolean' } }, allowPositionals: true })
      const file = positionals[0]
      if (!file) {
        console.error(USAGE)
        return 2
      }
      try {
        const r = await restoreBackup({
          file,
          dbPath: config.dbFile,
          backupDir,
          anchorsDir: config.anchorsDir,
          identityFile: values.identity,
          decryptor: age,
          encryptor: age,
          exec: runInline,
          clock: { ...domainClock(systemClock), nowDate: () => systemClock.now() },
          ids: ulidIdGen(() => systemClock.now().getTime()),
          spool: config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined,
          acceptLoss: values['accept-loss'] === true,
          logger,
        })
        if (r.status === 'needs_confirmation') {
          console.error(`UYARI: yedek sonrası ${r.lost} kayıt kayıp (yedek seq ${r.restoredSeq}, çapa seq ${r.anchorSeq}). Hiçbir şey değiştirilmedi. Bilinçli geri yükleme için --accept-loss ile tekrar çalıştırın.`)
          return 1
        }
        console.warn(`restore ok: seq=${r.restoredSeq} lost=${r.lost} preRestoreBackup=${r.preRestoreBackup ?? '-'}`)
        return 0
      } catch (e) {
        if (e instanceof RestoreError) {
          console.error(`restore başarısız (${e.code}): ${e.message}`)
          return 1
        }
        throw e
      }
    }
    default:
      console.error(USAGE)
      return 2
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  },
)
