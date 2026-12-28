import { readFileSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import type { Logger } from 'pino'
import { FileAnchorSpool } from '../audit/anchor-spool.js'
import { AuditService } from '../audit/service.js'
import { domainClock, systemClock } from '../clock.js'
import type { Config } from '../config.js'
import { SqliteAsyncDb } from '../db/async.js'
import { openDatabase } from '../db/connection.js'
import { migrate } from '../db/migrate.js'
import { ulidIdGen } from '../ids.js'
import { NotificationService } from '../notifications/service.js'
import { createServices, type Services } from '../services.js'
import { TransferError } from '../transfer/bundle.js'
import type { Action, Mapping } from '../transfer/importer.js'

// Taşıma komutları (spec-0008): `export` ve `import`. Yalnız host konsolundan; principal CEO, denetim `via=cli`.

function open(config: Config, logger: Logger): { services: Services; close: () => Promise<void> } {
  const db = openDatabase(config.dbFile)
  migrate(db)
  const asyncDb = new SqliteAsyncDb(db, { logger })
  const dclock = domainClock(systemClock)
  const ids = ulidIdGen(() => systemClock.now().getTime())
  const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
  const audit = new AuditService({ db: asyncDb, clock: dclock, ids, logger, ...(spool ? { spool } : {}) })
  const services = createServices({ db, adb: asyncDb, config, clock: dclock, ids, logger, audit, notifications: new NotificationService(asyncDb, dclock, ids) })
  return {
    services,
    close: async () => {
      await audit.flushAnchorsAsync()
      await asyncDb.close()
      db.close()
    },
  }
}

const readPass = (file: string): string => readFileSync(file, 'utf8').replace(/[\r\n]+$/, '')
const actor = { principal: { kind: 'ceo' } as const, via: 'cli' as const, requestId: null }

/** `./cli export --project KOD [--project KOD2 …] | --all  --out dosya.tabtab  (--passphrase-file dosya | --no-encrypt)` */
export async function runExport(config: Config, logger: Logger, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { project: { type: 'string', multiple: true }, all: { type: 'boolean' }, out: { type: 'string' }, 'passphrase-file': { type: 'string' }, 'no-encrypt': { type: 'boolean' } } })
  if (!values.out || (!values.all && !(values.project ?? []).length)) {
    console.error('kullanım: cli.js export (--project KOD… | --all) --out dosya.tabtab (--passphrase-file dosya | --no-encrypt)')
    return 2
  }
  if (!values['passphrase-file'] && !values['no-encrypt']) {
    console.error('Paket varsayılan olarak şifrelenir: --passphrase-file verin ya da bilerek --no-encrypt kullanın.')
    return 2
  }
  const pass = values['passphrase-file'] ? readPass(values['passphrase-file']) : undefined
  if (pass !== undefined && pass.length < 8) {
    console.error('Parola en az 8 karakter olmalı.')
    return 2
  }
  const { services, close } = open(config, logger)
  try {
    const ids = await services.transfer.resolveProjects(values.all ? 'all' : (values.project ?? []))
    const r = await services.transfer.exportToFile(ids, values.out, pass, actor, (p) => {
      if (p.phase === 'collect' && p.done === 0) console.error('Kayıtlar okunuyor…')
    })
    const m = r.manifest
    console.warn(`export ok: ${values.out} (${r.bytes} bayt, ${r.encrypted ? 'şifreli' : 'ŞİFRESİZ'}); ${m.projects.map((p) => p.code).join(', ')}; ${Object.values(m.counts).reduce((a, b) => a + b, 0)} kayıt, ${m.files.count} dosya${m.files.missing.length ? `, ${m.files.missing.length} dosya baytı yoktu` : ''}`)
    return 0
  } catch (e) {
    if (e instanceof TransferError) {
      console.error(e.message)
      return 1
    }
    throw e
  } finally {
    await close()
  }
}

/**
 * `./cli import <dosya.tabtab> [--passphrase-file dosya] [--dry-run] [--map "KOD=merge|new:YENİKOD|skip"]… [--confirm-merge]`
 * Eşleme verilmeyen projeler çözümlemenin önerdiği eylemi alır (çakışma yoksa kimlikler korunarak eklenir).
 */
export async function runImport(config: Config, logger: Logger, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: { 'passphrase-file': { type: 'string' }, 'dry-run': { type: 'boolean' }, map: { type: 'string', multiple: true }, 'confirm-merge': { type: 'boolean' } }, allowPositionals: true })
  const file = positionals[0]
  if (!file) {
    console.error('kullanım: cli.js import <dosya.tabtab> [--passphrase-file dosya] [--dry-run] [--map "KOD=merge|new:YENİKOD|skip"] [--confirm-merge]')
    return 2
  }
  const pass = values['passphrase-file'] ? readPass(values['passphrase-file']) : undefined
  const { services, close } = open(config, logger)
  try {
    // Yüklenen dosya gibi davranmak için geçici dizine kopyalanır (analiz oturumu temizliği orada yapar).
    await mkdir(config.transferDir, { recursive: true, mode: 0o700 })
    const copy = `${config.transferDir}/cli-${Date.now()}.upload`
    await copyFile(file, copy)
    const s = await services.transfer.prepareImport(copy, pass)
    const a = s.analysis
    console.warn(`paket: TabTab ${a.manifest.appVersion}, şema ${a.manifest.schemaTag}, ${a.manifest.createdAt}, kaynak ${a.manifest.sourceInstanceId}${a.sameInstance ? ' (bu kurulum)' : ''}, ${a.manifest.fileCount} dosya`)
    for (const w of a.warnings) console.warn(`uyarı: ${w}`)
    const mappings: Mapping[] = []
    for (const m of values.map ?? []) {
      const i = m.indexOf('=')
      if (i < 1) {
        console.error(`--map "KOD=merge|new:YENİKOD|skip" biçiminde olmalı: ${m}`)
        return 2
      }
      const key = m.slice(0, i)
      const [action, newCode] = m.slice(i + 1).split(':') as [Action, string | undefined]
      const g = a.groups.find((x) => x.code === key || x.id === key)
      if (!g) {
        console.error(`Pakette böyle bir proje yok: ${key}`)
        return 2
      }
      mappings.push({ projectId: g.id, action, newCode })
    }
    for (const g of a.groups) {
      const map = mappings.find((m) => m.projectId === g.id)
      console.warn(`- ${g.code ?? 'proje dışı'} "${g.title}": ${g.total} kayıt; öneri: ${map?.action ?? g.defaultAction}${g.conflicts.length ? ` | çakışma: ${g.conflicts.map((c) => c.message).join(' ')}` : ''}`)
    }
    const dry = values['dry-run'] === true
    const res = await services.transfer.applyNow(s, mappings, { dryRun: dry, confirmMerge: values['confirm-merge'] === true }, actor)
    let failed = 0
    for (const r of res) {
      const ins = Object.values(r.inserted).reduce((x, y) => x + y, 0)
      const upd = Object.values(r.updated).reduce((x, y) => x + y, 0)
      if (r.status === 'failed') failed++
      console.warn(`${r.status === 'dry_run' ? '[kuru] ' : ''}${r.resultCode ?? r.code ?? 'proje dışı'}: ${r.status}${r.error ? ` (${r.error})` : ''} - ${ins} eklendi, ${upd} güncellendi, ${r.keptLocal} yerel korundu, ${r.files.written} dosya yazıldı${r.conflicts.length ? `\n  çakışma: ${r.conflicts.join('\n  çakışma: ')}` : ''}`)
    }
    await services.transfer.dropImport(s.id)
    return failed > 0 ? 1 : 0
  } catch (e) {
    if (e instanceof TransferError) {
      console.error(`${e.code}: ${e.message}`)
      return 1
    }
    throw e
  } finally {
    await close()
  }
}
