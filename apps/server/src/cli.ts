import { chmodSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { UpdateRecordInput } from '@tabtab/api-contract'
import { createLogger } from './logger.js'
import { ConfigError, loadConfig } from './config.js'
import { systemClock, domainClock } from './clock.js'
import { ulidIdGen } from './ids.js'
import { AgeCli } from './backup/age.js'
import { describeIncomplete } from './backup/archive.js'
import type { AccessSummary } from './backup/access.js'
import { BackupService, type BackupResult } from './backup/service.js'
import { restoreBackup, RestoreError, type RestoreResult } from './backup/restore.js'
import { lossText } from './backup/loss.js'
import { FileAnchorSpool } from './audit/anchor-spool.js'
import { runInContext, SqliteAsyncDb } from './db/async.js'
import { openDatabase } from './db/connection.js'
import { migrate } from './db/migrate.js'
import { runInline } from './jobs/worker.js'
import { AuditService } from './audit/service.js'
import { EnrollCodeService, type CodePurpose } from './auth/enroll-codes.js'
import { PasswordAuthService } from './auth/password-auth.js'
import { SessionService } from './auth/sessions.js'
import { DemoSeedError, runDemoSeed } from './cli/demo-seed.js'
import { backupSnapshotJob } from './jobs/handlers.js'
import { NotificationService } from './notifications/service.js'
import { UpdateService } from './update/service.js'
import { cleanFileName } from './files/detect.js'
import { runDocsSync, runImportBookStack, runImportPlane, runImportVerify, runRepairImport } from './cli/b3.js'
import { runExport, runImport } from './cli/transfer.js'

// Yönetim komutları (spec-0001 §14): `node dist/cli.js migrate | backup | restore <dosya> [--identity <anahtar>] [--accept-loss [--accept-unexplained]]`.
// `./stack tabtab backup|restore` bunları `docker exec` ile çağırır. Çıktı insan okurdur; çıkış kodu 0/1/2/78.

const USAGE = 'kullanım: cli.js migrate | backup | snapshot | maintenance on|off | update-record (stdin JSON) | reset-password | enroll-code | recover | demo-seed | docs-sync <dizin> --project <KOD> | import-bookstack <dump.json> [--dry-run] | import-plane <dump.json> [--dry-run] | import-verify --source bookstack|plane <dump.json> | repair-import --source bookstack <dump.json> [--ceo "Ad"] [--dry-run] | export (--project KOD… | --all) --out dosya.tabtab (--passphrase-file f | --no-encrypt) | import <dosya.tabtab> [--passphrase-file f] [--dry-run] [--map "KOD=merge|new:YENI|skip"] | restore <dosya.age> --identity <anahtar> [--accept-loss [--accept-unexplained]]\n'

/**
 * Kayıt (`enroll-code`, eski) ve kurtarma (`recover`) kodu üretimi (§10.1, §20.4); ikisi de yalnız isteğe bağlı passkey içindir
 * (ADR-0008: giriş parola iledir). Yalnız host konsolundan (`docker exec`): HTTP yolu yoktur. Kod yalnız stdout'a yazılır (DB'de sha256); denetime kod değil olay yazılır (`via=cli`).
 */
async function issueCode(config: ReturnType<typeof loadConfig>, purpose: CodePurpose, logger: ReturnType<typeof createLogger>): Promise<number> {
  const db = openDatabase(config.dbFile)
  try {
    migrate(db)
    const asyncDb = new SqliteAsyncDb(db, { logger })
    try {
      const dclock = domainClock(systemClock)
      const ids = ulidIdGen(() => systemClock.now().getTime())
      const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
      const audit = new AuditService({ db: asyncDb, clock: dclock, ids, logger, ...(spool ? { spool } : {}) })
      const codes = new EnrollCodeService(asyncDb, dclock)
      const issued = await asyncDb.tx(async () => {
        if (purpose === 'enroll') {
          const active = ((await asyncDb.get('SELECT COUNT(*) AS c FROM webauthn_credential WHERE revoked_at IS NULL')) as { c: number }).c
          if (active > 0) return null
        }
        const r = await codes.issue(purpose)
        await audit.appendAsync({ principal: { kind: 'ceo' }, via: 'cli', action: purpose === 'enroll' ? 'enrollCodeIssued' : 'recoveryCodeIssued', recordType: 'enroll_code', recordId: 'cli', summary: purpose === 'enroll' ? 'Kayıt kodu üretildi (host konsolu)' : 'Kurtarma kodu üretildi (host konsolu)', payload: { purpose, expiresAt: r.expiresAt } })
        return r
      })
      if (!issued) {
        console.error('Etkin passkey zaten var; kayıt kodu yalnız ilk kurulumda geçerlidir. Cihaz kaybı için `recover` kullanın.')
        return 1
      }
      await audit.flushAnchorsAsync()
      console.error(`Kod ${purpose === 'enroll' ? 'kayıt' : 'kurtarma'} içindir, 10 dk geçerli, tek kullanımlıktır (son kullanma: ${issued.expiresAt}). Kimseyle paylaşmayın.`)
      process.stdout.write(`${issued.code}\n`)
      return 0
    } finally {
      await asyncDb.close()
    }
  } finally {
    db.close()
  }
}

/**
 * Parola sıfırlama kodu (`reset-password`, ADR-0008). Yalnız host konsolundan: HTTP yolu yoktur. Kod yalnız stdout'a yazılır
 * (DB'de sha256); `/giris` ekranındaki "Parolamı unuttum" akışına girilir (10 dk, tek kullanım). Denetime olay yazılır (`via=cli`).
 */
async function issueResetCode(config: ReturnType<typeof loadConfig>, logger: ReturnType<typeof createLogger>): Promise<number> {
  const db = openDatabase(config.dbFile)
  try {
    migrate(db)
    const asyncDb = new SqliteAsyncDb(db, { logger })
    try {
      const dclock = domainClock(systemClock)
      const ids = ulidIdGen(() => systemClock.now().getTime())
      const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
      const audit = new AuditService({ db: asyncDb, clock: dclock, ids, logger, ...(spool ? { spool } : {}) })
      const notifications = new NotificationService(asyncDb, dclock, ids)
      const svc = new PasswordAuthService({ db: asyncDb, clock: dclock, audit, notifications, sessions: new SessionService(asyncDb, dclock, config.sessionIdleMs, logger) })
      if (!(await svc.adminExists())) {
        console.error('Süper admin henüz oluşturulmadı; önce kurulum sihirbazından (/baslangic) oluşturun.')
        return 1
      }
      const issued = await asyncDb.tx(async () => {
        const r = await svc.issueResetCode()
        await audit.appendAsync({ principal: { kind: 'ceo' }, via: 'cli', action: 'passwordResetCodeIssued', recordType: 'password_reset_code', recordId: 'cli', summary: 'Parola sıfırlama kodu üretildi (host konsolu)', payload: { expiresAt: r.expiresAt } })
        return r
      })
      await audit.flushAnchorsAsync()
      console.error(`Kod parola sıfırlama içindir, 10 dk geçerli, tek kullanımlıktır (son kullanma: ${issued.expiresAt}). Kimseyle paylaşmayın. Giriş ekranında "Parolamı unuttum" ile kullanın. Eski parola artık kapalı ve bütün oturumlar sonlandı. Kodun süresi dolarsa komutu yeniden çalıştırın. Kurtarma anahtarı da geçersiz oldu; kod kullanılınca yenisi gösterilir.`)
      process.stdout.write(`${issued.code}\n`)
      return 0
    } finally {
      await asyncDb.close()
    }
  } finally {
    db.close()
  }
}

/** Konsola yazılacak güvenilmez metin: denetim karakterleri (C0, DEL, C1) terminale ulaşmaz. */
// eslint-disable-next-line no-control-regex
const plain = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
const safeName = (name: string): string => cleanFileName(plain(name))

/** Eksik yedek: aynı bildirim (gece işiyle) ve konsol uyarısı. `job_run` yazılmaz; hiçbir hata yedeği başarısız yapmaz. */
async function reportIncomplete(config: ReturnType<typeof loadConfig>, r: BackupResult): Promise<void> {
  const names = new Map<string, string>()
  try {
    const db = openDatabase(config.dbFile)
    try {
      const asyncDb = new SqliteAsyncDb(db)
      try {
        const notifications = new NotificationService(asyncDb, domainClock(systemClock), ulidIdGen(() => systemClock.now().getTime()))
        await asyncDb.tx(async () => void (await notifications.notifyAsync({ event: 'job_failed', title: describeIncomplete(r).title, meta: 'sistem · yedek (konsol)', toPath: '/ayarlar/sistem', record: null })))
        for (const m of r.missing.slice(0, 20)) {
          const row = (await asyncDb.get('SELECT name FROM file WHERE sha256 = ? ORDER BY created_at, id LIMIT 1', [m.sha256])) as { name: string } | undefined
          if (row) names.set(m.sha256, safeName(row.name))
        }
      } finally {
        await asyncDb.close()
      }
    } finally {
      db.close()
    }
  } catch (e) {
    console.error(`UYARI: eksik yedek bildirimi yazılamadı: ${plain(e instanceof Error ? e.message : String(e))}`)
  }
  console.warn(r.kind === 'db' ? `UYARI: yedek EKSİK: ${describeIncomplete(r).title}` : `UYARI: yedek EKSİK: ${r.missing.length} dosya`)
  for (const m of r.missing.slice(0, 20)) console.warn(`  ${names.get(m.sha256) ?? m.sha256} (${m.reason})`)
}

const PASSWORD_LINE: Record<AccessSummary['passwordState'], string | null> = {
  none: null,
  same: null,
  closed: 'Parola kapalı: reset-password çalıştırın.',
  current: 'Parola: şu anki parola korundu. Hesabınız ele geçirildiyse reset-password çalıştırın.',
  backup: 'Parola: yedekteki parola daha yeni, o geçerli.',
  unproven: 'UYARI: Parola: yedekteki parola geçerli. Yedekten sonra değiştirdiyseniz ESKİ parola yeniden çalışır; reset-password çalıştırın.',
}

/** Erişim kurallarının sonucu (spec 0024 §4): yalnız sayılar ve durumlar. İlk ve son satır her geri yüklemede yazılır. */
function reportAccess(a: AccessSummary): void {
  console.warn(`Erişim: ${a.sessionsClosed} oturum kapatıldı. Token: ${a.tokensOpen} açık kaldı, ${a.tokensRevoked} iptal, ${a.tokensPaused} duraklatıldı.`)
  if (a.tokensUnproven > 0) console.warn(`UYARI: ${a.tokensUnproven} token'ın hâlâ açık olduğu kanıtlanamadı, duraklatıldı. Ayarlar > Ajanlar'dan "Devam" ile açın.`)
  if (a.passkeysUnverified > 0) console.warn(`UYARI: ${a.passkeysUnverified} passkey doğrulanamadı ve açık bırakıldı. Ayarlar > Güvenlik'ten gözden geçirin.`)
  const password = PASSWORD_LINE[a.passwordState]
  if (password) console.warn(password)
  if (a.recoveryState === 'invalidated') console.warn("UYARI: Kurtarma anahtarı geçersiz; Ayarlar > Güvenlik'ten yenisini oluşturun.")
  if (a.webhooksCleared > 0) console.warn(`UYARI: ${a.webhooksCleared} git bağlantısının webhook sırrı silindi; bağlantıyı yeniden kaydedip yeni sırrı alın.`)
  if (a.rulesKept > 0) console.warn(`${a.rulesKept} onay kuralı şu anki daha sıkı haliyle korundu.`)
  if (a.rulesUnverified) console.warn('UYARI: Onay kuralları doğrulanamadı; "Devam" demeden önce gözden geçirin.')
  if (a.specSourcesReset > 0) console.warn(`UYARI: ${a.specSourcesReset} projede spec imza kaynağı tabtab'a döndü; onay kartı açılmadı, bekleyen spec'i spec ekranından imzalayın.`)
  if (a.limitsUnverified) console.warn('UYARI: Günlük sınırlar doğrulanamadı; yedekteki sınırlar geçerli.')
  console.warn('Onaylar, spec imzaları, git bağlantıları ve zamanlanmış işler yedekteki haline döndü; gözden geçirin.')
}

/** Geri yükleme çıktısı; son satır her zaman `restore ok: …` (başarı) ya da onay isteği. Dönüş: çıkış kodu. */
function reportRestore(r: RestoreResult): number {
  for (const w of r.warnings) console.warn(`UYARI: ${plain(w)}`)
  if (r.status === 'needs_confirmation') {
    console.error(`UYARI: yedek sonrası ${lossText(r.lost, r.lostAtLeast)} (yedek seq ${r.restoredSeq}, çapa seq ${r.anchorSeq ?? '-'}). Hiçbir şey değiştirilmedi.`)
    for (const n of r.notes) console.error(`  ${n}`)
    if (r.needsAcceptUnexplained) console.error('Bu yedek yalnız --accept-loss --accept-unexplained ile yüklenir ve kabul "kanıtsız" olarak kaydedilir.')
    else {
      console.error('Bilinçli geri yükleme için --accept-loss ile tekrar çalıştırın.')
      if (r.unproven) console.error('Yalnız --accept-loss ile geri yükleme biter ama kabul işareti YAZILMAZ ve zincir alarmı (/readyz 503) sürer. Nedenini biliyorsanız --accept-loss --accept-unexplained kaybı "kanıtsız" olarak kabul eder.')
    }
    return 1
  }
  if (r.marker) console.warn(`Kabul edilmiş kayıp kaydedildi: ${r.marker.top > r.marker.base ? `#${r.marker.base + 1}–#${r.marker.top}` : `#${r.marker.base + 1} ve sonrası, kayıt sayısı bilinmiyor`}${r.marker.unproven ? ' (kanıtsız)' : ''}`)
  else if (r.unproven || r.unexplained.length > 0) {
    console.warn(`UYARI: kabul işareti YAZILMADI; ${r.unexplained.length} çapa açıklanamıyor${r.unexplained.length > 0 ? ', zincir alarmı (/readyz 503) sürer' : ''}`)
    for (const n of r.notes) console.warn(`  ${n}`)
    for (const a of r.unexplained.slice(0, 20)) console.warn(`  seq ${a.seq} ${a.kind} (${plain(a.file)})`)
  }
  const f = r.files
  if (f.missing > 0) {
    console.warn(`UYARI: bu yedekte ${f.missing} dosya yok; kayıtları duruyor, içerikleri açılmaz`)
    for (const n of f.missingNames) console.warn(`  ${safeName(n)}`)
  }
  if (r.access) reportAccess(r.access)
  console.warn(`restore ok: seq=${r.restoredSeq} lost=${r.lost} preRestoreBackup=${r.preRestoreBackup ?? '-'} files=${f.total} written=${f.written} present=${f.present} missing=${f.missing}`)
  return 0
}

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
    case 'snapshot': {
      // Güncelleyicinin geri dönüş anlık görüntüsü (spec-0004 §5.2): düz, 0600, `integrity_check`'li; başarıdan sonra güncelleyici siler.
      const stamp = systemClock.now().toISOString().replace(/[-:]/g, '').slice(0, 15)
      const out = `${backupDir}/pre-update-${stamp}.db`
      const r = backupSnapshotJob(config.dbFile, { outPath: out })
      chmodSync(out, 0o600)
      if (r.integrity !== 'ok') {
        console.error(`snapshot integrity_check başarısız: ${r.integrity}`)
        return 1
      }
      process.stdout.write(`${out}\n`)
      return 0
    }
    case 'maintenance':
    case 'update-record': {
      const mode = rest[0]
      if (cmd === 'maintenance' && mode !== 'on' && mode !== 'off') {
        console.error(USAGE)
        return 2
      }
      const db = openDatabase(config.dbFile)
      try {
        migrate(db)
        const asyncDb = new SqliteAsyncDb(db, { logger })
        try {
          const dclock = domainClock(systemClock)
          const ids = ulidIdGen(() => systemClock.now().getTime())
          const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
          const audit = new AuditService({ db: asyncDb, clock: dclock, ids, logger, ...(spool ? { spool } : {}) })
          const svc = new UpdateService({ db: asyncDb, config, clock: dclock, ids, audit, notifications: new NotificationService(asyncDb, dclock, ids) })
          if (cmd === 'maintenance') {
            await svc.setMaintenance(mode === 'on')
            await audit.flushAnchorsAsync()
            console.warn(`maintenance ${mode}`)
          } else {
            const parsed = UpdateRecordInput.safeParse(JSON.parse(readFileSync(0, 'utf8')))
            if (!parsed.success) {
              console.error(`update-record girdisi geçersiz: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`)
              return 2
            }
            console.warn(`update-record ok: ${await svc.record(parsed.data)}`)
          }
          return 0
        } finally {
          await asyncDb.close()
        }
      } finally {
        db.close()
      }
    }
    case 'reset-password':
      return issueResetCode(config, logger)
    case 'enroll-code':
    case 'recover':
      return issueCode(config, cmd === 'enroll-code' ? 'enroll' : 'recovery', logger)
    case 'docs-sync':
      return runDocsSync(config, logger, rest)
    case 'import-bookstack':
      return runImportBookStack(config, logger, rest)
    case 'import-plane':
      return runImportPlane(config, logger, rest)
    case 'repair-import':
      return runRepairImport(config, logger, rest)
    case 'import-verify':
      return runImportVerify(config, logger, rest)
    case 'export':
      return runExport(config, logger, rest)
    case 'import':
      return runImport(config, logger, rest)
    case 'demo-seed': {
      // §14.3: yalnız üretim dışında ve boş veritabanında; örnek imzalar geçersizdir.
      if (config.env === 'production') {
        console.error('demo-seed üretim modunda çalışmaz (NODE_ENV=production).')
        return 2
      }
      const db = openDatabase(config.dbFile)
      let asyncDb: SqliteAsyncDb | undefined
      try {
        migrate(db)
        asyncDb = new SqliteAsyncDb(db, { logger })
        const spool = config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined
        const r = await runDemoSeed({ db, adb: asyncDb, config, clock: systemClock, logger, spool })
        console.warn(`demo-seed ok: ${r.projects} proje, ${r.issues} iş, ${r.questions} soru, ${r.decisions} karar, ${r.specs} spec, ${r.approvals} onay, ${r.auditEvents} denetim kaydı; zincir ${r.chain.ok ? 'geçerli' : 'BOZUK'}`)
        return r.chain.ok ? 0 : 1
      } catch (e) {
        if (e instanceof DemoSeedError) {
          console.error(e.message)
          return e.code === 'production' ? 2 : 1
        }
        throw e
      } finally {
        await asyncDb?.close()
        db.close()
      }
    }
    case 'backup': {
      const r = await new BackupService({ dbPath: config.dbFile, backupDir, clock: systemClock, encryptor: age, exec: runInline, logger, filesDir: config.filesDir, appVersion: config.version }).run()
      console.warn(`backup ok: ${r.file} (${r.bytes} bayt)${r.weeklyFile ? ` + ${r.weeklyFile}` : ''}${r.monthlyFile ? ` + ${r.monthlyFile}` : ''}`)
      if (!r.complete) await reportIncomplete(config, r)
      return 0
    }
    case 'restore': {
      const { values, positionals } = parseArgs({ args: rest, options: { identity: { type: 'string' }, 'accept-loss': { type: 'boolean' }, 'accept-unexplained': { type: 'boolean' } }, allowPositionals: true })
      const file = positionals[0]
      if (!file) {
        console.error(USAGE)
        return 2
      }
      if (values['accept-unexplained'] && !values['accept-loss']) {
        console.error('--accept-unexplained yalnız --accept-loss ile birlikte verilir')
        return 2
      }
      try {
        return reportRestore(await restoreBackup({
          file,
          dbPath: config.dbFile,
          backupDir,
          filesDir: config.filesDir,
          anchorsDir: config.anchorsDir,
          spoolDir: config.anchorSpoolDir,
          identityFile: values.identity,
          decryptor: age,
          encryptor: age,
          clock: { ...domainClock(systemClock), nowDate: () => systemClock.now() },
          ids: ulidIdGen(() => systemClock.now().getTime()),
          spool: config.anchorSpoolDir ? new FileAnchorSpool(config.anchorSpoolDir) : undefined,
          acceptLoss: values['accept-loss'] === true,
          acceptUnexplained: values['accept-unexplained'] === true,
          logger,
        }))
      } catch (e) {
        if (e instanceof RestoreError) {
          console.error(`restore başarısız (${e.code}): ${plain(e.message)}`)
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

// Bütün komutlar tek yetkiyle koşar (spec-0031 R-4); geri yükleme kendi `system:restore` yetkisini bildirir.
runInContext({ kind: 'system', name: 'cli' }, () => main(process.argv.slice(2))).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  },
)
