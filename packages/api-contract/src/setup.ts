import { z, IsoDateTime, Scope, Ulid } from './common.js'
import { ProjectAccess } from './system.js'

// İlk kurulum sihirbazı (setup). `GET /setup` yalnız süper admin oluşturulana kadar kimliksiz; sonrasında yalnız CEO (ADR-0008).

export const SETUP_STEP_IDS = ['admin', 'ortam', 'yedek', 'proje', 'ajan', 'bildirim', 'aktarim', 'penpot', 'bitti'] as const
export const SetupStepId = z.enum(SETUP_STEP_IDS)
export const SetupStepStatus = z.enum(['pending', 'done', 'skipped'])

export const SetupStep = z
  .strictObject({
    id: SetupStepId,
    /** Gerekli adımlar bitmeden uygulama `/baslangic`a yönlendirir (çekirdek: yalnız `admin`; gerisi isteğe bağlı sihirbazlar). */
    required: z.boolean(),
    /** `true`: atlanabilir. */
    skippable: z.boolean(),
    status: SetupStepStatus,
    /** Otomatik doğrulama sonucu; doğrulanamayan adımda `null`. */
    verified: z.boolean().nullable(),
    data: z.record(z.string(), z.unknown()),
    completedAt: IsoDateTime.nullable(),
  })
  .openapi('SetupStep')

export const SetupStatus = z
  .strictObject({
    /** `pre-admin`: henüz süper admin yok (kimliksiz erişim bu aşamada). */
    phase: z.enum(['pre-admin', 'ready']),
    /** Tüm gerekli adımlar bitti/atlandı. */
    complete: z.boolean(),
    /** Tamamlanan (atlanmayan) adımların oranı, 0-100. */
    percent: z.number().int().min(0).max(100),
    nextStep: SetupStepId.nullable(),
    steps: z.array(SetupStep),
    /** Aktarım yardımcıları sunucuda var mı (yoksa arayüz komut listesi gösterir). */
    importers: z.strictObject({ bookstack: z.boolean(), plane: z.boolean() }),
    /** Kayıtlı (isteğe bağlı) passkey sayısı. */
    credentialCount: z.number().int().min(0),
  })
  .openapi('SetupStatus')

export const SetupCheckStatus = z.enum(['ok', 'warn', 'fail'])
export const SetupCheck = z
  .strictObject({
    id: z.enum(['proxy', 'tls', 'rpid', 'data', 'backups', 'anchors']),
    status: SetupCheckStatus,
    /** Kısa makine kodu; değer/yol sızdırmaz. */
    code: z.string().max(60),
  })
  .openapi('SetupCheck')

export const SetupEnvironment = z.strictObject({ ok: z.boolean(), production: z.boolean(), origin: z.string(), rpId: z.string(), checks: z.array(SetupCheck) }).openapi('SetupEnvironment')

export const SetupBackup = z
  .strictObject({
    dirConfigured: z.boolean(),
    dirWritable: z.boolean(),
    recipientPresent: z.boolean(),
    ageAvailable: z.boolean(),
    jobsEnabled: z.boolean(),
    backupCount: z.number().int().min(0),
    lastBackup: z.string().nullable(),
    lastKind: z.enum(['full', 'partial', 'db']).nullable().openapi({ description: 'Son yedeğin türü (güne göre en yeni; aynı günde son çalışmanın günlük dosyası).' }),
    lastFull: z.string().nullable().openapi({ description: 'En yeni `full` yedeğin dosya adı.' }),
    fullCount: z.number().int().min(0),
    missingFiles: z.number().int().min(0).nullable().openapi({ description: 'Son gece işi kaydı son yedeği gösteriyorsa eksik dosya sayısı; göstermiyorsa null.' }),
    problem: z.enum(['files_missing', 'no_space', 'too_large', 'files_failed']).nullable().openapi({ description: 'Sabit kod; yol ya da hata metni yok.' }),
    totalBytes: z.number().int().min(0),
    ok: z.boolean(),
  })
  .openapi('SetupBackup')

export const SetupBackupTestResult = z
  .strictObject({ ok: z.boolean(), bytes: z.number().int().min(0), ms: z.number().int().min(0), code: z.enum(['ok', 'age_not_found', 'age_failed', 'recipient_missing', 'incomplete', 'failed']) })
  .openapi('SetupBackupTestResult')

export const SetupStepData = z
  .strictObject({
    data: z
      .record(z.string().max(40), z.union([z.string().max(300), z.boolean(), z.number()]))
      .refine((d) => Object.keys(d).length <= 20, { message: 'too_many_keys' }),
  })
  .openapi('SetupStepData')

export const SetupSkipInput = z.strictObject({ reason: z.string().trim().max(300).optional() }).openapi('SetupSkipInput')

/* ---------- Claude tek tık bağlantısı ---------- */

/** Bağlantı rolü: `claude-code` (varsayılan) ya da kapı sonuçlarını yazan `agency-gate` kimliği. */
export const ClaudeConnectRole = z.enum(['claude-code', 'agency-gate']).openapi('ClaudeConnectRole')

/**
 * Tüm alanlar isteğe bağlı. `claude-code`: boşsa tüm projeler, 365 gün, kapı olmayan tüm izinler; kapı izni 422.
 * `agency-gate`: izinler yedi kapsamlı şablonun alt kümesi ve `read` içerir (varsayılan tümü: read, write:comments, write:questions, write:issues ve üç kapı); bu kimlik yalnız iş ve soru açar, kendi açtıklarını düzeltir, süre 1..90 (90), projeler `*`; http + loopback dışı origin 422 `insecure_origin`.
 */
export const ClaudeConnectInput = z
  .strictObject({
    role: ClaudeConnectRole.optional(),
    scopes: z.array(Scope).min(1).max(16).optional(),
    projects: ProjectAccess.optional(),
    ttlDays: z.number().int().min(1).max(365).optional(),
  })
  .openapi('ClaudeConnectInput')

/** Düz token YOK: yalnız tek kullanımlık, 10 dk geçerli kurulum kodu ve onu kullanan tek komut. */
export const ClaudeConnectResult = z
  .strictObject({
    agentId: z.string(),
    tokenId: Ulid,
    command: z.string(),
    expiresAt: IsoDateTime,
  })
  .openapi('ClaudeConnectResult')
