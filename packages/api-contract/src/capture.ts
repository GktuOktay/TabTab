import { z, Ulid, IsoDate, IsoDateTime, Title, Visibility } from './common.js'
import { GitRef } from './git.js'
import { ProjectCode } from './projects.js'

// Hızlı yakalama ve proje açılışı (WP-10; F-29, F-31, F-109, F-110). Yakalama CEO eylemidir: tek metin + sayfa bağlamı
// (rota, seçili kayıt, seçili metin) ajan için bir iş / beklenen / not kaydına dönüşür. Bağlam sunucuda saklanır ve denetlenir.

export const CaptureKind = z.enum(['issue', 'expectation', 'note']).openapi('CaptureKind')
export const CaptureRecordType = z.enum(['issue', 'question', 'document', 'spec', 'decision', 'delivery', 'project', 'expectation']).openapi('CaptureRecordType')

/** Yakalama anındaki sayfa: rota yolu, açık kayıt (varsa) ve seçili metin. Sunucu uzunlukları sınırlar ve temizler. */
export const CaptureContext = z
  .strictObject({
    route: z.string().trim().max(500),
    recordType: CaptureRecordType.optional(),
    /** Kayıt kimliği ya da okunur anahtarı (`SRI-12`). */
    recordRef: z.string().trim().min(1).max(64).optional(),
    selectedText: z.string().max(4000).optional(),
  })
  .openapi('CaptureContext')

export const CreateCaptureInput = z
  .strictObject({
    /** Proje kimliği ya da kodu. */
    projectId: z.string().trim().min(1).max(64),
    kind: CaptureKind.default('issue'),
    text: z.string().trim().min(1).max(5000),
    context: CaptureContext.optional(),
  })
  .openapi('CreateCaptureInput')

export const CaptureCreated = z
  .strictObject({
    id: Ulid,
    kind: CaptureKind,
    projectId: Ulid,
    record: z.strictObject({ type: z.enum(['issue', 'expectation', 'comment', 'document']), id: Ulid, key: z.string() }),
    /** Bağlam bir kayda işaret ediyorsa o kaydın anahtarı (beklenen/iş buna bağlanır). */
    linkedKey: z.string().nullable(),
    createdAt: IsoDateTime,
  })
  .openapi('CaptureCreated')

/** Tek çağrıda proje açılışı (idempotent): proje + durumlar + etiketler + ilk faz + müşteri/teknik plan belgesi. */
export const InitProjectInput = z
  .strictObject({
    code: ProjectCode,
    title: Title,
    description: z.string().max(5000).optional(),
    customerName: z.string().trim().max(200).optional(),
    startDate: IsoDate,
    targetDate: IsoDate,
    visibility: Visibility.optional(),
    /** Plan belgesi taslakları (müşteri planı + teknik plan). */
    withPlanDocs: z.boolean().default(true),
  })
  .openapi('InitProjectInput')

export const InitDoc = z.strictObject({ id: Ulid, key: z.string(), title: z.string(), audience: z.enum(['customer', 'technical']), created: z.boolean() }).openapi('InitDoc')

export const InitProjectResult = z
  .strictObject({
    created: z.boolean(),
    projectId: Ulid,
    code: z.string(),
    states: z.number().int(),
    labels: z.number().int(),
    phaseId: Ulid.nullable(),
    docs: z.array(InitDoc),
  })
  .openapi('InitProjectResult')

/** Ajanın proje isteği (MCP `create_project`): onay açar, CEO passkey ile onaylayınca proje açılır. */
export const RequestProjectInput = z
  .strictObject({
    code: ProjectCode,
    title: Title,
    description: z.string().max(5000).optional(),
    customerName: z.string().trim().max(200).optional(),
    startDate: IsoDate,
    targetDate: IsoDate,
    /** D-3: verilirse onayla birlikte bu klon bağlanır (`poll`, ürün değil); yol onayda yeniden doğrulanır. */
    repoPath: z.string().trim().min(1).max(500).optional(),
    defaultBranch: GitRef.optional(),
  })
  .openapi('RequestProjectInput')
