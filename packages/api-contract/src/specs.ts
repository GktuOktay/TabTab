import { z, Ulid, IsoDateTime, GateName, GateStatus, Lane, Reason, Actor, LIMITS, Visibility, RowVersion } from './common.js'
import { baseShape } from './projects.js'
import { PageQuery, ProjectFilter, CsvList, ListSearch, pageOf, sortOf } from './pagination.js'
import { Nonce, AssertionResponse } from './system.js'
import { Comment } from './questions.js'

export const SpecStatus = z.enum(['draft', 'review', 'awaiting_signature', 'signed', 'changes_requested', 'rejected'])
/** `session`: oturumlu süper admin imzası (ADR-0008); `passkey`: isteğe bağlı WebAuthn; `demo`: örnek (geçerli sayılmaz). */
export const SignatureMethod = z.enum(['session', 'passkey', 'demo'])
/** REQ-12: rapor özeti, 64 küçük harf hex (SHA-256). */
export const ReportSha256 = z.string().regex(/^[0-9a-f]{64}$/, 'reportSha256 must be 64 lowercase hex')
export const GateIndependence = z.enum(['independent', 'same_token', 'same_os_user'])
export const Severity = z.enum(['low', 'medium', 'high'])
export const BODY_HASH_PATTERN = /^[0-9a-f]{64}$/
export const BodyHash = z.string().regex(BODY_HASH_PATTERN)

export const SpecFinding = z.strictObject({ id: z.string(), gate: GateName, severity: Severity, text: z.string(), open: z.boolean(), versionN: z.number().int().min(1).optional() }).openapi('SpecFinding')

/** İmza görünümü: domain SpecSignature'a `version` yerine `versionN` + doğrulama (§20.9 C-13, A-14). */
export const SpecSignatureView = z
  .strictObject({
    by: z.literal('ceo'),
    at: IsoDateTime,
    versionN: z.number().int().min(1),
    method: SignatureMethod,
    bodyHash: BodyHash,
    body: z.string(),
    signatureValid: z.boolean(),
    credentialRevoked: z.boolean(),
    /** spec-0008: imza başka bir TabTab örneğinden taşıma paketiyle geldi; özgün kimlik/zaman `importedFrom`'dadır. */
    imported: z.boolean().optional(),
    importedFrom: z.strictObject({ instanceId: z.string().nullable(), specId: z.string().nullable(), at: IsoDateTime }).optional(),
  })
  .openapi('SpecSignature')

export const RevokedSignatureView = SpecSignatureView.extend({ revokedAt: IsoDateTime, reason: z.string() }).openapi('RevokedSignature')

export const SpecVersionSummary = z.strictObject({ n: z.number().int().min(1), label: z.string(), at: IsoDateTime, summary: z.string() }).openapi('SpecVersionSummary')

/** spec-0046: imza TabTab'da mı atılır, git'te mi. */
export const SignatureSource = z.enum(['tabtab', 'git'])
export const SignatureSourceState = z
  .strictObject({ source: SignatureSource, pendingApprovals: z.number().int().min(0), awaitingSpecs: z.number().int().min(0), affectedIssues: z.number().int().min(0) })
  .openapi('SignatureSourceState')
export const SetSignatureSourceInput = z.strictObject({ source: SignatureSource, nonce: Nonce.optional(), assertion: AssertionResponse.optional() }).openapi('SetSignatureSourceInput')

export const Spec = z
  .strictObject({
    ...baseShape,
    status: SpecStatus,
    versionN: z.number().int().min(1),
    versionLabel: z.string(),
    lane: Lane,
    gates: z.array(z.strictObject({ name: GateName, status: GateStatus, reportSha256: ReportSha256.nullable().optional() })),
    findings: z.array(SpecFinding),
    signature: SpecSignatureView.nullable(),
    signatureHistory: z.array(RevokedSignatureView),
    body: z.string(),
    bodyHash: BodyHash,
    versions: z.array(SpecVersionSummary),
    comments: z.array(Comment),
    author: Actor.optional(),
    /** Projenin imza kaynağı; yalnız CEO oturumuna döner. */
    signatureSource: SignatureSource.optional(),
    authorTokenId: Ulid.nullable().optional(),
    gateTokens: z.partialRecord(GateName, Ulid).optional(),
    decisionId: Ulid.nullable().optional(),
    /** ADR-0009: dış sistemde (BookStack) imzalı/imzalanabilir görünen, TabTab'ta İMZALI SAYILMAYAN spec. Bilgi amaçlıdır; imza kapılarını etkilemez. */
    externalSigned: z.strictObject({ status: z.enum(['signed', 'signable']), source: z.string(), at: z.string().nullable() }).nullable().optional(),
    /** Başka türe taşınmış kayıt (örn. spec olarak aktarılmış inceleme → rapor): eski adres bu kayda yönlenir. */
    movedTo: z.strictObject({ type: z.literal('report'), id: z.string(), key: z.string() }).nullable().optional(),
    /** Kapıyı yazan ajan id'si (gate -> agent). */
    gateAgents: z.partialRecord(GateName, z.string()).optional(),
    /** KR-1 / KA-35: sunucuda hesaplanır (`independent|same_token|same_os_user`). */
    gateIndependence: GateIndependence.optional(),
    /** Token'ı spec sürümünü ya da başka kapıyı yazanla aynı olan kapılar. */
    sharedTokenGates: z.array(GateName).optional(),
  })
  .openapi('Spec')

export const SpecVersion = z
  .strictObject({ n: z.number().int().min(1), label: z.string(), body: z.string(), bodyHash: BodyHash, summary: z.string(), author: Actor, createdAt: IsoDateTime })
  .openapi('SpecVersion')

/* ---------- istekler ---------- */
export const ReviseSpecInput = z
  .strictObject({ body: z.string().min(1).max(LIMITS.specBody), note: Reason })
  .openapi('ReviseSpecInput')
export const ReviseSpecResponse = z
  .strictObject({ n: z.number().int().min(2), status: z.enum(['review', 'awaiting_signature']), signatureRevoked: z.boolean(), reblocked: z.array(Ulid) })
  .openapi('ReviseSpecResponse')

const GateFinding = z.strictObject({ severity: Severity, text: z.string().trim().min(1).max(2000) })
/** `passed` bulgu taşıyamaz, `failed` en az bir bulgu ister (K-7). */
export const GateResultInput = z
  .strictObject({ status: z.enum(['passed', 'failed']), findings: z.array(GateFinding).max(50).optional(), note: Reason.optional(), reportSha256: ReportSha256.optional() })
  .superRefine((v, ctx) => {
    const n = v.findings?.length ?? 0
    if (v.status === 'passed' && n > 0) ctx.addIssue({ code: 'custom', message: 'passed bulgu taşıyamaz', path: ['findings'] })
    if (v.status === 'failed' && n === 0) ctx.addIssue({ code: 'custom', message: 'failed en az bir bulgu ister', path: ['findings'] })
  })
  .openapi('GateResultInput')
export const GateResultResponse = z.strictObject({ spec: Spec }).openapi('GateResultResponse')

export const CloseFindingInput = z.strictObject({ note: Reason }).openapi('CloseFindingInput')
export const SetLaneInput = z.strictObject({ lane: Lane }).openapi('SetLaneInput')
export const AddGateInput = z.strictObject({ gate: GateName }).openapi('AddGateInput')
export const SetVisibilityInput = z.strictObject({ visibility: Visibility }).openapi('SetVisibilityInput')
/** `PATCH /{type}/{id}/visibility` (K-33, yalnız CEO): yeni görünürlük ve satır sürümü. */
export const SetVisibilityResponse = z.strictObject({ id: z.string(), visibility: Visibility, rowVersion: RowVersion }).openapi('SetVisibilityResponse')
export const VISIBILITY_TYPES = ['issues', 'questions', 'decisions', 'specs', 'expectations', 'phases', 'projects', 'requirements', 'risks', 'deliveries', 'reports', 'goals', 'work-packages'] as const

export const SignSpecInput = z
  .strictObject({ versionN: z.number().int().min(1), bodyHash: BodyHash, nonce: Nonce.optional(), assertion: AssertionResponse.optional() })
  .openapi('SignSpecInput')
export const SignSpecResponse = z
  .strictObject({
    signature: SpecSignatureView,
    unblocked: z.array(Ulid),
  })
  .openapi('SignSpecResponse')
export const RequestChangeInput = z.strictObject({ reason: Reason }).openapi('RequestChangeInput')
export const RejectSpecInput = z.strictObject({ reason: Reason, confirm: z.literal(true) }).openapi('RejectSpecInput')

export const SignatureHistoryItem = z
  .strictObject({
    versionN: z.number().int().min(1),
    bodyHash: BodyHash,
    signedAt: IsoDateTime,
    method: SignatureMethod,
    rpId: z.string(),
    origin: z.string(),
    signatureValid: z.boolean(),
    credentialRevoked: z.boolean(),
    revokedAt: IsoDateTime.nullable(),
    revokedReason: z.string().nullable(),
  })
  .openapi('SignatureHistoryItem')

/* ---------- sorgu ---------- */
export const SPEC_SORT_KEYS = ['updated', 'created', 'name', 'key'] as const
export const ListSpecsQuery = PageQuery.extend({
  project: ProjectFilter.optional(),
  'f.status': CsvList.pipe(z.array(SpecStatus)).optional(),
  'f.lane': CsvList.pipe(z.array(z.enum(['0', '1', '2', '3']))).optional(),
  /** WP-18: metin arama, `updated_at` aralığı, yalnız açık bulgusu olanlar. */
  ...ListSearch,
  /** Projenin imza kaynağına göre süzer; yalnız CEO oturumu. */
  signatureSource: SignatureSource.optional(),
  'f.openFindings': z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: sortOf(SPEC_SORT_KEYS).optional(),
}).openapi('ListSpecsQuery')
export const SpecPage = pageOf(Spec).openapi('SpecPage')
export const SpecVersionList = z.array(SpecVersion.omit({ body: true })).openapi('SpecVersionList')
export const GateParam = z.object({ id: Ulid, n: z.coerce.number().int().min(1), gate: GateName })
