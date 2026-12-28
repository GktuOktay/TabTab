import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'
import type { Logger } from 'pino'
import { FileAnchorSpool } from '../audit/anchor-spool.js'
import { AuditService } from '../audit/service.js'
import { domainClock, systemClock } from '../clock.js'
import type { Config } from '../config.js'
import { SqliteAsyncDb } from '../db/async.js'
import { openDatabase } from '../db/connection.js'
import { migrate } from '../db/migrate.js'
import { fetchBookStackDump, type BsDump, type ImportReport } from '../import/bookstack.js'
import { fetchPlaneDump, type PlDump, type PlaneReport } from '../import/plane.js'
import { verifyBookStack, verifyPlane } from '../import/verify.js'
import type { RepairReport } from '../import/repair.js'
import { ulidIdGen } from '../ids.js'
import { NotificationService } from '../notifications/service.js'
import { createServices, type Services } from '../services.js'

// B3 yönetim komutları (spec-0003 V-7): yalnız host konsolundan (`docker exec`), HTTP yolu yok; principal `system`, denetim `via=cli`.

function open(config: Config, logger: Logger): { services: Services; close: () => Promise<void> } {
  const db = openDatabase(config.dbFile)
  migrate(db)
  const asyncDb = new SqliteAsyncDb(db, { logger })
  const dclock = domainClock(systemClock)
  const ids = ulidIdGen(() => systemClock.now().getTime())
  const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
  const audit = new AuditService({ db: asyncDb, clock: dclock, ids, logger, ...(spool ? { spool } : {}) })
  const notifications = new NotificationService(asyncDb, dclock, ids)
  const services = createServices({ db, adb: asyncDb, config, clock: dclock, ids, logger, audit, notifications })
  return {
    services,
    close: async () => {
      await audit.flushAnchorsAsync()
      await asyncDb.close()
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
export async function runDocsSync(config: Config, logger: Logger, args: string[]): Promise<number> {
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
    const out = await services.docs.syncDocuments({ principal: { kind: 'system', job: 'docs-sync' }, requestId: null }, values.project, items)
    const c = out.value.counts
    console.warn(`docs-sync ok: ${c.created} yeni, ${c.updated} güncellendi, ${c.unchanged} değişmedi, ${c.conflict} çakışma (öneri açıldı)`)
    return 0
  } finally {
    await close()
  }
}

/**
 * `./cli import-bookstack <dump.json> [--map "Raf=KOD"]… [--ceo "Ad"]` ya da
 * `./cli import-bookstack --fetch --url <taban> --out <dump.json>` (BOOKSTACK_TOKEN_ID / BOOKSTACK_TOKEN_SECRET ortamdan).
 */
export async function runImportBookStack(config: Config, logger: Logger, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: { map: { type: 'string', multiple: true }, ceo: { type: 'string' }, fetch: { type: 'boolean' }, url: { type: 'string' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' } }, allowPositionals: true })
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
  const dry = values['dry-run'] === true
  const sandbox = dry ? dryRunSandbox(config) : null
  const { services, close } = open(sandbox?.config ?? config, logger)
  try {
    const r = await services.importer.importAsync(dump, { projectMap, ...(values.ceo ? { ceoName: values.ceo } : {}) })
    printBookStack(r, dry)
    return 0
  } finally {
    await close()
    sandbox?.cleanup()
  }
}

function printBookStack(r: ImportReport, dry: boolean): void {
  if (dry) console.warn('KURU ÇALIŞTIRMA: gerçek veritabanına ve dosya deposuna yazılmadı.')
  for (const s of r.shelves) console.warn(`raf "${s.shelf}" -> ${s.project}${s.projectCreated ? ' (yeni proje)' : ''}`)
  console.warn(`belge: ${JSON.stringify(r.documents)} · soru: ${JSON.stringify(r.questions)} · beklenen: ${JSON.stringify(r.expectations)} · ister: ${JSON.stringify(r.requirements)} · rapor: ${JSON.stringify(r.reports)} · spec: ${JSON.stringify(r.specs)} · karar: ${JSON.stringify(r.decisions)}`)
  console.warn(`dosya: ${JSON.stringify(r.files)} · yorum: +${r.comments.added} · revizyon: +${r.revisions.added} · etiketli sayfa: ${r.tags.recorded} · eskidi (arşiv): ${r.archived} · atlanan dizin sayfası: ${r.skipped.index}`)
  printChanges(r.changes, dry)
  for (const w of r.warnings) console.error(`uyarı: ${w}`)
}

function printChanges(changes: string[], dry: boolean): void {
  if (!dry) return
  const max = 100
  for (const c of changes.slice(0, max)) console.warn(`  ${c}`)
  if (changes.length > max) console.warn(`  … ve ${changes.length - max} değişiklik daha`)
}

/** Kuru çalıştırma: veritabanı (VACUUM INTO) ve dosya deposu geçici kopyada çalışır; gerçek veriye dokunulmaz. */
function dryRunSandbox(config: Config): { config: Config; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-dry-'))
  const dbFile = join(dir, 'tabtab.db')
  const src = openDatabase(config.dbFile)
  try {
    src.exec(`VACUUM INTO '${dbFile.replace(/'/g, "''")}'`)
  } finally {
    src.close()
  }
  const filesDir = join(dir, 'files')
  if (existsSync(config.filesDir)) cpSync(config.filesDir, filesDir, { recursive: true })
  return { config: { ...config, dbFile, filesDir }, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const parseMap = (items: string[] | undefined, flag: string): Record<string, string> | null => {
  const out: Record<string, string> = {}
  for (const m of items ?? []) {
    const i = m.lastIndexOf('=')
    if (i < 1) {
      console.error(`${flag} "Ad=DEĞER" biçiminde olmalı: ${m}`)
      return null
    }
    out[m.slice(0, i)] = m.slice(i + 1)
  }
  return out
}

/**
 * `./cli import-plane <dump.json> [--map "SRI=KOD"] [--member "Ad=ceo|ajan"] [--default-assignee ceo] [--dry-run]` ya da
 * `./cli import-plane --fetch --url <taban> --workspace <slug> --token-file <dosya> [--out dump.json] [--dry-run]`.
 */
export async function runImportPlane(config: Config, logger: Logger, args: string[], fetchFn?: typeof fetch): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: { map: { type: 'string', multiple: true }, member: { type: 'string', multiple: true }, 'default-assignee': { type: 'string' }, fetch: { type: 'boolean' }, url: { type: 'string' }, workspace: { type: 'string' }, 'token-file': { type: 'string' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' } }, allowPositionals: true })
  let dump: PlDump
  if (values.fetch) {
    if (!values.url || !values.workspace || !values['token-file']) {
      console.error('kullanım: cli.js import-plane --fetch --url <taban> --workspace <slug> --token-file <dosya> [--out dump.json] [--dry-run]')
      return 2
    }
    const token = readFileSync(values['token-file'], 'utf8').trim()
    dump = await fetchPlaneDump({ baseUrl: values.url, token, workspace: values.workspace, ...(fetchFn ? { fetchFn } : {}), onWarn: (m) => console.error(`uyarı: ${m}`) })
    if (values.out) {
      writeFileSync(values.out, `${JSON.stringify(dump, null, 2)}
`, { mode: 0o600 })
      console.warn(`dump yazıldı: ${values.out} (${dump.projects.length} proje)`)
    }
  } else {
    const file = positionals[0]
    if (!file) {
      console.error('kullanım: cli.js import-plane <dump.json> [--map "SRI=KOD"] [--member "Ad=ceo|ajan"] [--default-assignee ceo] [--dry-run]')
      return 2
    }
    dump = JSON.parse(readFileSync(file, 'utf8')) as PlDump
  }
  const projectMap = parseMap(values.map, '--map')
  const memberMap = parseMap(values.member, '--member')
  if (!projectMap || !memberMap) return 2
  const dry = values['dry-run'] === true
  const sandbox = dry ? dryRunSandbox(config) : null
  const { services, close } = open(sandbox?.config ?? config, logger)
  try {
    const r = await services.planeImporter.import(dump, { projectMap, memberMap, ...(values['default-assignee'] ? { defaultAssignee: values['default-assignee'] } : {}) })
    printPlane(r, dry)
    return 0
  } finally {
    await close()
    sandbox?.cleanup()
  }
}

function printPlane(r: PlaneReport, dry: boolean): void {
  if (dry) console.warn('KURU ÇALIŞTIRMA: gerçek veritabanına yazılmadı.')
  for (const p of r.projects) console.warn(`proje "${p.identifier}" -> ${p.project}${p.projectCreated ? ' (yeni proje)' : ''}`)
  console.warn(`iş: ${JSON.stringify(r.issues)} · etiket: ${JSON.stringify(r.labels)} · cycle: ${JSON.stringify(r.cycles)} · modül: ${JSON.stringify(r.modules)} · ilişki: +${r.relations.added} · yorum: +${r.comments.added} · not: ${JSON.stringify(r.notes)}`)
  printChanges(r.changes, dry)
  for (const w of r.warnings) console.error(`uyarı: ${w}`)
}

/**
 * `./cli import-verify --source bookstack|plane <dump.json>`: dump ile TabTab'ı sayı ve kimlikte karşılaştırır (salt okunur);
 * uyuşmazlıkta çıkış kodu 1.
 */
export async function runImportVerify(config: Config, _logger: Logger, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: { source: { type: 'string' } }, allowPositionals: true })
  const file = positionals[0]
  if ((values.source !== 'bookstack' && values.source !== 'plane') || !file) {
    console.error('kullanım: cli.js import-verify --source bookstack|plane <dump.json>')
    return 2
  }
  const dump = JSON.parse(readFileSync(file, 'utf8')) as BsDump & PlDump
  const db = openDatabase(config.dbFile, { readonly: true })
  try {
    const asyncDb = new SqliteAsyncDb(db)
    try {
      const res = await (values.source === 'bookstack' ? verifyBookStack(asyncDb, dump) : verifyPlane(asyncDb, dump))
      for (const c of res.checks) console.warn(`${c.ok ? 'OK ' : 'FARK'} ${c.name}: beklenen ${c.expected}, TabTab ${c.actual}`)
      for (const m of res.mismatches) console.error(`uyuşmazlık: ${m}`)
      for (const i of res.info) console.warn(`bilgi: ${i}`)
      console.warn(res.ok ? 'DOĞRULAMA BAŞARILI' : 'DOĞRULAMA BAŞARISIZ')
      return res.ok ? 0 : 1
    } finally {
      await asyncDb.close()
    }
  } finally {
    db.close()
  }
}

/**
 * `./cli repair-import --source bookstack <dump.json> [--ceo "Ad"] [--dry-run]` (ADR-0009): ilk BookStack aktarımının hatalarını
 * yerinde onarır (imza işareti, inceleme → rapor, karar durumu/başlığı). İdempotent; imza üretmez; aktarımdan sonra düzenlenmiş
 * kayda dokunmaz. `--dry-run`: geçici kopyada çalışır, ne değişeceğini basar.
 */
export async function runRepairImport(config: Config, logger: Logger, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: { source: { type: 'string' }, ceo: { type: 'string' }, 'dry-run': { type: 'boolean' } }, allowPositionals: true })
  const file = positionals[0]
  if (values.source !== 'bookstack' || !file) {
    console.error('kullanım: cli.js repair-import --source bookstack <dump.json> [--ceo "BookStack adı"] [--dry-run]')
    return 2
  }
  const dump = JSON.parse(readFileSync(file, 'utf8')) as BsDump
  const dry = values['dry-run'] === true
  const sandbox = dry ? dryRunSandbox(config) : null
  const { services, close } = open(sandbox?.config ?? config, logger)
  try {
    const r = await services.importRepair.repairBookStack(dump, values.ceo ? { ceoName: values.ceo } : {})
    printRepair(r, dry)
    return 0
  } finally {
    await close()
    sandbox?.cleanup()
  }
}

function printRepair(r: RepairReport, dry: boolean): void {
  if (dry) console.warn('KURU ÇALIŞTIRMA: gerçek veritabanına yazılmadı; aşağıdakiler yapılacak değişikliklerdir.')
  const line = (name: string, c: { changed: number; already: number; skipped: number }, extra = ''): void => console.warn(`${name}: ${dry ? 'değişecek' : 'değişti'} ${c.changed} · zaten onarılmış ${c.already} · atlandı (sonradan düzenlenmiş) ${c.skipped}${extra}`)
  line('imza işareti (BookStack\'te imzalı; imza oluşmaz)', r.externalSigned)
  line('inceleme sayfası → rapor', r.reviewsMoved, ` · spec'e bağlı ${r.reviewsMoved.linked} · bağsız ${r.reviewsMoved.unlinked}`)
  line('karar → accepted', r.decisionsAccepted, ` · kaynakta öneri/taslak: ${r.decisionsAccepted.keptProposed}`)
  line('karar başlığı türetme', r.decisionTitles)
  if (r.missing) console.warn(`TabTab'ta karşılığı bulunamayan sayfa: ${r.missing}`)
  for (const c of r.changes.slice(0, 200)) console.warn(`  ${c}`)
  if (r.changes.length > 200) console.warn(`  … ve ${r.changes.length - 200} değişiklik daha`)
  for (const w of r.warnings) console.error(`uyarı: ${w}`)
}
