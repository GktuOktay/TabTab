import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { z } from 'zod'
import { SETUP_STEP_IDS, type ErrorCodeT, type SetupBackup, type SetupBackupTestResult, type SetupCheck, type SetupEnvironment, type SetupStatus, type SetupStep } from '@tabtab/api-contract'
import type { Clock as DomainClock, Principal } from '@tabtab/domain'
import type { AuditService } from '../audit/service.js'
import { DISABLED_HASH } from '../auth/password.js'
import { AgeCli, BackupToolError } from '../backup/age.js'
import { listFileShas, parseBackupName, type BackupKind } from '../backup/archive.js'
import { BackupService } from '../backup/service.js'
import type { Config } from '../config.js'
import { asyncOf, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { AppError } from '../http/problem.js'
import { evaluateProxyTrust } from '../http/proxy-guard.js'
import { workerExecutor, type JobExecutor } from '../jobs/worker.js'

// İlk kurulum sihirbazı (setup): adım durumu + sunucu tarafı yeniden doğrulama. Adım metinleri ve açıklamalar ön yüzdedir;
// sunucu yalnız durum, otomatik doğrulama ve denetim satırı tutar. Tek kullanıcılı sistemdir (CEO); çok kiracı yok.

type StepId = (typeof SETUP_STEP_IDS)[number]
type Env = z.infer<typeof SetupEnvironment>
type Check = z.infer<typeof SetupCheck>

interface StepDef {
  id: StepId
  required: boolean
  skippable: boolean
}

/**
 * Çekirdek kurulum yalnız süper admindir (+ isteğe bağlı yedek bilgisi + bitti). Gerisi "Sonraki adımlar" ekranındaki
 * isteğe bağlı sihirbazlardır; hiçbiri uygulamayı kilitlemez (proje yoksa da kurulum biter).
 */
export const STEP_DEFS: readonly StepDef[] = [
  { id: 'admin', required: true, skippable: false },
  { id: 'ortam', required: false, skippable: true },
  { id: 'yedek', required: false, skippable: true },
  { id: 'proje', required: false, skippable: true },
  { id: 'ajan', required: false, skippable: true },
  { id: 'bildirim', required: false, skippable: true },
  { id: 'aktarim', required: false, skippable: true },
  { id: 'penpot', required: false, skippable: true },
  { id: 'bitti', required: false, skippable: false },
]

const DATA_MAX = 4096
const AGE_CACHE_MS = 30_000

interface Row {
  step_id: StepId
  status: 'pending' | 'done' | 'skipped'
  data_json: string
  completed_at: string | null
}

export interface SetupDeps {
  db: Db
  config: Config
  clock: DomainClock
  audit: AuditService
  /** Test: ağır işi (VACUUM INTO) yürüten; varsayılan worker_threads. */
  exec?: JobExecutor
}

const conflict = (code: ErrorCodeT, detail: string): AppError => new AppError(409, code, 'Conflict', detail)

/** Kaynakta ya da derlenmiş çıktıda modül var mı (paralel geliştirilen aktarıcı için koruma). */
function moduleExists(rel: string): boolean {
  return ['.js', '.ts', '/index.js', '/index.ts'].some((ext) => existsSync(new URL(`../${rel}${ext}`, import.meta.url)))
}

function writable(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true })
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

export class SetupService {
  private age: { at: number; ok: boolean } | null = null

  constructor(private readonly d: SetupDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get production(): boolean {
    return this.d.config.env === 'production'
  }

  private get backupDir(): string | undefined {
    return this.d.config.backupDir
  }

  /** Kayıtlı (isteğe bağlı) passkey sayısı. */
  async credentialCount(): Promise<number> {
    return this.count('SELECT COUNT(*) AS c FROM webauthn_credential WHERE revoked_at IS NULL')
  }

  /** Süper admin (parola kullanıcısı) oluşturuldu mu (ADR-0008). */
  async adminExists(): Promise<boolean> {
    return (await this.db.get("SELECT 1 FROM ceo_user WHERE id = 'ceo' AND password_hash IS NOT NULL")) !== undefined
  }

  /** Süper admin oluşturulmadan önce kimliksiz erişim (yalnız durum ve ortam kontrolü okuması). */
  async preAdmin(): Promise<boolean> {
    return !(await this.adminExists())
  }

  /** `POST /auth/setup-admin` başarıda `admin` adımını kapatır (denetim satırı admin oluşturma kaydıdır). */
  async markAdminDone(): Promise<void> {
    await this.db.tx(() => this.upsert('admin', 'done', null))
  }

  /* ---------- ortam kontrolü ---------- */

  environment(): Env {
    const c = this.d.config
    const prod = this.production
    const sev = (ok: boolean, strict: boolean): Check['status'] => (ok ? 'ok' : strict ? 'fail' : 'warn')
    const checks: Check[] = []
    const proxy = evaluateProxyTrust(c)
    checks.push({ id: 'proxy', status: sev(proxy === 'ok', prod), code: proxy })
    const https = c.origin.startsWith('https://')
    const host = new URL(c.origin).hostname
    // ADR-0008: yalnız yerel kullanımda (localhost/127.x) düz http kabul edilir: uyarı, hata değil. LAN'da http hâlâ hata (üretimde).
    const local = host === 'localhost' || host === '[::1]' || /^127\./.test(host)
    checks.push({ id: 'tls', status: https ? 'ok' : local ? 'warn' : sev(false, prod), code: https ? 'ok' : local ? 'origin_local_http' : 'origin_not_https' })
    // Passkey isteğe bağlı: rp.id uyuşmazlığı yalnız passkey'leri etkiler, uyarıdır.
    const rpOk = host === c.rpId || host.endsWith(`.${c.rpId}`)
    checks.push({ id: 'rpid', status: rpOk ? 'ok' : 'warn', code: rpOk ? 'ok' : 'rpid_mismatch' })
    const probe = join(c.dataDir, `.setup-check-${process.pid}-${Date.now()}`)
    let dataOk = false
    try {
      writeFileSync(probe, 'x')
      unlinkSync(probe)
      dataOk = true
    } catch {
      /* yazılamıyor */
    }
    checks.push({ id: 'data', status: dataOk ? 'ok' : 'fail', code: dataOk ? 'ok' : 'data_not_writable' })
    const bd = this.backupDir
    checks.push(bd === undefined ? { id: 'backups', status: sev(false, prod), code: 'backup_dir_missing' } : { id: 'backups', status: writable(bd) ? 'ok' : 'fail', code: writable(bd) ? 'ok' : 'backup_dir_not_writable' })
    const sp = c.anchorSpoolDir
    checks.push(sp === undefined ? { id: 'anchors', status: sev(false, prod), code: 'anchor_spool_missing' } : { id: 'anchors', status: writable(sp) ? 'ok' : 'fail', code: writable(sp) ? 'ok' : 'anchor_spool_not_writable' })
    return { ok: checks.every((k) => k.status !== 'fail'), production: prod, origin: c.origin, rpId: c.rpId, checks }
  }

  /* ---------- yedekleme ---------- */

  private async ageAvailable(): Promise<boolean> {
    const now = Date.now()
    if (this.age && now - this.age.at < AGE_CACHE_MS) return this.age.ok
    const ok = await new AgeCli({ bin: this.d.config.ageBin, recipientsFile: this.d.config.backupRecipients }).available()
    this.age = { at: now, ok }
    return ok
  }

  private recipientPresent(): boolean {
    try {
      return readFileSync(this.d.config.backupRecipients, 'utf8').split('\n').some((l) => l.trim().startsWith('age1'))
    } catch {
      return false
    }
  }

  /** Yedek dizinindeki tanınan dosyalar; en yeni gün başta değil, sıralı (gün, sonra yazılma zamanı). */
  private backupEntries(dir: string | undefined): Array<{ name: string; day: string; kind: BackupKind; mtime: number; size: number }> {
    if (dir === undefined || !existsSync(dir)) return []
    const out: Array<{ name: string; day: string; kind: BackupKind; mtime: number; size: number }> = []
    for (const name of readdirSync(dir)) {
      const p = parseBackupName(name)
      if (!p) continue
      try {
        const st = statSync(join(dir, name))
        if (st.isFile()) out.push({ name, day: p.day, kind: p.kind, mtime: st.mtimeMs, size: st.size })
      } catch {
        /* yarışta silinmiş */
      }
    }
    return out.sort((a, b) => (a.day === b.day ? a.mtime - b.mtime || (a.name < b.name ? -1 : 1) : a.day < b.day ? -1 : 1))
  }

  /**
   * En son yedek ÇALIŞMASININ dosyası: her çalışma bir `daily` yazar; haftalık/aylık yalnız kopyadır ve eksik bir çalışmada bile o günün
   * `full`'ından tazelenir, bu yüzden aynı günde `daily` önceliklidir. Yeni `full` aynı günün öbür türlerini sildiği için zaman eşitse
   * `full` olmayan daha yenidir.
   */
  private lastRun(files: ReturnType<SetupService['backupEntries']>): ReturnType<SetupService['backupEntries']>[number] | undefined {
    const day = files.at(-1)?.day
    const today = files.filter((f) => f.day === day)
    const daily = today.filter((f) => f.name.startsWith('daily-'))
    return (daily.length > 0 ? daily : today).sort((a, b) => a.mtime - b.mtime || Number(a.kind !== 'full') - Number(b.kind !== 'full')).at(-1)
  }

  /** Son `backup` iş kaydının ayrıntısı, yalnız en yeni yedeği gösteriyorsa (konsoldan sonradan aynı adla yazılan yedeği göstermez). Ad/yol ve hata metni dışarı çıkmaz. */
  private async lastJobFor(newest: { name: string; mtime: number } | undefined): Promise<{ filesMissing: number; reason: string | null } | null> {
    if (newest === undefined) return null
    const { name } = newest
    const row = (await this.db.get("SELECT detail, finished_at FROM job_run WHERE job = 'backup' ORDER BY started_at DESC, id DESC LIMIT 1")) as { detail: string | null; finished_at: string | null } | undefined
    if (!row?.detail) return null
    const finished = Date.parse(row.finished_at ?? '')
    if (newest.mtime > finished + 1000) return null
    try {
      const d = JSON.parse(row.detail) as Record<string, unknown>
      const names = [d.file, d.weeklyFile, d.monthlyFile].filter((x): x is string => typeof x === 'string').map((x) => basename(x))
      if (!names.includes(name)) return null
      return { filesMissing: typeof d.filesMissing === 'number' && d.filesMissing >= 0 ? Math.floor(d.filesMissing) : 0, reason: typeof d.reason === 'string' ? d.reason : null }
    } catch {
      return null
    }
  }

  async backup(): Promise<z.infer<typeof SetupBackup>> {
    const dir = this.backupDir
    const dirWritable = dir !== undefined && writable(dir)
    const files = this.backupEntries(dir)
    const newest = this.lastRun(files)
    const fulls = files.filter((f) => f.kind === 'full')
    const job = await this.lastJobFor(newest)
    const reason = job?.reason
    const problem = reason === 'no_space' || reason === 'too_large' || reason === 'files_failed' ? reason : job !== null && job.filesMissing > 0 ? ('files_missing' as const) : null
    const recipientPresent = this.recipientPresent()
    const ageAvailable = await this.ageAvailable()
    const jobsEnabled = this.d.config.jobsEnabled
    return {
      dirConfigured: dir !== undefined,
      dirWritable,
      recipientPresent,
      ageAvailable,
      jobsEnabled,
      backupCount: files.length,
      lastBackup: newest?.name ?? null,
      lastKind: newest?.kind ?? null,
      lastFull: fulls.at(-1)?.name ?? null,
      fullCount: fulls.length,
      missingFiles: job === null ? null : job.filesMissing,
      problem,
      totalBytes: files.reduce((n, f) => n + f.size, 0),
      ok: dirWritable && recipientPresent && ageAvailable && (jobsEnabled || !this.production),
    }
  }

  /** Canlı veritabanında kayıtlı dosyalardan depoda düz dosya olarak bulunmayanların sayısı (yalnız varlık; içerik okunmaz). */
  private missingFileCount(): number {
    let n = 0
    for (const l of listFileShas(this.d.config.dbFile)) {
      try {
        if (!/^[0-9a-f]{64}$/.test(l.sha) || !lstatSync(join(this.d.config.filesDir, l.sha.slice(0, 2), l.sha)).isFile()) n++
      } catch {
        n++
      }
    }
    return n
  }

  /** Geçici dizine şifreli yedek alır, sonucu bildirir, dosyayı siler (gerçek yedek dizinine dokunmaz). */
  async testBackup(principal: Principal, requestId?: string): Promise<z.infer<typeof SetupBackupTestResult>> {
    const started = Date.now()
    let result: z.infer<typeof SetupBackupTestResult>
    if (!this.recipientPresent()) result = { ok: false, bytes: 0, ms: 0, code: 'recipient_missing' }
    else {
      const dir = mkdtempSync(join(tmpdir(), 'tabtab-setup-backup-'))
      try {
        const svc = new BackupService({ dbPath: this.d.config.dbFile, backupDir: dir, clock: { now: () => new Date(this.d.clock.nowIso()) }, encryptor: new AgeCli({ bin: this.d.config.ageBin, recipientsFile: this.d.config.backupRecipients }), exec: this.d.exec ?? workerExecutor })
        const r = await svc.run()
        // Test yedeği yalnız veritabanını şifreler (dosya deposu verilmez); dosyaların yerinde olduğu ayrıca denetlenir.
        const incomplete = this.missingFileCount() > 0
        result = { ok: !incomplete, bytes: r.bytes, ms: Date.now() - started, code: incomplete ? 'incomplete' : 'ok' }
      } catch (e) {
        result = { ok: false, bytes: 0, ms: Date.now() - started, code: e instanceof BackupToolError ? e.code : 'failed' }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
    await this.audit(principal, 'testBackup', 'backup', `Test yedeği: ${result.ok ? 'başarılı' : result.code}`, { ok: result.ok, code: result.code }, requestId)
    return result
  }

  /* ---------- durum ---------- */

  private async rows(): Promise<Map<StepId, Row>> {
    const all = (await this.db.all('SELECT step_id, status, data_json, completed_at FROM setup_state')) as Row[]
    return new Map(all.map((r) => [r.step_id, r]))
  }

  private async count(sql: string): Promise<number> {
    return ((await this.db.get(sql)) as { c: number }).c
  }

  private async verify(id: StepId, rows: Map<StepId, Row>): Promise<boolean | null> {
    switch (id) {
      case 'admin':
        return this.adminExists()
      case 'ortam':
        return this.environment().ok
      case 'yedek':
        return (await this.backup()).ok
      case 'proje':
        return (await this.count('SELECT COUNT(*) AS c FROM project')) > 0
      case 'ajan':
        return (await this.count('SELECT COUNT(*) AS c FROM agent_token WHERE last_used_at IS NOT NULL')) > 0
      case 'penpot': {
        const r = rows.get('penpot')
        return r ? typeof (JSON.parse(r.data_json) as Record<string, unknown>).penpotUrl === 'string' : false
      }
      default:
        return null
    }
  }

  async status(): Promise<z.infer<typeof SetupStatus>> {
    const rows = await this.rows()
    const steps: Array<z.infer<typeof SetupStep>> = []
    for (const def of STEP_DEFS) {
      const r = rows.get(def.id)
      const verified = await this.verify(def.id, rows)
      // Proje adımı: en az bir proje varsa (sihirbazdan geçilmemiş, atlanmış ya da içe aktarılmış olsa da) tamamlanmış sayılır.
      const status = def.id === 'proje' && verified === true ? 'done' : (r?.status ?? 'pending')
      steps.push({
        id: def.id,
        required: def.required,
        skippable: def.skippable,
        status,
        verified,
        data: r ? (JSON.parse(r.data_json) as Record<string, unknown>) : {},
        completedAt: r?.completed_at ?? null,
      })
    }
    const doneCount = steps.filter((s) => s.status === 'done').length
    const credentialCount = await this.credentialCount()
    return {
      phase: (await this.adminExists()) ? 'ready' : 'pre-admin',
      complete: steps.filter((s) => s.required).every((s) => s.status !== 'pending'),
      percent: Math.floor((doneCount * 100) / steps.length),
      nextStep: steps.find((s) => s.status === 'pending')?.id ?? null,
      steps,
      importers: { bookstack: moduleExists('import/bookstack'), plane: moduleExists('import/plane') },
      credentialCount,
    }
  }

  /* ---------- yazma ---------- */

  private async audit(principal: Principal, action: string, recordType: string, summary: string, payload: Record<string, unknown>, requestId?: string, recordId = 'setup'): Promise<void> {
    await this.db.tx(async () => {
      await this.d.audit.appendAsync({ principal, action, recordType, recordId, summary, payload, ...(requestId ? { requestId } : {}) })
    })
  }

  private async upsert(id: StepId, status: Row['status'], data: Record<string, unknown> | null): Promise<void> {
    const now = this.d.clock.nowIso()
    const cur = (await this.rows()).get(id)
    const merged = data ?? (cur ? (JSON.parse(cur.data_json) as Record<string, unknown>) : {})
    const json = JSON.stringify(merged)
    if (json.length > DATA_MAX) throw new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors: [{ path: 'data', message: 'too_large' }] })
    await this.db.run(
      `INSERT INTO setup_state (step_id, status, data_json, updated_at, completed_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (step_id) DO UPDATE SET status = excluded.status, data_json = excluded.data_json, updated_at = excluded.updated_at, completed_at = excluded.completed_at`,
      [id, status, json, now, status === 'pending' ? null : now],
    )
  }

  private def(id: string): StepDef {
    const def = STEP_DEFS.find((s) => s.id === id)
    if (!def) throw new AppError(404, 'not_found', 'Not found', 'The resource does not exist.')
    return def
  }

  /**
   * YALNIZ YEREL GELİŞTİRME (`TABTAB_DEV_LOGIN=1`): gerekli adımları admin/yedek doğrulaması olmadan kapatır ki
   * CEO önizlemesi sihirbaza düşmesin. Sihirbaz (/baslangic) ve Ayarlar'daki kurulum ekranı erişilebilir kalır.
   * Üretimde ve development dışında hiçbir şey yazmaz.
   */
  async markRequiredDoneForDevLogin(): Promise<void> {
    if (this.d.config.env !== 'development') return
    // Dev-login oturumu da imza atabilsin (`signatureValid` süper admin kaydı ister): kullanılamaz parolalı yer tutucu admin.
    // Parola girişi bu kayıtla çalışmaz (özet biçimi geçersiz); gerçek parola için host CLI `reset-password`.
    await this.db.tx(async () => {
      if (!(await this.adminExists())) {
        const now = this.d.clock.nowIso()
        await this.db.run("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', ?) ON CONFLICT (id) DO NOTHING", [now])
        await this.db.run("UPDATE ceo_user SET username = 'dev-login', password_hash = ?, password_changed_at = ? WHERE id = 'ceo'", [DISABLED_HASH, now])
      }
      const rows = await this.rows()
      if (rows.get('admin')?.status !== 'done') await this.upsert('admin', 'done', null)
    })
  }

  /** Adımı sunucuda yeniden doğrular ve tamamlar (istemcinin "doğrulandı" demesi yetmez). */
  async complete(principal: Principal, id: string, requestId?: string): Promise<z.infer<typeof SetupStatus>> {
    const def = this.def(id)
    const rows = await this.rows()
    if (def.id === 'bitti') {
      const st = await this.status()
      if (!st.complete) throw conflict('step_not_verified', 'Gerekli adımlar bitmeden kurulum bitirilemez.')
    } else if ((await this.verify(def.id, rows)) === false) {
      throw conflict('step_not_verified', 'Adım doğrulanamadı; önce eksikleri giderin.')
    }
    await this.db.tx(async () => {
      await this.upsert(def.id, 'done', null)
      await this.d.audit.appendAsync({ principal, action: 'completeSetupStep', recordType: 'setup', recordId: def.id, summary: `Kurulum adımı tamamlandı: ${def.id}`, payload: { step: def.id }, ...(requestId ? { requestId } : {}) })
    })
    return this.status()
  }

  async skip(principal: Principal, id: string, reason: string | undefined, requestId?: string): Promise<z.infer<typeof SetupStatus>> {
    const def = this.def(id)
    if (!def.skippable) throw conflict('step_not_skippable', 'Bu adım atlanamaz.')
    await this.db.tx(async () => {
      await this.upsert(def.id, 'skipped', null)
      await this.d.audit.appendAsync({ principal, action: 'skipSetupStep', recordType: 'setup', recordId: def.id, summary: `Kurulum adımı atlandı: ${def.id}`, payload: { step: def.id, ...(reason ? { reason } : {}) }, ...(requestId ? { requestId } : {}) })
    })
    return this.status()
  }

  /** Adım verisini birleştirir (aktarım komut işaretleri, Penpot adresi, ajan token id). */
  async saveData(id: string, data: Record<string, string | number | boolean>): Promise<z.infer<typeof SetupStatus>> {
    const def = this.def(id)
    if (def.id === 'bitti') throw new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors: [{ path: 'id', message: 'no_data' }] })
    if (def.id === 'penpot' && data.penpotUrl !== undefined) {
      const v = data.penpotUrl
      let ok = false
      try {
        const u = new URL(String(v))
        ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.username === '' && u.password === ''
      } catch {
        /* geçersiz */
      }
      if (!ok) throw new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors: [{ path: 'data.penpotUrl', message: 'invalid_url' }] })
    }
    // Okuma ve yazma aynı işlemde: paralel kayıtlar birbirinin alanını ezmez.
    await this.db.tx(async () => {
      const cur = (await this.rows()).get(def.id)
      const prev = cur ? (JSON.parse(cur.data_json) as Record<string, unknown>) : {}
      await this.upsert(def.id, cur?.status ?? 'pending', { ...prev, ...data })
    })
    return this.status()
  }

  /** SSE testi için: token var mı, ilk kullanım zamanı. */
  async tokenFirstUse(tokenId: string): Promise<{ exists: boolean; lastUsedAt: string | null }> {
    const r = (await this.db.get('SELECT last_used_at FROM agent_token WHERE id = ?', [tokenId])) as { last_used_at: string | null } | undefined
    return { exists: r !== undefined, lastUsedAt: r?.last_used_at ?? null }
  }
}
