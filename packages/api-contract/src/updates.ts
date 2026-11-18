import { z, Ulid, IsoDateTime } from './common.js'

// B4 güncelleme durumu (spec-0004 §5). Sunucu kayıt defterine hiç bağlanmaz; durumu host'taki güncelleyici yazar (CLI).

export const UpdateStatusValue = z.enum(['succeeded', 'refused', 'rolled_back', 'failed'])
export const UpdateStepName = z.enum(['resolve', 'verify', 'maintenance_on', 'backup', 'pull', 'migrate', 'start', 'health', 'rollback', 'finalize'])

export const UpdateStep = z.strictObject({ name: UpdateStepName, ok: z.boolean(), detail: z.string().max(500).optional() }).openapi('UpdateStep')

export const UpdateRun = z
  .strictObject({
    id: Ulid,
    startedAt: IsoDateTime,
    finishedAt: IsoDateTime,
    fromVersion: z.string(),
    toVersion: z.string(),
    imageDigest: z.string(),
    status: UpdateStatusValue,
    reason: z.string().nullable(),
    steps: z.array(UpdateStep),
  })
  .openapi('UpdateRun')

export const UpdateStatus = z
  .strictObject({
    current: z.strictObject({ version: z.string(), commit: z.string(), migration: z.string().nullable() }),
    maintenance: z.boolean(),
    /** Doğrulama politikası (salt okunur bilgi): güncelleyiciye gömülüdür, ayardan değişmez. */
    policy: z.strictObject({ issuer: z.string(), workflow: z.string(), tagPattern: z.string() }),
    lastRun: UpdateRun.nullable(),
    runs: z.array(UpdateRun),
  })
  .openapi('UpdateStatus')

/** CLI (`update-record`) girdisi; HTTP yolu yoktur. */
export const UpdateRecordInput = z.strictObject({
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime,
  fromVersion: z.string().min(1).max(64),
  toVersion: z.string().min(1).max(64),
  imageDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  status: UpdateStatusValue,
  reason: z.string().max(500).nullable(),
  steps: z.array(UpdateStep).max(20),
  backupFile: z.string().max(300).nullable(),
})
