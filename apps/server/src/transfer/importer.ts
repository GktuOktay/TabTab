import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ALLOWED_MIME, FILE_LIMITS, ProjectCode } from '@tabtab/api-contract'
import { hashBody, type IdGen, type Principal } from '@tabtab/domain'
import type { AuditService } from '../audit/service.js'
import { isProjectArchivedAsync } from '../core/scope.js'
import { type AsyncDb } from '../db/async.js'
import { constraintError, foreignKeyViolations, inList, tableColumns } from '../db/dialect.js'
import { nextCounterAsync, raiseCounterAsync } from '../core/rowops.js'
import { detectFileType } from '../files/detect.js'
import type { FileStore } from '../files/store.js'
import { ContentError, sanitizeSvg } from '../content/sanitize.js'
import { BUNDLE_FORMAT, BUNDLE_FORMAT_VERSION, decodeValue, ENTRY_NAME, localSchema, sha256, TransferError, upgradeRow, SCHEMA_UPGRADERS, type Manifest, type SchemaUpgrader } from './bundle.js'
import { idColsOf, REGISTRY, TABLE_BY_NAME, type TableSpec } from './registry.js'
import { decryptFile, isEncrypted, SealError } from './seal.js'
import { ZipError, ZipReader } from './zip.js'

// İçe aktarma (spec-0008 §4): paketi aç + doğrula → analiz (kuru çalıştırma: sayılar, çakışmalar, eşleme seçenekleri) → uygula (proje başına
// tek işlem; dosyalar işlemden önce yazılır, hatada temizlenir). Kuru çalıştırma uygulamayı işlem içinde yapıp ROLLBACK eder:
// raporlanan sayılar gerçek uygulamayla aynı koddan gelir.

type Row = Record<string, unknown>
export const INSTANCE_GROUP = '$instance'
const ULID_RE = /[0-9A-HJKMNP-TV-Z]{26}/g
const q = (id: string): string => `"${id.replace(/"/g, '""')}"`
const MAX_RECORDS = 30_000
const MAX_RECORDS_BYTES = 100 * 1024 * 1024
class DryRunRollback extends Error {}
const codeTaken = async (db: AsyncDb, code: string): Promise<boolean> => (await db.get('SELECT 1 FROM project WHERE code = ? UNION SELECT 1 FROM project_key_alias WHERE old_code = ?', [code, code])) !== undefined
const overLimit = (what: string): TransferError => new TransferError('too_large', `Paket içe aktarma sınırını aşıyor: ${what}. Projeleri ayrı ayrı dışa aktarın; masanın tamamını yedek alıp geri yükleyerek taşıyın.`)

/** Boş olmayan satırları tek tek gezer; `split` yalnız satır sonu dolu girdide yüz milyonluk dizi kurar. */
function eachLine(text: string, fn: (line: string) => void): void {
  let i = 0
  while (i < text.length) {
    const nl = text.indexOf('\n', i)
    const end = nl < 0 ? text.length : nl
    if (end > i) fn(text.slice(i, end))
    i = end + 1
  }
}

export interface BundleHandle {
  manifest: Manifest
  manifestHash: string
  zip: ZipReader
  /** Çözülmüş (düz) zip yolu. */
  path: string
  cleanup(): Promise<void>
}

/** Paketi açar: şifreliyse çözer, manifesti okur, sürümleri denetler. Girdi doğrulaması (`verifyBundle`) ayrıdır. */
export async function openBundle(file: string, o: { passphrase?: string | undefined; tmpDir: string; upgraders?: readonly SchemaUpgrader[] }): Promise<BundleHandle> {
  let path = file
  let temp: string | null = null
  if (await isEncrypted(file)) {
    if (!o.passphrase) throw new TransferError('passphrase_required', 'Paket parolayla şifreli; parola gerekli.')
    await mkdir(o.tmpDir, { recursive: true, mode: 0o700 })
    temp = `${o.tmpDir}/dec-${randomBytes(8).toString('hex')}.tabtab`
    try {
      await decryptFile(file, temp, o.passphrase)
    } catch (e) {
      await rm(temp, { force: true })
      if (e instanceof SealError) throw new TransferError(e.code === 'wrong_passphrase' ? 'wrong_passphrase' : 'not_a_bundle', e.message)
      throw e
    }
    path = temp
  }
  const cleanup = async (): Promise<void> => {
    if (temp) await rm(temp, { force: true })
  }
  try {
    const zip = await ZipReader.open(path).catch((e: unknown) => {
      if (e instanceof ZipError) throw new TransferError('not_a_bundle', `Taşıma paketi okunamadı: ${e.message}`)
      throw e
    })
    if (!zip.has('manifest.json')) throw new TransferError('not_a_bundle', 'Bu dosya bir TabTab taşıma paketi değil (manifest.json yok).')
    const raw = await zip.read('manifest.json', 64 * 1024 * 1024)
    let manifest: Manifest
    try {
      manifest = JSON.parse(raw.toString('utf8')) as Manifest
    } catch {
      throw new TransferError('bad_manifest', 'manifest.json okunamadı.')
    }
    if (manifest?.format !== BUNDLE_FORMAT || typeof manifest.formatVersion !== 'number' || typeof manifest.schemaLevel !== 'number' || typeof manifest.entries !== 'object' || manifest.entries === null || !Array.isArray(manifest.projects)) throw new TransferError('bad_manifest', 'manifest.json geçersiz.')
    if (manifest.formatVersion > BUNDLE_FORMAT_VERSION) throw new TransferError('newer_format', `Paket daha yeni bir biçimde (v${manifest.formatVersion}); bu TabTab v${BUNDLE_FORMAT_VERSION}'e kadar okur. TabTab'ı güncelleyin.`)
    const local = localSchema()
    if (manifest.schemaLevel > local.level) throw new TransferError('newer_schema', `Paket daha yeni bir TabTab sürümünden (şema ${manifest.schemaTag || manifest.schemaLevel}, bu kurulum ${local.tag}). Önce bu kurulumu güncelleyin.`)
    void o.upgraders
    return { manifest, manifestHash: sha256(raw), zip, path, cleanup }
  } catch (e) {
    await cleanup()
    throw e
  }
}

/** Her girdinin adı, varlığı ve sha256'sı manifestle tutmalı; fazladan girdi reddedilir. */
export async function verifyBundle(h: BundleHandle, onProgress?: (done: number, total: number) => void): Promise<void> {
  const { zip, manifest } = h
  for (const name of zip.entries.keys()) {
    if (!ENTRY_NAME.test(name)) throw new TransferError('unexpected_entry', `Pakette izin verilmeyen girdi: ${name.slice(0, 80)}`)
    if (name !== 'manifest.json' && !(name in manifest.entries)) throw new TransferError('unexpected_entry', `Manifestte olmayan girdi: ${name}`)
  }
  const names = Object.keys(manifest.entries)
  let done = 0
  for (const name of names) {
    if (!ENTRY_NAME.test(name) || name === 'manifest.json') throw new TransferError('bad_manifest', `Manifestte geçersiz girdi adı: ${name.slice(0, 80)}`)
    if (!zip.has(name)) throw new TransferError('missing_entry', `Pakette girdi eksik: ${name}`)
    const want = manifest.entries[name]!
    let got: string
    try {
      got = await zip.sha256(name)
    } catch (e) {
      if (e instanceof ZipError) throw new TransferError('sha_mismatch', `Girdi bozuk: ${name} (${e.message})`)
      throw e
    }
    if (got !== want.sha256) throw new TransferError('sha_mismatch', `Girdi özeti tutmuyor (kurcalanmış ya da bozuk): ${name}`)
    onProgress?.(++done, names.length)
  }
}

/* ---------- satırlar ve sahiplik ---------- */

export type Rows = Map<string, Row[]>
export interface Group {
  id: string
  /** Proje kodu/başlığı; `$instance` için null. */
  code: string | null
  title: string
  rows: Rows
}

export async function loadRows(h: BundleHandle, upgraders: readonly SchemaUpgrader[] = SCHEMA_UPGRADERS): Promise<Rows> {
  const rows: Rows = new Map()
  for (const name of Object.keys(h.manifest.entries)) {
    const m = /^records\/([a-z_]+)\.jsonl$/.exec(name)
    if (m && !TABLE_BY_NAME.has(m[1]!)) throw new TransferError('unexpected_entry', `Bilinmeyen kayıt türü: ${m[1]}`)
  }
  // Sınır açmadan önce: bildirilen boyutlar toplanır (okuyucu bildirilenden büyük girdiyi açmaz).
  const bytes = REGISTRY.reduce((sum, spec) => sum + (h.zip.entries.get(`records/${spec.table}.jsonl`)?.usize ?? 0), 0)
  if (bytes > MAX_RECORDS_BYTES) throw overLimit(`${Math.ceil(bytes / (1024 * 1024)).toLocaleString('tr-TR')} MB kayıt verisi var, sınır 100 MB`)
  let count = 0
  for (const spec of REGISTRY) {
    const name = `records/${spec.table}.jsonl`
    if (!h.zip.has(name)) continue
    const text = (await h.zip.read(name, MAX_RECORDS_BYTES)).toString('utf8')
    eachLine(text, () => count++)
    if (count > MAX_RECORDS) {
      rows.clear() // sınır aşıldı: kalan girdiler yalnız sayılır
      continue
    }
    const list: Row[] = []
    eachLine(text, (line) => {
      let o: Row
      try {
        o = JSON.parse(line) as Row
      } catch {
        throw new TransferError('bad_manifest', `${name}: bozuk satır`)
      }
      for (const k of Object.keys(o)) o[k] = decodeValue(o[k])
      list.push(upgradeRow(spec.table, o, h.manifest.schemaLevel, upgraders))
    })
    rows.set(spec.table, list)
  }
  if (count > MAX_RECORDS) throw overLimit(`${count.toLocaleString('tr-TR')} kayıt var, sınır ${MAX_RECORDS.toLocaleString('tr-TR')}`)
  // Spec gövde özeti: imzalar buna dayanır; tutmayan paket reddedilir.
  for (const v of rows.get('spec_version') ?? []) {
    if (hashBody(String(v.body)) !== v.body_hash) throw new TransferError('integrity', 'Bir spec sürümünün gövde özeti gövdeyle tutmuyor; paket reddedildi.')
  }
  return rows
}

function ownerOf(spec: TableSpec, row: Row, owners: Map<string, string>): string {
  const o = spec.owner
  if ('self' in o) return String(row.id)
  if ('col' in o) {
    const v = row[o.col]
    return v === null || v === undefined ? INSTANCE_GROUP : String(v)
  }
  if ('parent' in o) return owners.get(String(row[o.parent.col])) ?? '$orphan'
  return owners.get(String(row[o.poly])) ?? '$orphan'
}

export function partition(rows: Rows, manifest: Manifest): Group[] {
  const owners = new Map<string, string>()
  const groups = new Map<string, Group>()
  const byProject = new Map(manifest.projects.map((p) => [p.id, p]))
  const group = (id: string): Group => {
    let g = groups.get(id)
    if (!g) {
      const p = byProject.get(id)
      g = { id, code: p?.code ?? null, title: p?.title ?? (id === INSTANCE_GROUP ? 'Proje dışı kayıtlar (dosyalar, sözlük, görünümler)' : id), rows: new Map() }
      groups.set(id, g)
    }
    return g
  }
  for (const spec of REGISTRY) {
    for (const row of rows.get(spec.table) ?? []) {
      const o = ownerOf(spec, row, owners)
      if (o === '$orphan') continue
      const idc = idColsOf(spec)[0]
      if (idc && typeof row[idc] === 'string') owners.set(String(row[idc]), o)
      const g = group(o)
      const list = g.rows.get(spec.table)
      if (list) list.push(row)
      else g.rows.set(spec.table, [row])
    }
  }
  const out = [...groups.values()].filter((g) => g.id === INSTANCE_GROUP || byProject.has(g.id))
  return out.sort((a, b) => (a.id === INSTANCE_GROUP ? 1 : b.id === INSTANCE_GROUP ? -1 : (a.code ?? '').localeCompare(b.code ?? '')))
}

/* ---------- analiz ---------- */

export type Action = 'merge' | 'new' | 'skip'
export interface Conflict {
  kind: 'code_exists' | 'project_exists' | 'ids_exist' | 'id_in_other_project'
  message: string
}
export interface GroupAnalysis {
  id: string
  code: string | null
  title: string
  counts: Record<string, number>
  total: number
  conflicts: Conflict[]
  /** Seçilebilir eylemler ve önerilen. */
  options: Action[]
  defaultAction: Action
  /** `new` için önerilen boş kod. */
  suggestedCode: string | null
  /** Yerelde var olan aynı kimlikli proje (birleştirme hedefi). */
  localProject: { id: string; code: string; title: string } | null
}
export interface Analysis {
  manifest: { appVersion: string; createdAt: string; sourceInstanceId: string; scope: string; schemaLevel: number; schemaTag: string; formatVersion: number; fileCount: number; fileBytes: number; missingFiles: number; auditEvents: number }
  manifestHash: string
  schema: { bundle: number; local: number; status: 'same' | 'older' }
  sameInstance: boolean
  groups: GroupAnalysis[]
  warnings: string[]
}

export async function suggestCode(rawDb: AsyncDb, base: string): Promise<string> {
  const db = rawDb
  const taken = (c: string): Promise<boolean> => codeTaken(db, c)
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const root = base.slice(0, 4)
  for (const a of letters) if (root.length < 5 && !(await taken(root + a)) && ProjectCode.safeParse(root + a).success) return root + a
  for (const a of letters) for (const b of letters) if (!(await taken(a + b + 'X'))) return a + b + 'X'
  return 'ZZZZZ'
}

export async function analyze(rawDb: AsyncDb, h: BundleHandle, groups: Group[], localInstanceId: string): Promise<Analysis> {
  const db = rawDb
  const local = localSchema()
  const out: GroupAnalysis[] = []
  for (const g of groups) {
    const counts: Record<string, number> = {}
    let total = 0
    for (const [t, rs] of g.rows) {
      counts[t] = rs.length
      total += rs.length
    }
    const conflicts: Conflict[] = []
    const byId = g.id === INSTANCE_GROUP ? null : (await db.get('SELECT id, code, title FROM project WHERE id = ?', [g.id]) as { id: string; code: string; title: string } | undefined) ?? null
    const byCode = g.code ? ((await db.get('SELECT id, code, title FROM project WHERE code = ?', [g.code]) as { id: string; code: string; title: string } | undefined) ?? null) : null
    const alias = g.code ? await db.get('SELECT 1 FROM project_key_alias WHERE old_code = ?', [g.code]) !== undefined : false
    if (byId) conflicts.push({ kind: 'project_exists', message: `Aynı kimlikli proje bu kurulumda var (${byId.code}): birleştirilebilir.` })
    if (byCode && byCode.id !== g.id) conflicts.push({ kind: 'code_exists', message: `${g.code} kodlu başka bir proje bu kurulumda var: yeni kodla aktarın ya da atlayın.` })
    else if (alias && !byId) conflicts.push({ kind: 'code_exists', message: `${g.code} kodu eski bir projenin takma adı olarak ayrılmış.` })
    // Aynı ULID'li satırlar (başka bir projede olanlar ayrıca işaretlenir)
    let existing = 0
    let elsewhere = 0
    for (const spec of REGISTRY) {
      const rs = g.rows.get(spec.table)
      const idc = idColsOf(spec)[0]
      if (!rs || idc !== 'id') continue
      const found = await db.all(`SELECT id FROM ${q(spec.table)} WHERE id IN ${inList('?')}`, [JSON.stringify(rs.map((r) => r.id))]) as Array<{ id: string }>
      existing += found.length
      if (spec.table !== 'project' && 'col' in spec.owner && spec.owner.col === 'project_id' && (await tableCols(db, spec.table)).includes('project_id') && !byId) {
        const other = await db.get(`SELECT COUNT(*) c FROM ${q(spec.table)} WHERE id IN ${inList('?')} AND project_id IS DISTINCT FROM ?`, [JSON.stringify(rs.map((r) => r.id)), g.id]) as { c: number }
        elsewhere += other.c
      }
    }
    if (existing > 0 && byId) conflicts.push({ kind: 'ids_exist', message: `${existing} kayıt zaten var; birleştirmede yerel olan korunur, yalnız eksikler eklenir.` })
    if (elsewhere > 0) conflicts.push({ kind: 'id_in_other_project', message: `${elsewhere} kayıt kimliği başka bir projede kullanılıyor: yalnız "yeni proje" güvenlidir.` })
    const isInstance = g.id === INSTANCE_GROUP
    let options: Action[]
    let def: Action
    if (isInstance) {
      options = ['merge', 'skip']
      def = 'merge'
    } else if (byId) {
      options = ['merge', 'new', 'skip']
      def = 'merge'
    } else if (byCode || elsewhere > 0 || alias) {
      options = ['new', 'skip']
      def = 'new'
    } else {
      options = ['merge', 'new', 'skip']
      def = 'merge'
    }
    out.push({ id: g.id, code: g.code, title: g.title, counts, total, conflicts, options, defaultAction: def, suggestedCode: isInstance ? null : await suggestCode(rawDb, g.code ?? 'PRJ'), localProject: byId })
  }
  const m = h.manifest
  const warnings: string[] = []
  if (m.files.missing.length) warnings.push(`${m.files.missing.length} dosyanın baytı kaynakta yoktu; kayıtları gelir ama dosya açılmaz.`)
  if (m.schemaLevel < local.level) warnings.push(`Paket eski şemadan (${m.schemaTag}); kod içi yükselticiler uygulanır.`)
  return {
    manifest: { appVersion: m.appVersion, createdAt: m.createdAt, sourceInstanceId: m.sourceInstanceId, scope: m.scope, schemaLevel: m.schemaLevel, schemaTag: m.schemaTag, formatVersion: m.formatVersion, fileCount: m.files.count, fileBytes: m.files.bytes, missingFiles: m.files.missing.length, auditEvents: m.audit.events },
    manifestHash: h.manifestHash,
    schema: { bundle: m.schemaLevel, local: local.level, status: m.schemaLevel < local.level ? 'older' : 'same' },
    sameInstance: m.sourceInstanceId === localInstanceId,
    groups: out,
    warnings,
  }
}

/* ---------- uygulama ---------- */

export interface Mapping {
  projectId: string
  action: Action
  /** `new` için yeni proje kodu. */
  newCode?: string | undefined
}

export interface GroupResult {
  id: string
  code: string | null
  action: Action
  /** Sonuçta yerelde oluşan/etkilenen proje (merge: yerel; new: yeni). */
  projectId: string | null
  resultCode: string | null
  inserted: Record<string, number>
  updated: Record<string, number>
  /** Yerelde var olan ve korunan (farklı) kayıtlar. */
  keptLocal: number
  same: number
  conflicts: string[]
  files: { written: number; reused: number; missing: number }
  status: 'applied' | 'dry_run' | 'skipped' | 'failed'
  error?: string
}

export interface ApplyEnv {
  db: AsyncDb
  audit: AuditService
  ids: IdGen
  store: FileStore
  nowIso: () => string
  principal: Principal
  via: 'rest' | 'cli'
  requestId: string | null
  localInstanceId: string
  onProgress?: (done: number, total: number, message: string) => void
}

export interface ApplyOptions {
  dryRun: boolean
  confirmMerge: boolean
}

const colsCache = new WeakMap<AsyncDb, Map<string, { name: string; pk: number }[]>>()
async function columnsOf(db: AsyncDb, table: string): Promise<{ name: string; pk: number }[]> {
  let m = colsCache.get(db)
  if (!m) colsCache.set(db, (m = new Map()))
  let c = m.get(table)
  if (!c) m.set(table, (c = await tableColumns(db, table)))
  return c
}
const tableCols = async (db: AsyncDb, table: string): Promise<string[]> => (await columnsOf(db, table)).map((c) => c.name)
async function identityOf(db: AsyncDb, spec: TableSpec): Promise<string[]> {
  if (spec.naturalKey) return [...spec.naturalKey]
  const ids = idColsOf(spec)
  if (ids.length) return [...ids]
  return (await columnsOf(db, spec.table)).filter((r) => r.pk > 0).sort((x, y) => x.pk - y.pk).map((r) => r.name)
}

const stable = (r: Row, skip: ReadonlySet<string>): string => JSON.stringify(Object.keys(r).filter((k) => !skip.has(k)).sort().map((k) => [k, Buffer.isBuffer(r[k]) ? (r[k] as Buffer).toString('base64') : r[k]]))

export async function validateMappings(rawDb: AsyncDb, mappings: Mapping[], analysis: Analysis, opts: ApplyOptions): Promise<Map<string, Mapping>> {
  const db = rawDb
  const out = new Map<string, Mapping>()
  const usedCodes = new Set<string>()
  for (const g of analysis.groups) {
    const given = mappings.find((m) => m.projectId === g.id)
    const m: Mapping = given ?? { projectId: g.id, action: g.defaultAction, ...(g.defaultAction === 'new' ? { newCode: g.suggestedCode ?? undefined } : {}) }
    if (!g.options.includes(m.action)) throw new TransferError('invalid_mapping', `${g.code ?? g.id} için "${m.action}" seçilemez.`)
    if (m.action === 'new') {
      const c = m.newCode ?? ''
      if (!ProjectCode.safeParse(c).success) throw new TransferError('invalid_mapping', `Yeni proje kodu geçersiz: "${c}" (2-5 büyük harf).`)
      if ((await codeTaken(db, c)) || usedCodes.has(c)) throw new TransferError('code_taken', `${c} kodu kullanımda.`)
      usedCodes.add(c)
    }
    // Arşivli yerel projeye birleştirme proje kaydına yazar: reddedilir (spec-0018 REQ-6). `new` ve `skip` etkilenmez.
    if (m.action === 'merge' && g.localProject && (await isProjectArchivedAsync(db, g.localProject.id))) throw new TransferError('project_archived', `${g.code ?? g.id}: yerel proje arşivli; önce arşivden çıkarın.`)
    if (m.action === 'merge' && g.localProject && !analysis.sameInstance && !opts.confirmMerge) {
      throw new TransferError('merge_confirmation_required', `${g.code}: paket başka bir TabTab kurulumundan; var olan projeyle birleştirmek için onay gerekir.`)
    }
    out.set(g.id, m)
  }
  for (const m of mappings) if (!out.has(m.projectId)) throw new TransferError('invalid_mapping', `Pakette olmayan proje: ${m.projectId}`)
  return out
}

interface FileJob {
  sha: string
  name: string
  mime: string
  size: number
}

/**
 * Dosya baytlarını (yoksa) depoya yazar; geçici dosya + özet/tür doğrulama + özel oluşturma (`FileStore.publishFile`, `put` ile aynı anlam:
 * var olanı ezmez). Çağıran bu özetleri ÖNCEDEN `store.hold` ile tutmuş olmalıdır (yükleme ile yarış; bkz. FileStore değişmezi).
 * Yalnız bu çağrının yarattığı (kanıtlanmış) özetler `created`'e eklenir.
 */
async function writeBlobs(env: ApplyEnv, h: BundleHandle, jobs: FileJob[], created: Set<string>, dryRun: boolean): Promise<{ written: number; reused: number; missing: number }> {
  const res = { written: 0, reused: 0, missing: 0 }
  const seen = new Set<string>()
  const absent = new Set(h.manifest.files.missing)
  for (const j of jobs) {
    if (seen.has(j.sha)) continue
    seen.add(j.sha)
    if (!(ALLOWED_MIME as readonly string[]).includes(j.mime) || j.size > FILE_LIMITS.attachment || j.size < 1) throw new TransferError('forbidden_file', `Dosya reddedildi (tür/boyut): ${j.name.slice(0, 60)}`)
    const entry = `files/${j.sha}`
    if (!h.zip.has(entry)) {
      if (absent.has(j.sha)) {
        res.missing++
        continue
      }
      throw new TransferError('missing_entry', `Pakette dosya baytı eksik: ${j.sha.slice(0, 12)}…`)
    }
    if (env.store.has(j.sha)) {
      res.reused++
      continue
    }
    if (dryRun) {
      res.written++
      continue
    }
    const dest = env.store.path(j.sha)
    await mkdir(dirname(dest), { recursive: true, mode: 0o750 })
    const tmp = `${dest}.${randomBytes(6).toString('hex')}.tmp`
    const hash = createHash('sha256')
    try {
      const src = await h.zip.stream(entry)
      const tap = new Transform({
        transform(c: Buffer, _enc, cb) {
          hash.update(c)
          cb(null, c)
        },
      })
      await pipeline(src, tap, createWriteStream(tmp, { mode: 0o640 }))
      if (hash.digest('hex') !== j.sha) throw new TransferError('sha_mismatch', `Dosya özeti tutmuyor: ${j.sha.slice(0, 12)}…`)
      // İçerik doğrulaması: gerçek tür bildirilenle aynı olmalı; SVG süzmesi içeriği değiştirmemeli.
      const buf = await readFile(tmp)
      const det = await detectFileType(buf, j.name)
      if (!det.ok || det.mime !== j.mime) throw new TransferError('forbidden_file', `Dosya içeriği bildirilen türle uyuşmuyor: ${j.name.slice(0, 60)}`)
      if (det.mime === 'image/svg+xml') {
        try {
          if (sanitizeSvg(buf.toString('utf8')).changed) throw new TransferError('forbidden_file', `SVG güvenli değil: ${j.name.slice(0, 60)}`)
        } catch (e) {
          if (e instanceof ContentError) throw new TransferError('forbidden_file', `SVG güvenli değil: ${j.name.slice(0, 60)}`)
          throw e
        }
      }
      const pub = await env.store.publishFile(j.sha, tmp)
      if (pub.created) created.add(j.sha)
      if (pub.reused) res.reused++
      else res.written++
    } finally {
      await rm(tmp, { force: true }) // `link` geçici dosyayı yerinde bırakır: başarıda da silinir
    }
  }
  return res
}

const SOFT = (spec: TableSpec): ReadonlySet<string> => new Set(spec.softJson ?? [])

async function applyGroupRows(env: ApplyEnv, h: BundleHandle, g: Group, m: Mapping, dryRun: boolean): Promise<Omit<GroupResult, 'files' | 'status' | 'id' | 'code' | 'action'> & { signatureAudit: { bundleSignatureSource: string | null; startedUnsignedIssues: number } }> {
  const db = env.db
  const mode = m.action as 'merge' | 'new'
  const isNew = mode === 'new'
  const oldCode = g.code
  const newCode = m.newCode
  const idMap = new Map<string, string>()
  if (isNew) {
    for (const spec of REGISTRY) {
      for (const row of g.rows.get(spec.table) ?? []) {
        for (const c of idColsOf(spec)) {
          const v = row[c]
          if (typeof v === 'string' && !idMap.has(v)) idMap.set(v, env.ids.next())
        }
      }
    }
  }
  const isKeyCol = (spec: TableSpec, c: string): boolean => c === 'key' || c === 'record_key' || c === 'item_key' || (spec.table === 'project' && c === 'code')
  const transform = (spec: TableSpec, row: Row): Row => {
    if (!isNew) return row
    const soft = SOFT(spec)
    const o: Row = {}
    for (const [k, v] of Object.entries(row)) {
      if (typeof v !== 'string') {
        o[k] = v
        continue
      }
      let s = idMap.get(v) ?? v
      if (s === v && soft.has(k)) s = v.replace(ULID_RE, (x) => idMap.get(x) ?? x)
      if (isKeyCol(spec, k) && oldCode && newCode) {
        if (spec.table === 'project' && k === 'code') s = newCode
        else if (s.startsWith(`${oldCode}-`)) s = `${newCode}-${s.slice(oldCode.length + 1)}`
      }
      o[k] = s
    }
    return o
  }

  const res = { projectId: null as string | null, resultCode: null as string | null, inserted: {} as Record<string, number>, updated: {} as Record<string, number>, keptLocal: 0, same: 0, conflicts: [] as string[] }
  const bump = (m2: Record<string, number>, t: string): void => {
    m2[t] = (m2[t] ?? 0) + 1
  }
  const skipped = new Set<string>()

  // Bayt, `writeBlobs` ile bu işlem arasında da depoda kalmış olmalı; kuru çalıştırma bayt yazmaz.
  const absent = new Set(h.manifest.files.missing)
  const needBytes = (table: string, row: Row): void => {
    const sha = table === 'file' ? row.sha256 : table === 'project' ? row.logo_sha : null
    if (!dryRun && typeof sha === 'string' && !absent.has(sha) && !env.store.has(sha)) throw new TransferError('missing_entry', `Dosya baytı depoda yok: ${sha.slice(0, 12)}…`)
  }

  // spec-0046 REQ-10: bu işlemde eklenecek proje her zaman `tabtab` olur; yerel projede yerel ayar geçerlidir, paketteki değer yazılmaz.
  const projectRow = g.rows.get('project')?.[0]
  const fresh = projectRow !== undefined && (isNew || (await db.get('SELECT 1 FROM project WHERE id = ?', [projectRow.id])) === undefined)
  // Yeni projede reddedilmiş spec, bağlı işler eklenene dek `draft` durur; durumu en son yazılır.
  const rejected: string[] = []
  const writtenIssues: string[] = []
  const insertedIssues: string[] = []

  // Birleştirme: sürümlü gövdelerde iki taraf da değişmişse (aynı n, farklı özet) o kayıt yerel kalır.
  const conflictRoots = new Set<string>()
  if (!isNew) {
    // spec-0046 REQ-9: yerelde reddedilmiş spec ve alt kayıtları paketten yazılmaz.
    for (const r of g.rows.get('spec') ?? []) {
      const local = await db.get("SELECT key FROM spec WHERE id = ? AND project_id = ? AND status = 'rejected'", [r.id, r.project_id]) as { key: string } | undefined
      if (local) {
        res.conflicts.push(`${local.key}: yerelde reddedilmiş; yerel korundu.`)
        conflictRoots.add(String(r.id))
      }
    }
    for (const spec of REGISTRY) {
      if (!spec.versionOf) continue
      for (const r of g.rows.get(spec.table) ?? []) {
        const localRow = await db.get(`SELECT body_hash FROM ${q(spec.table)} WHERE ${q(spec.versionOf)} = ? AND n = ?`, [r[spec.versionOf], r.n]) as { body_hash: string } | undefined
        if (localRow && localRow.body_hash !== r.body_hash) {
          const rootTable = spec.table.replace(/_version$/, '')
          const root = await db.get(`SELECT key FROM ${q(rootTable)} WHERE id = ?`, [r[spec.versionOf]]) as { key: string } | undefined
          if (!conflictRoots.has(String(r[spec.versionOf]))) res.conflicts.push(`${root?.key ?? rootTable}: iki tarafta da değişmiş (sürüm ${String(r.n)}); yerel korundu, pakettekiler eklenmedi.`)
          conflictRoots.add(String(r[spec.versionOf]))
        }
      }
    }
  }

  const sigHash = new Map<string, string>()
  for (const v of g.rows.get('spec_version') ?? []) sigHash.set(`${String(v.spec_id)}:${String(v.n)}`, String(v.body_hash))

  for (const spec of REGISTRY) {
    if (isNew && spec.skipInNew) continue
    let list = g.rows.get(spec.table) ?? []
    if (list.length === 0) continue
    const seqCol = spec.autoSeq ?? spec.renumber
    if (seqCol) list = list.slice().sort((a, b) => Number(a[seqCol]) - Number(b[seqCol]))
    const cols = await tableCols(db, spec.table)
    const ident = await identityOf(db, spec)
    for (const raw of list) {
      const idc = idColsOf(spec)[0]
      const rawId = idc ? String(raw[idc]) : null
      // atlama yayılımı
      if ((spec.parents ?? []).some((p) => skipped.has(String(raw[p.col]))) || (rawId !== null && conflictRoots.has(rawId)) || (spec.versionOf && conflictRoots.has(String(raw[spec.versionOf])))) {
        if (rawId) skipped.add(rawId)
        continue
      }
      let row = transform(spec, raw)
      if (fresh && spec.table === 'project') row = { ...row, spec_signature_source: 'git' }
      if (fresh && spec.table === 'spec' && row.status === 'rejected') {
        rejected.push(String(row.id))
        row = { ...row, status: 'draft' }
      }
      const insertCols = Object.keys(row).filter((c) => cols.includes(c) && c !== spec.autoSeq && c !== spec.renumber)
      const vals = (): unknown[] => insertCols.map((c) => row[c])
      const insert = async (): Promise<void> => {
        needBytes(spec.table, row)
        const names = [...insertCols]
        const values = vals()
        if (spec.renumber) {
          names.push(spec.renumber)
          values.push(await nextCounterAsync(db, '*', 'answer'))
        }
        await db.run(`INSERT INTO ${q(spec.table)} (${names.map(q).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values)
        bump(res.inserted, spec.table)
        if (spec.table === 'issue') {
          writtenIssues.push(String(row.id))
          insertedIssues.push(String(row.id))
        }
      }

      if (spec.table === 'project') {
        res.projectId = String(row.id)
        res.resultCode = String(row.code)
      }

      if (spec.table === 'spec') {
        // `spec_key_uq` genel benzersizdir (`spec-0001`, genel sayaç `*`/spec): yeni projede her zaman, birleştirmede yerelde çakışırsa yeniden numaralanır;
        // aksi halde sayaç gelen en büyük numaranın üstüne çekilir.
        const m = /^spec-(\d+)$/.exec(String(row.key))
        const clash = await db.get('SELECT 1 FROM spec WHERE key = ? AND id <> ?', [row.key, row.id]) !== undefined
        if (isNew || clash || !m) {
          const n = await nextCounterAsync(db, '*', 'spec')
          const nk = `spec-${String(n).padStart(4, '0')}`
          if (!isNew && clash) res.conflicts.push(`${String(row.key)} bu kurulumda başka bir spec'te kullanılıyor; ${nk} olarak eklendi.`)
          row.key = nk
        } else {
          await raiseCounterAsync(db, '*', 'spec', Number(m[1]) + 1)
        }
      }

      if (spec.table === 'signature') {
        await insertSignature(env, h, spec, row, raw, sigHash, bump, res, isNew)
        continue
      }

      if (isNew) {
        await insert()
        continue
      }

      // birleştirme
      const where = ident.map((c) => `${q(c)} = ?`).join(' AND ')
      const local = await db.get(`SELECT * FROM ${q(spec.table)} WHERE ${where}`, [...ident.map((c) => row[c])]) as Row | undefined
      if (!local) {
        await insert()
        continue
      }
      if (spec.table === 'project') res.projectId = String(local.id)
      if (spec.table === 'project_counter') {
        // Sayaç: iki tarafın büyüğü (anahtar çakışmasını önler).
        if (Number(row.next) > Number(local.next)) {
          await raiseCounterAsync(db, String(row.project_id), String(row.kind), row.next as number)
          bump(res.updated, spec.table)
        } else res.same++
        continue
      }
      if (spec.table === 'issue' || spec.mutable) {
        const ownerCol = spec.table === 'project' ? null : 'project_id' in local ? 'project_id' : null
        if (ownerCol && local[ownerCol] !== row[ownerCol] && !(local[ownerCol] === null && row[ownerCol] === null)) throw new TransferError('id_collision', `${spec.table}: kimlik başka bir projede kullanılıyor; "yeni proje" seçin.`)
      }
      const skip = new Set(['version', 'spec_signature_source', ...(spec.autoSeq ? [spec.autoSeq] : []), ...(spec.renumber ? [spec.renumber] : [])])
      if (stable(local, skip) === stable(row, skip)) {
        res.same++
        continue
      }
      if (spec.mutable && typeof row.updated_at === 'string' && typeof local.updated_at === 'string' && row.updated_at > local.updated_at) {
        const set = insertCols.filter((c) => !ident.includes(c) && c !== 'version' && c !== 'spec_signature_source')
        needBytes(spec.table, row)
        await db.run(`UPDATE ${q(spec.table)} SET ${[...set.map((c) => `${q(c)} = ?`), ...(cols.includes('version') ? ['"version" = "version" + 1'] : [])].join(', ')} WHERE ${where}`, [...set.map((c) => row[c]), ...ident.map((c) => row[c])])
        bump(res.updated, spec.table)
        if (spec.table === 'issue') writtenIssues.push(String(row.id))
      } else {
        res.keptLocal++
      }
    }
  }
  for (const id of rejected) await db.run("UPDATE spec SET status = 'rejected' WHERE id = ?", [id])
  if (fresh) {
    const back = await db.run("UPDATE project SET spec_signature_source = 'tabtab' WHERE id = ? AND spec_signature_source = 'git'", [res.projectId])
    if (back.changes !== 1) throw new TransferError('integrity', 'Projenin imza kaynağı geri çevrilemedi; aktarım geri alındı.')
  } else if (projectRow) {
    // REQ-10: `implements` bağı işten sonra yazılır; yerel `tabtab` projede eklenen işlerin başlama kuralı bağlarla birlikte yeniden denetlenir
    // (değeri değiştirmeyen güncelleme başlama tetikleyicisini çalıştırır).
    await db.run(
      `UPDATE issue SET status = status WHERE id IN ${inList('?')} AND EXISTS (SELECT 1 FROM project p WHERE p.id = ? AND p.spec_signature_source = 'tabtab')`,
      [JSON.stringify(insertedIssues), res.projectId],
    )
  }
  const unsigned = await db.get(
    `SELECT COUNT(*) c FROM issue i WHERE i.id IN ${inList('?')} AND i.status IN ('todo','doing','review','done') AND EXISTS (
      SELECT 1 FROM spec s WHERE s.status <> 'signed' AND (s.id = i.spec_ref OR EXISTS (SELECT 1 FROM record_link l WHERE l.from_type = 'spec' AND l.from_id = s.id AND l.to_type = 'issue' AND l.to_id = i.id AND l.kind = 'implements')))`,
    [JSON.stringify(writtenIssues)],
  ) as { c: number }
  return {
    ...res,
    signatureAudit: { bundleSignatureSource: projectRow ? String(projectRow.spec_signature_source ?? 'tabtab') : null, startedUnsignedIssues: Number(unsigned.c) },
  }
}

async function insertSignature(env: ApplyEnv, h: BundleHandle, spec: TableSpec, row: Row, raw: Row, sigHash: Map<string, string>, bump: (m: Record<string, number>, t: string) => void, res: { inserted: Record<string, number>; keptLocal: number; same: number }, isNew: boolean): Promise<void> {
  const db = env.db
  const specId = String(row.spec_id)
  const vn = Number(row.version_n)
  // Gövde özeti: imza, aynı spec sürümünün özetine bağlı kalmalı.
  const want = sigHash.get(`${String(raw.spec_id)}:${vn}`) ?? (await db.get('SELECT body_hash FROM spec_version WHERE spec_id = ? AND n = ?', [specId, vn]) as { body_hash: string } | undefined)?.body_hash
  if (want !== row.body_hash) throw new TransferError('integrity', 'Bir imzanın gövde özeti spec sürümüyle tutmuyor; paket reddedildi.')
  if (!isNew && await db.get('SELECT 1 FROM signature WHERE id = ?', [row.id]) !== undefined) {
    res.same++
    return
  }
  const active = row.revoked_at === null || row.revoked_at === undefined
  if (active && await db.get('SELECT 1 FROM signature WHERE spec_id = ? AND version_n = ? AND revoked_at IS NULL', [specId, vn]) !== undefined) {
    res.keptLocal++
    return
  }
  const now = env.nowIso()
  const credId = String(row.credential_id)
  if (credId === 'session') {
    await db.run("INSERT INTO webauthn_credential (id, public_key, sign_count, label, created_at, revoked_at) VALUES ('session', ?, 0, 'Oturum imzası', ?, ?) ON CONFLICT (id) DO NOTHING", [Buffer.alloc(0), now, now])
  } else {
    // Yalnız açık anahtar gelir; iptalli (etkin passkey sayımına girmez) ve imza doğrulamasına yeter.
    await db.run('INSERT INTO webauthn_credential (id, public_key, sign_count, transports, aaguid, label, created_at, revoked_at) VALUES (?, ?, 0, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING', [credId, row._cred_public_key ?? Buffer.alloc(0), row._cred_transports ?? null, row._cred_aaguid ?? null, row._cred_label ?? 'İçe aktarılan passkey', row._cred_created_at ?? now, now])
  }
  // İçe aktarılmışın zinciri korunur: özgün kaynak, ilk imzalandığı örnektir.
  let from: Record<string, unknown> | null = null
  if (raw.imported === 1 && typeof raw.imported_from === 'string') {
    try {
      from = JSON.parse(raw.imported_from) as Record<string, unknown>
    } catch {
      from = null
    }
  }
  const importedFrom = from ?? { instanceId: h.manifest.sourceInstanceId, specId: String(raw.spec_id), signatureId: String(raw.id), at: String(row.at), bundleHash: h.manifestHash }
  const cols = await tableCols(db, 'signature')
  const insertCols = Object.keys(row).filter((c) => cols.includes(c) && c !== 'imported' && c !== 'imported_from')
  const cur = (await db.get('SELECT current_version FROM spec WHERE id = ?', [specId]) as { current_version: number }).current_version
  // `signature_current_only`: geçmiş sürümlerin imzası için güncel sürüm geçici olarak o sürüme çekilir (aynı işlemde geri alınır).
  if (cur !== vn) await db.run('UPDATE spec SET current_version = ? WHERE id = ?', [vn, specId])
  await db.run(`INSERT INTO signature (${[...insertCols, 'imported', 'imported_from'].map(q).join(', ')}) VALUES (${[...insertCols, 'imported', 'imported_from'].map(() => '?').join(', ')})`, [...insertCols.map((c) => row[c]), 1, JSON.stringify(importedFrom)])
  // Geri yazım yalnız başarı yolunda: hata bütün grubu geri alır, ilk hata ve metni korunur.
  if (cur !== vn) await db.run('UPDATE spec SET current_version = ? WHERE id = ?', [cur, specId])
  bump(res.inserted, spec.table)
}

export async function applyBundle(env: ApplyEnv, h: BundleHandle, groups: Group[], mappings: Map<string, Mapping>, opts: ApplyOptions): Promise<GroupResult[]> {
  const results: GroupResult[] = []
  const todo = groups.filter((g) => mappings.get(g.id)!.action !== 'skip')
  let done = 0
  for (const g of groups) {
    const m = mappings.get(g.id)!
    const base = { id: g.id, code: g.code, action: m.action }
    if (m.action === 'skip') {
      results.push({ ...base, projectId: null, resultCode: null, inserted: {}, updated: {}, keptLocal: 0, same: 0, conflicts: [], files: { written: 0, reused: 0, missing: 0 }, status: 'skipped' })
      continue
    }
    env.onProgress?.(done, todo.length, `${g.code ?? 'Proje dışı kayıtlar'} aktarılıyor`)
    const created = new Set<string>()
    let applied = false
    const db = env.db
    // Grubun tüm özetleri (tekrarsız) `has` denetiminden ÖNCE tutulur, COMMIT/ROLLBACK ve silme kararından sonra bırakılır.
    const held = [...new Set((g.rows.get('file') ?? []).map((r) => String(r.sha256)))]
    for (const sha of held) env.store.hold(sha)
    const fileJobs: FileJob[] = (g.rows.get('file') ?? []).map((r) => ({ sha: String(r.sha256), name: String(r.name), mime: String(r.mime), size: Number(r.size) }))
    let files = { written: 0, reused: 0, missing: 0 }
    try {
      files = await writeBlobs(env, h, fileJobs, created, opts.dryRun)
      // Dosyalar işlemden önce yazıldı: sıra beklemesi uzun sınıftadır.
      let row: GroupResult | undefined
      try {
        await db.tx(
          async () => {
            // Kod ve arşiv koşulu yazma işleminde yeniden okunur.
            if (m.action === 'new' && (await codeTaken(db, m.newCode!))) throw new TransferError('code_taken', `${m.newCode!} kodu kullanımda.`)
            const local = m.action === 'merge' && g.id !== INSTANCE_GROUP ? g.id : null
            if (await isProjectArchivedAsync(db, local)) throw new TransferError('project_archived', `${g.code ?? g.id}: yerel proje arşivli; önce arşivden çıkarın.`)
            const { signatureAudit, ...r } = await applyGroupRows(env, h, g, m, opts.dryRun)
            const isInst = g.id === INSTANCE_GROUP
            await env.audit.appendAsync({
              principal: env.principal,
              via: env.via,
              action: 'importBundle',
              recordType: isInst ? 'instance' : 'project',
              recordId: isInst ? 'import' : (r.projectId ?? g.id),
              requestId: env.requestId,
              summary: isInst ? 'Taşıma paketi içe aktarıldı (proje dışı kayıtlar)' : `${r.resultCode ?? g.code}: taşıma paketi içe aktarıldı (${m.action === 'new' ? 'yeni proje' : 'birleştirme'})`,
              payload: {
                manifestHash: h.manifestHash,
                sourceInstanceId: h.manifest.sourceInstanceId,
                sourceAppVersion: h.manifest.appVersion,
                sourceProjectId: isInst ? null : g.id,
                sourceCode: g.code,
                mode: m.action,
                inserted: sumOf(r.inserted),
                updated: sumOf(r.updated),
                keptLocal: r.keptLocal,
                conflicts: r.conflicts.length,
                sourceAuditEvents: h.manifest.audit.events,
                sourceAuditSha256: h.manifest.entries['audit/events.jsonl']?.sha256 ?? null,
                ...signatureAudit,
                dryRun: opts.dryRun,
              },
            })
            row = { ...base, ...r, files, status: opts.dryRun ? 'dry_run' : 'applied' }
            if (!opts.dryRun) return
            // Ertelenmiş yabancı anahtar denetimi COMMIT'te yapılır; kuru çalıştırmada burada elle yapılır.
            if ((await foreignKeyViolations(db)).length > 0) throw new TransferError('integrity', 'Kayıtlar arası bağ tutarsız (eksik ebeveyn).')
            throw new DryRunRollback()
          },
          { deferForeignKeys: true, cls: 'guvenlik' },
        )
        applied = true
      } catch (e) {
        if (!(e instanceof DryRunRollback)) throw e
      }
      results.push(row!)
    } catch (e) {
      if (e instanceof TransferError && (e.code === 'merge_confirmation_required' || e.code === 'invalid_mapping')) throw e
      const msg = e instanceof Error ? e.message : String(e)
      results.push({ ...base, projectId: null, resultCode: null, inserted: {}, updated: {}, keptLocal: 0, same: 0, conflicts: [], files, status: 'failed', error: friendlyError(e, msg) })
    }
    finally {
      // Bırakma ve silme kararı eşzamanlı (FileStore.release): yalnız BU grubun yarattığı, sayacı 0, satırı/logosu olmayan bayt silinir.
      for (const sha of held) await env.store.releaseAsync(db, sha, { created: !applied && created.has(sha), isUsed: (s) => hasFileRow(db, s) })
    }
    done++
  }
  env.onProgress?.(todo.length, todo.length, 'Tamamlandı')
  return results
}

async function hasFileRow(db: AsyncDb, sha: string): Promise<boolean> {
  return await db.get('SELECT 1 AS x FROM file WHERE sha256 = ? UNION ALL SELECT 1 FROM project WHERE logo_sha = ? LIMIT 1', [sha, sha]) !== undefined
}

const sumOf = (m: Record<string, number>): number => Object.values(m).reduce((a, b) => a + b, 0)

function friendlyError(e: unknown, msg: string): string {
  if (e instanceof TransferError) return e.message
  if (/spec_unsigned/.test(msg)) return 'Bir iş imzasız bir spec\'e bağlı olduğu için başlangıç durumunda eklenemedi (spec_unsigned).'
  const c = constraintError(e)
  if (c?.kind === 'unique' || c?.kind === 'pk') return `Benzersizlik çakışması: ${c.target ?? msg}. "Yeni proje" olarak aktarmayı deneyin.`
  if (c?.kind === 'fk') return 'Kayıtlar arası bağ tutarsız (eksik ebeveyn); paket eksik ya da başka projelere bağımlı olabilir.'
  return msg.slice(0, 300)
}
