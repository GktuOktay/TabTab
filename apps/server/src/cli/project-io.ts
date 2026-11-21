import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import type { Logger } from 'pino'
import { FileAnchorSpool } from '../audit/anchor-spool.js'
import { AuditService } from '../audit/service.js'
import { domainClock, systemClock } from '../clock.js'
import type { Config } from '../config.js'
import { openDatabase } from '../db/connection.js'
import { migrate } from '../db/migrate.js'
import { AppError } from '../http/problem.js'
import { ulidIdGen } from '../ids.js'
import { NotificationService } from '../notifications/service.js'
import { createServices } from '../services.js'

// `cli.js project export <id|kod> -o dosya.tar.gz` ve `cli.js project import dosya.tar.gz [--code KOD]` (yalnız host konsolu, HTTP yolu yok).

const USAGE = 'kullanım: cli.js project export <id|kod> -o <dosya.tar.gz> | project import <dosya.tar.gz> [--code <KOD>]\n'

export async function runProject(config: Config, logger: Logger, args: string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub !== 'export' && sub !== 'import') {
    console.error(USAGE)
    return 2
  }
  const { values, positionals } = parseArgs({ args: rest, options: { o: { type: 'string', short: 'o' }, code: { type: 'string' } }, allowPositionals: true })
  const arg = positionals[0]
  if (!arg || (sub === 'export' && !values.o)) {
    console.error(USAGE)
    return 2
  }
  const db = openDatabase(config.dbFile)
  const dclock = domainClock(systemClock)
  const ids = ulidIdGen(() => systemClock.now().getTime())
  const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
  const audit = new AuditService({ db, clock: dclock, ids, logger, ...(spool ? { spool } : {}) })
  try {
    migrate(db)
    const services = createServices({ db, config, clock: dclock, ids, logger, audit, notifications: new NotificationService(db, dclock, ids) })
    const ctx = { principal: { kind: 'system', job: 'project-io' } as const, requestId: null }
    if (sub === 'export') {
      const out = services.projectIo.export(ctx, arg).value
      writeFileSync(values.o!, out.data, { mode: 0o600 })
      const total = Object.values(out.manifest.counts).reduce((a, b) => a + b, 0)
      console.warn(`project export ok: ${values.o} (${out.data.length} bayt, ${total} satır, proje ${out.manifest.project.code})`)
      return 0
    }
    const r = (await services.projectIo.import(ctx, readFileSync(arg), { code: values.code })).value
    console.warn(`project import ok: ${r.code} (${r.projectId}), ${Object.values(r.counts).reduce((a, b) => a + b, 0)} satır`)
    for (const w of r.warnings) console.warn(`uyarı: ${w}`)
    return 0
  } catch (e) {
    if (e instanceof AppError) {
      console.error(`project ${sub} başarısız (${e.code}): ${e.detail}`)
      return 1
    }
    throw e
  } finally {
    audit.flushAnchors()
    db.close()
  }
}
