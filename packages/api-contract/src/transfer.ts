import { z, IsoDateTime } from './common.js'
import { ProjectCode } from './projects.js'

// Taşıma paketi (spec-0008): proje ya da tüm örnek `.tabtab` paketine dışa aktarılır, başka kuruluma içe aktarılır. Yalnız CEO.

export const TRANSFER_MIN_PASSPHRASE = 8

export const ExportRequest = z
  .strictObject({
    /** Proje kimlikleri ya da kodları; `all`: tüm örnek. */
    projects: z.union([z.literal('all'), z.array(z.string().min(1).max(40)).min(1).max(200)]),
    /** Paketi şifreleyen parola (en az 8 karakter). Verilmezse `unencrypted: true` gerekir. */
    passphrase: z.string().min(TRANSFER_MIN_PASSPHRASE).max(200).optional(),
    unencrypted: z.boolean().optional(),
  })
  .openapi('ExportRequest')

export const TransferProgress = z.strictObject({ phase: z.string(), done: z.number().int().min(0), total: z.number().int().min(0), message: z.string() }).openapi('TransferProgress')

export const ExportResult = z
  .strictObject({
    fileName: z.string(),
    bytes: z.number().int().min(0),
    encrypted: z.boolean(),
    /** Tek kullanımlık, 1 saat geçerli indirme yolu. */
    downloadPath: z.string(),
    projects: z.array(z.strictObject({ code: z.string(), title: z.string() })),
    counts: z.record(z.string(), z.number().int()),
    files: z.strictObject({ count: z.number().int(), bytes: z.number().int(), missing: z.number().int() }),
  })
  .openapi('ExportResult')

export const TransferAction = z.enum(['merge', 'new', 'skip'])

export const GroupResult = z
  .strictObject({
    id: z.string(),
    code: z.string().nullable(),
    action: TransferAction,
    projectId: z.string().nullable(),
    resultCode: z.string().nullable(),
    inserted: z.record(z.string(), z.number().int()),
    updated: z.record(z.string(), z.number().int()),
    keptLocal: z.number().int(),
    same: z.number().int(),
    conflicts: z.array(z.string()),
    files: z.strictObject({ written: z.number().int(), reused: z.number().int(), missing: z.number().int() }),
    status: z.enum(['applied', 'dry_run', 'skipped', 'failed']),
    error: z.string().optional(),
  })
  .openapi('ImportGroupResult')

export const TransferJob = z
  .strictObject({
    id: z.string(),
    kind: z.enum(['export', 'import']),
    state: z.enum(['running', 'done', 'failed']),
    progress: TransferProgress,
    createdAt: IsoDateTime,
    expiresAt: IsoDateTime,
    result: z.union([ExportResult, z.strictObject({ dryRun: z.boolean(), groups: z.array(GroupResult) })]).optional(),
    error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
  })
  .openapi('TransferJob')

export const ImportConflict = z.strictObject({ kind: z.enum(['code_exists', 'project_exists', 'ids_exist', 'id_in_other_project']), message: z.string() }).openapi('ImportConflict')

export const ImportGroupAnalysis = z
  .strictObject({
    id: z.string(),
    code: z.string().nullable(),
    title: z.string(),
    counts: z.record(z.string(), z.number().int()),
    total: z.number().int(),
    conflicts: z.array(ImportConflict),
    options: z.array(TransferAction),
    defaultAction: TransferAction,
    suggestedCode: z.string().nullable(),
    localProject: z.strictObject({ id: z.string(), code: z.string(), title: z.string() }).nullable(),
  })
  .openapi('ImportGroupAnalysis')

export const ImportAnalysis = z
  .strictObject({
    manifest: z.strictObject({
      appVersion: z.string(),
      createdAt: IsoDateTime,
      sourceInstanceId: z.string(),
      scope: z.string(),
      schemaLevel: z.number().int(),
      schemaTag: z.string(),
      formatVersion: z.number().int(),
      fileCount: z.number().int(),
      fileBytes: z.number().int(),
      missingFiles: z.number().int(),
      auditEvents: z.number().int(),
    }),
    manifestHash: z.string(),
    schema: z.strictObject({ bundle: z.number().int(), local: z.number().int(), status: z.enum(['same', 'older']) }),
    sameInstance: z.boolean(),
    groups: z.array(ImportGroupAnalysis),
    warnings: z.array(z.string()),
  })
  .openapi('ImportAnalysis')

export const ImportSession = z.strictObject({ id: z.string(), expiresAt: IsoDateTime, analysis: ImportAnalysis }).openapi('ImportSession')

/** multipart alanları (OpenAPI belgesi için): `file` ikili; şifreliyse `passphrase`. */
export const ImportUploadForm = z.object({ file: z.string().openapi({ type: 'string', format: 'binary' }), passphrase: z.string().optional() })

export const ImportMapping = z.strictObject({ projectId: z.string().min(1), action: TransferAction, newCode: ProjectCode.optional() }).openapi('ImportMapping')

export const ImportApplyRequest = z
  .strictObject({
    mappings: z.array(ImportMapping).max(500).default([]),
    /** true: işlem içinde uygulanır, sayılar raporlanır, ROLLBACK edilir. */
    dryRun: z.boolean().optional(),
    /** Başka kurulumdan gelen paketi var olan projeyle birleştirmek için açık onay. */
    confirmMerge: z.boolean().optional(),
  })
  .openapi('ImportApplyRequest')
