import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'
import type { Logger } from 'pino'
import { FileAnchorSpool } from '../audit/anchor-spool.js'
import { AuditService } from '../audit/service.js'
import { domainClock, systemClock } from '../clock.js'
import type { Config } from '../config.js'
import { openDatabase } from '../db/connection.js'
import { migrate } from '../db/migrate.js'
import { fetchBookStackDump, type BsDump } from '../import/bookstack.js'
import { ulidIdGen } from '../ids.js'
import { NotificationService } from '../notifications/service.js'
import { createServices, type Services } from '../services.js'

// B3 yönetim komutları (spec-0003 V-7): yalnız host konsolundan (`docker exec`), HTTP yolu yok; principal `system`, denetim `via=cli`.

function open(config: Config, logger: Logger): { services: Services; close: () => void } {
  const db = openDatabase(config.dbFile)
  migrate(db)
  const dclock = domainClock(systemClock)
  const ids = ulidIdGen(() => systemClock.now().getTime())
  const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
  const audit = new AuditService({ db, clock: dclock, ids, logger, ...(spool ? { spool } : {}) })
  const notifications = new NotificationService(db, dclock, ids)
  const services = createServices({ db, config, clock: dclock, ids, logger, audit, notifications })
  return {
    services,
    close: () => {
      audit.flushAnchors()
      db.close()
    },
  }
}

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.') || name === 'node_modules') continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (st.isFile() && /\.md$/i.test(name) && st.size <= 200_000) out.push(p)
  }
  return out
}

/** `./cli docs-sync <dizin> --project KOD`: dizindeki .md dosyaları (repo kaynağı) belgelere senkronlanır. */
export function runDocsSync(config: Config, logger: Logger, args: string[]): number {
  const { values, positionals } = parseArgs({ args, options: { project: { type: 'string' } }, allowPositionals: true })
  const dir = positionals[0]
  if (!dir || !values.project) {
    console.error('kullanım: cli.js docs-sync <dizin> --project <KOD>')
    return 2
  }
  const items = walk(dir).map((f) => {
    const text = readFileSync(f, 'utf8')
    const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim()
    return { sourcePath: relative(dir, f).split(sep).join('/'), sourceSha: createHash('sha256').update(text).digest('hex'), title: (heading ?? f.split(sep).pop()!.replace(/\.md$/i, '')).slice(0, 200), body: text }
  })
  if (items.length === 0) {
    console.error('Dizinde .md dosyası yok.')
    return 1
  }
  const { services, close } = open(config, logger)
  try {
    const out = services.docs.syncDocuments({ principal: { kind: 'system', job: 'docs-sync' }, requestId: null }, values.project, items)
    const c = out.value.counts
    console.warn(`docs-sync ok: ${c.created} yeni, ${c.updated} güncellendi, ${c.unchanged} değişmedi, ${c.conflict} çakışma (öneri açıldı)`)
    return 0
  } finally {
    close()
  }
}

/**
 * `./cli import-bookstack <dump.json> [--map "Raf=KOD"]… [--ceo "Ad"]` ya da
 * `./cli import-bookstack --fetch --url <taban> --out <dump.json>` (BOOKSTACK_TOKEN_ID / BOOKSTACK_TOKEN_SECRET ortamdan).
 */
export async function runImportBookStack(config: Config, logger: Logger, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: { map: { type: 'string', multiple: true }, ceo: { type: 'string' }, fetch: { type: 'boolean' }, url: { type: 'string' }, out: { type: 'string' } }, allowPositionals: true })
  if (values.fetch) {
    const id = process.env.BOOKSTACK_TOKEN_ID
    const secret = process.env.BOOKSTACK_TOKEN_SECRET
    if (!values.url || !values.out || !id || !secret) {
      console.error('kullanım: BOOKSTACK_TOKEN_ID=… BOOKSTACK_TOKEN_SECRET=… cli.js import-bookstack --fetch --url <taban> --out <dump.json>')
      return 2
    }
    const dump = await fetchBookStackDump({ baseUrl: values.url, tokenId: id, tokenSecret: secret, onWarn: (m) => console.error(`uyarı: ${m}`) })
    writeFileSync(values.out, `${JSON.stringify(dump, null, 2)}\n`, { mode: 0o600 })
    console.warn(`dump yazıldı: ${values.out} (${dump.shelves.length} raf)`)
    return 0
  }
  const file = positionals[0]
  if (!file) {
    console.error('kullanım: cli.js import-bookstack <dump.json> [--map "Raf adı=KOD"] [--ceo "BookStack adı"]')
    return 2
  }
  const dump = JSON.parse(readFileSync(file, 'utf8')) as BsDump
  const projectMap: Record<string, string> = {}
  for (const m of values.map ?? []) {
    const i = m.lastIndexOf('=')
    if (i < 1) {
      console.error(`--map "Raf adı=KOD" biçiminde olmalı: ${m}`)
      return 2
    }
    projectMap[m.slice(0, i)] = m.slice(i + 1)
  }
  const { services, close } = open(config, logger)
  try {
    const r = services.importer.import(dump, { projectMap, ...(values.ceo ? { ceoName: values.ceo } : {}) })
    for (const s of r.shelves) console.warn(`raf "${s.shelf}" -> ${s.project}${s.projectCreated ? ' (yeni proje)' : ''}`)
    console.warn(`belge: ${JSON.stringify(r.documents)} · soru: ${JSON.stringify(r.questions)} · beklenen: ${JSON.stringify(r.expectations)} · yorum: +${r.comments.added} · atlanan dizin sayfası: ${r.skipped.index}`)
    for (const w of r.warnings) console.error(`uyarı: ${w}`)
    return 0
  } finally {
    close()
  }
}
