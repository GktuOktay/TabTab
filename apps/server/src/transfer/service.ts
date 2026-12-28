import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import type { Logger } from 'pino'
import type { Clock, IdGen, Principal } from '@tabtab/domain'
import type { AuditService } from '../audit/service.js'
import type { Config } from '../config.js'
import { asyncOf, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import type { FileStore } from '../files/store.js'
import { buildBundle, type ExportProgress } from './exporter.js'
import { analyze, applyBundle, INSTANCE_GROUP, loadRows, openBundle, partition, validateMappings, verifyBundle, type Analysis, type ApplyOptions, type BundleHandle, type GroupResult, type Mapping } from './importer.js'
import { instanceId, TransferError, type Manifest, type SchemaUpgrader } from './bundle.js'
import { encryptFile } from './seal.js'

// Taşıma işleri (spec-0008 §5): dışa aktarma ve içe aktarma uygulaması arka planda (süreç içi) çalışır; ilerleme SSE ile akar.
// Çıktı/yüklenen dosyalar `transferDir` altında geçicidir ve 1 saat sonra silinir. İndirme bağlantısı tek kullanımlıktır.

export const TRANSFER_TTL_MS = 60 * 60 * 1000
export const MIN_PASSPHRASE = 8

export interface JobProgress {
  phase: string
  done: number
  total: number
  message: string
}

export interface ExportResult {
  fileName: string
  bytes: number
  encrypted: boolean
  downloadPath: string
  projects: Array<{ code: string; title: string }>
  counts: Record<string, number>
  files: { count: number; bytes: number; missing: number }
}

export interface Job {
  id: string
  kind: 'export' | 'import'
  state: 'running' | 'done' | 'failed'
  progress: JobProgress
  createdAt: string
  expiresAt: string
  result?: ExportResult | { dryRun: boolean; groups: GroupResult[] }
  error?: { code: string; message: string }
}

interface ExportFile {
  path: string
  token: string
  fileName: string
  consumed: boolean
  timer: NodeJS.Timeout
}

interface ImportSession {
  id: string
  uploadPath: string
  handle: BundleHandle
  analysis: Analysis
  expiresAt: number
  timer: NodeJS.Timeout
  applying: boolean
}

export interface TransferDeps {
  db: Db
  config: Config
  clock: Clock
  ids: IdGen
  audit: AuditService
  store: FileStore
  logger: Logger
  upgraders?: readonly SchemaUpgrader[]
}

export interface ExportInput {
  /** Proje kimlikleri ya da kodları; `all` = tüm örnek. */
  projects: string[] | 'all'
  passphrase?: string | undefined
  unencrypted?: boolean | undefined
}

export interface ActorCtx {
  principal: Principal
  via: 'rest' | 'cli'
  requestId: string | null
}

type Listener = (j: Job) => void

export class TransferService {
  private readonly jobs = new Map<string, Job>()
  private readonly listeners = new Map<string, Set<Listener>>()
  private readonly exportFiles = new Map<string, ExportFile>()
  private readonly imports = new Map<string, ImportSession>()
  private readonly importJobs = new Map<string, string>()
  private busy = false

  constructor(private readonly d: TransferDeps) {
    this.sweepDisk()
  }

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  get dir(): string {
    mkdirSync(this.d.config.transferDir, { recursive: true, mode: 0o700 })
    return this.d.config.transferDir
  }

  instanceId(): Promise<string> {
    return instanceId(this.d.db, () => this.d.clock.nowIso())
  }

  /** Önceki süreçten kalan geçici dosyalar (1 saatten eski) silinir. */
  private sweepDisk(): void {
    try {
      const dir = this.d.config.transferDir
      for (const f of readdirSync(dir)) {
        const p = `${dir}/${f}`
        if (Date.now() - statSync(p).mtimeMs > TRANSFER_TTL_MS) rmSync(p, { force: true })
      }
    } catch {
      /* dizin yok: yapacak şey yok */
    }
  }

  /* ---------- iş durumu ---------- */

  job(id: string): Job {
    const j = this.jobs.get(id)
    if (!j) throw new TransferError('not_found', 'İş bulunamadı ya da süresi doldu.')
    return j
  }

  subscribe(id: string, fn: Listener): () => void {
    const set = this.listeners.get(id) ?? new Set<Listener>()
    set.add(fn)
    this.listeners.set(id, set)
    return () => set.delete(fn)
  }

  private publish(j: Job): void {
    for (const fn of this.listeners.get(j.id) ?? []) fn(j)
  }

  private newJob(kind: Job['kind']): Job {
    const nowIso = this.d.clock.nowIso()
    const j: Job = { id: this.d.ids.next(), kind, state: 'running', progress: { phase: 'collect', done: 0, total: 1, message: 'Başlıyor' }, createdAt: nowIso, expiresAt: new Date(Date.parse(nowIso) + TRANSFER_TTL_MS).toISOString() }
    this.jobs.set(j.id, j)
    const t = setTimeout(() => {
      this.jobs.delete(j.id)
      this.listeners.delete(j.id)
    }, TRANSFER_TTL_MS)
    t.unref()
    return j
  }

  private progress(j: Job, p: Partial<JobProgress>): void {
    j.progress = { ...j.progress, ...p }
    this.publish(j)
  }

  private finish(j: Job, f: (j: Job) => void): void {
    f(j)
    this.publish(j)
    this.listeners.delete(j.id)
  }

  /* ---------- dışa aktarma ---------- */

  async resolveProjects(refs: string[] | 'all'): Promise<string[] | 'all'> {
    if (refs === 'all') return 'all'
    const out: string[] = []
    for (const r of refs) {
      const row = await this.db.get('SELECT id FROM project WHERE id = ? OR code = ?', [r, r]) as { id: string } | undefined
      if (!row) throw new TransferError('not_found', `Proje bulunamadı: ${r}`)
      if (!out.includes(row.id)) out.push(row.id)
    }
    return out
  }

  async startExport(input: ExportInput, actor: ActorCtx): Promise<Job> {
    const pass = input.passphrase
    if (pass === undefined && input.unencrypted !== true) throw new TransferError('passphrase_required', 'Paket varsayılan olarak şifrelenir: parola verin ya da şifresiz dışa aktarmayı açıkça seçin.')
    if (pass !== undefined && pass.length < MIN_PASSPHRASE) throw new TransferError('passphrase_required', `Parola en az ${MIN_PASSPHRASE} karakter olmalı.`)
    const ids = await this.resolveProjects(input.projects)
    const j = this.newJob('export')
    this.runExport(j, ids, pass, actor).catch((e: unknown) => this.d.logger.error({ err: e }, 'export failed'))
    return j
  }

  /** Süreç içi (CLI) kullanım: iş açmadan, dosyaya yazar. */
  async exportToFile(ids: string[] | 'all', outPath: string, passphrase: string | undefined, actor: ActorCtx, onProgress?: (p: ExportProgress) => void): Promise<{ manifest: Manifest; bytes: number; encrypted: boolean }> {
    const plain = passphrase ? `${outPath}.plain-${randomBytes(4).toString('hex')}` : outPath
    try {
      const manifest = await buildBundle({ db: this.d.db, store: this.d.store, appVersion: this.d.config.version, nowIso: () => this.d.clock.nowIso(), projectIds: ids, outPath: plain, ...(onProgress ? { onProgress } : {}) })
      if (passphrase) await encryptFile(plain, outPath, passphrase)
      const bytes = (await stat(outPath)).size
      await this.auditExport(manifest, bytes, passphrase !== undefined, actor)
      return { manifest, bytes, encrypted: passphrase !== undefined }
    } finally {
      if (passphrase) await rm(plain, { force: true })
    }
  }

  private async auditExport(m: Manifest, bytes: number, encrypted: boolean, actor: ActorCtx): Promise<void> {
    const one = m.scope === 'projects' && m.projects.length === 1
    // Paket dosyası yazıldı: denetim kaydı sırada uzun bekler.
    await this.db.tx(async () => {
      await this.d.audit.appendAsync({
        principal: actor.principal,
        via: actor.via,
        action: 'exportBundle',
        recordType: one ? 'project' : 'instance',
        recordId: one ? m.projects[0]!.id : 'export',
        requestId: actor.requestId,
        summary: m.scope === 'all' ? `Tüm örnek dışa aktarıldı (${m.projects.length} proje)` : `${m.projects.map((p) => p.code).join(', ')} dışa aktarıldı`,
        payload: { scope: m.scope, projects: m.projects.map((p) => p.code), encrypted, bytes, files: m.files.count, schemaLevel: m.schemaLevel },
      })
    }, { cls: 'guvenlik' })
  }

  private async runExport(j: Job, ids: string[] | 'all', passphrase: string | undefined, actor: ActorCtx): Promise<void> {
    const id = j.id
    const final = `${this.dir}/exp-${id}.tabtab`
    const plain = passphrase ? `${final}.plain` : final
    try {
      const manifest = await buildBundle({
        db: this.d.db,
        store: this.d.store,
        appVersion: this.d.config.version,
        nowIso: () => this.d.clock.nowIso(),
        projectIds: ids,
        outPath: plain,
        onProgress: (p) => this.progress(j, { phase: p.phase, done: p.done, total: p.total, message: p.message }),
      })
      if (passphrase) {
        this.progress(j, { phase: 'seal', done: 0, total: 1, message: 'Şifreleniyor' })
        await encryptFile(plain, final, passphrase)
        await rm(plain, { force: true })
      }
      const bytes = (await stat(final)).size
      await this.auditExport(manifest, bytes, passphrase !== undefined, actor)
      const token = randomBytes(24).toString('hex')
      const stamp = this.d.clock.nowIso().slice(0, 10).replace(/-/g, '')
      const label = manifest.scope === 'all' ? 'tum' : manifest.projects.length === 1 ? manifest.projects[0]!.code : `${manifest.projects.length}-proje`
      const fileName = `tabtab-${label}-${stamp}.tabtab`
      const timer = setTimeout(() => this.dropExportFile(id), TRANSFER_TTL_MS)
      timer.unref()
      this.exportFiles.set(id, { path: final, token, fileName, consumed: false, timer })
      this.finish(j, (x) => {
        x.state = 'done'
        x.progress = { phase: 'done', done: 1, total: 1, message: 'Hazır' }
        x.result = { fileName, bytes, encrypted: passphrase !== undefined, downloadPath: `/api/v1/exports/${id}/download?t=${token}`, projects: manifest.projects.map((p) => ({ code: p.code, title: p.title })), counts: manifest.counts, files: { count: manifest.files.count, bytes: manifest.files.bytes, missing: manifest.files.missing.length } }
      })
    } catch (e) {
      await rm(plain, { force: true })
      await rm(final, { force: true });
      this.d.logger.error({ err: e }, 'export failed')
      this.finish(j, (x) => {
        x.state = 'failed'
        x.error = { code: e instanceof TransferError ? e.code : 'export_failed', message: e instanceof Error ? e.message : 'Dışa aktarma başarısız.' }
      })
    }
  }

  private dropExportFile(id: string): void {
    const f = this.exportFiles.get(id)
    if (!f) return
    clearTimeout(f.timer)
    rmSync(f.path, { force: true })
    this.exportFiles.delete(id)
  }

  /** Tek kullanımlık indirme: belirteç eşleşirse dosya yolunu verir ve bağlantıyı tüketir; akış bitince dosya silinir. */
  takeDownload(id: string, token: string): { path: string; fileName: string; done: () => void } {
    const f = this.exportFiles.get(id)
    if (!f || f.consumed) throw new TransferError('expired', 'İndirme bağlantısı kullanıldı ya da süresi doldu.')
    if (token.length !== f.token.length || !timingSafe(token, f.token)) throw new TransferError('expired', 'İndirme bağlantısı geçersiz.')
    f.consumed = true
    return { path: f.path, fileName: f.fileName, done: () => this.dropExportFile(id) }
  }

  /* ---------- içe aktarma ---------- */

  /** Yüklenen dosyayı (zaten diske yazılmış) açar, doğrular ve analiz eder (kuru çalıştırma: veritabanına dokunmaz). */
  async prepareImport(uploadPath: string, passphrase: string | undefined, onProgress?: (done: number, total: number) => void): Promise<ImportSession> {
    let handle: BundleHandle | null = null
    try {
      handle = await openBundle(uploadPath, { passphrase, tmpDir: this.dir, ...(this.d.upgraders ? { upgraders: this.d.upgraders } : {}) })
      await verifyBundle(handle, onProgress)
      const rows = await loadRows(handle, this.d.upgraders)
      const groups = partition(rows, handle.manifest)
      const analysis = await analyze(this.d.db, handle, groups, await this.instanceId())
      const id = this.d.ids.next()
      const t = setTimeout(() => {
        this.dropImport(id).catch((e: unknown) => this.d.logger.error({ err: e }, 'import session cleanup failed'))
      }, TRANSFER_TTL_MS)
      t.unref()
      const s: ImportSession = { id, uploadPath, handle, analysis, expiresAt: Date.parse(this.d.clock.nowIso()) + TRANSFER_TTL_MS, timer: t, applying: false }
      this.imports.set(id, s)
      return s
    } catch (e) {
      await handle?.cleanup()
      await rm(uploadPath, { force: true })
      throw e
    }
  }

  importSession(id: string): ImportSession {
    const s = this.imports.get(id)
    if (!s) throw new TransferError('not_found', 'İçe aktarma oturumu bulunamadı ya da süresi doldu.')
    return s
  }

  async dropImport(id: string): Promise<void> {
    const s = this.imports.get(id)
    if (!s) return
    clearTimeout(s.timer)
    this.imports.delete(id)
    await s.handle.cleanup()
    await rm(s.uploadPath, { force: true })
  }

  /** İçe aktarma oturumunun son uygulama işi (oturum silinse de iş 1 saat okunur). */
  importJob(importId: string): Job {
    const jid = this.importJobs.get(importId)
    if (!jid) throw new TransferError('not_found', 'Bu içe aktarma için henüz uygulama işi yok.')
    return this.job(jid)
  }

  /** Uygular (arka plan işi). Kuru çalıştırma oturumu açık bırakır; gerçek uygulama sonunda oturum silinir. */
  async startApply(importId: string, mappings: Mapping[], opts: ApplyOptions, actor: ActorCtx): Promise<Job> {
    const s = this.importSession(importId)
    if (this.busy || s.applying) throw new TransferError('busy', 'Başka bir içe aktarma sürüyor.')
    // Eşleme doğrulaması eşzamanlıdır: hata HTTP yanıtına gider, iş hiç başlamaz.
    // İkisi de `await`'ten önce atanır; doğrulama düşerse geri alınır.
    this.busy = true
    s.applying = true
    let mapped: Map<string, Mapping>
    try {
      mapped = await validateMappings(this.d.db, mappings, s.analysis, opts)
    } catch (e) {
      this.busy = false
      s.applying = false
      throw e
    }
    const j = this.newJob('import')
    this.importJobs.set(importId, j.id)
    this.runApply(j, s, mapped, opts, actor).catch((e: unknown) => this.d.logger.error({ err: e }, 'import failed'))
    return j
  }

  async applyNow(s: ImportSession, mappings: Mapping[], opts: ApplyOptions, actor: ActorCtx, onProgress?: (done: number, total: number, msg: string) => void): Promise<GroupResult[]> {
    const mapped = await validateMappings(this.d.db, mappings, s.analysis, opts)
    const rows = await loadRows(s.handle, this.d.upgraders)
    const groups = partition(rows, s.handle.manifest)
    return applyBundle(
      { db: this.d.db, audit: this.d.audit, ids: this.d.ids, store: this.d.store, nowIso: () => this.d.clock.nowIso(), principal: actor.principal, via: actor.via, requestId: actor.requestId, localInstanceId: await this.instanceId(), ...(onProgress ? { onProgress } : {}) },
      s.handle,
      groups,
      mapped,
      opts,
    )
  }

  private async runApply(j: Job, s: ImportSession, mapped: Map<string, Mapping>, opts: ApplyOptions, actor: ActorCtx): Promise<void> {
    try {
      const rows = await loadRows(s.handle, this.d.upgraders)
      const groups = partition(rows, s.handle.manifest)
      const res = await applyBundle(
        { db: this.d.db, audit: this.d.audit, ids: this.d.ids, store: this.d.store, nowIso: () => this.d.clock.nowIso(), principal: actor.principal, via: actor.via, requestId: actor.requestId, localInstanceId: await this.instanceId(), onProgress: (done, total, message) => this.progress(j, { phase: 'apply', done, total, message }) },
        s.handle,
        groups,
        mapped,
        opts,
      )
      this.finish(j, (x) => {
        x.state = 'done'
        x.progress = { phase: 'done', done: 1, total: 1, message: opts.dryRun ? 'Kuru çalıştırma bitti' : 'Tamamlandı' }
        x.result = { dryRun: opts.dryRun, groups: res }
      })
      if (!opts.dryRun) await this.dropImport(s.id)
    } catch (e) {
      this.d.logger.error({ err: e }, 'import failed')
      this.finish(j, (x) => {
        x.state = 'failed'
        x.error = { code: e instanceof TransferError ? e.code : 'import_failed', message: e instanceof Error ? e.message : 'İçe aktarma başarısız.' }
      })
    } finally {
      s.applying = false
      this.busy = false
    }
  }

  async close(): Promise<void> {
    for (const id of [...this.imports.keys()]) await this.dropImport(id)
    for (const id of [...this.exportFiles.keys()]) this.dropExportFile(id)
  }
}

import { timingSafeEqual } from 'node:crypto'
function timingSafe(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export { INSTANCE_GROUP }
