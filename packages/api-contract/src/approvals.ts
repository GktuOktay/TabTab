import { z, Ulid, IsoDateTime, ApprovalType, NotificationKind, Title, Reason, Actor, Visibility } from './common.js'
import { NotifyChannel, NotificationAction } from './notify-prefs.js'
import { baseShape } from './projects.js'
import { PageQuery, ProjectFilter, CsvList, ListSearch, pageOf, sortOf } from './pagination.js'
import { Nonce, AssertionResponse } from './system.js'

export const Approval = z
  .strictObject({
    ...baseShape,
    status: z.enum(['pending', 'approved', 'rejected']),
    type: ApprovalType,
    action: z.string(),
    impact: z.string(),
    reversible: z.boolean(),
    evidence: z.array(z.string()),
    requestedBy: Actor,
    specId: Ulid.nullable(),
    decision: z.strictObject({ by: z.enum(['ceo', 'policy']), at: IsoDateTime, note: z.string() }).nullable(),
    /** İmza onayında hangi spec sürümü için (sunucu). */
    versionN: z.number().int().min(1).nullable().optional(),
    /** Açılırken geçerli onay politikası kipi (WP-14): `session` ise karar passkey istemez. */
    authMode: z.enum(['webauthn', 'session', 'auto']).optional(),
  })
  .openapi('Approval')

/** `imza` türü elle açılamaz (reviseSpec/passGate üretir). */
export const CreateApprovalInput = z
  .strictObject({
    projectId: Ulid,
    type: z.enum(['push', 'deploy', 'silme']),
    action: z.string().trim().min(1).max(500),
    impact: z.string().trim().min(1).max(2000),
    reversible: z.boolean(),
    evidence: z.array(z.string().min(1).max(2000)).max(50),
    specId: Ulid.optional(),
  })
  .openapi('CreateApprovalInput')

/**
 * İmza türünde `versionN` + `bodyHash` (onay = spec imzası, §20.11; oturum yeter, ADR-0008); `nonce` + `assertion` yalnız isteğe bağlı passkey
 * için. Ret WebAuthn istemez (K-9). Zarf türlerinde politika `webauthn` ise assertion şart; eksikse `403 webauthn_required` (servis denetler).
 */
export const DecideApprovalInput = z
  .strictObject({
    decision: z.enum(['approved', 'rejected']),
    note: Reason.optional(),
    versionN: z.number().int().min(1).optional(),
    bodyHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    nonce: Nonce.optional(),
    assertion: AssertionResponse.optional(),
  })
  .refine((v) => v.decision !== 'rejected' || (v.note?.length ?? 0) > 0, { message: 'ret notu zorunlu', path: ['note'] })
  .openapi('DecideApprovalInput')

export const Expectation = z
  .strictObject({
    ...baseShape,
    status: z.enum(['open', 'done']),
    kind: z.enum(['takildi', 'engel', 'ci', 'rapor', 'is']),
    hint: z.string(),
    to: z.string(),
    note: z.string(),
    doneAt: IsoDateTime.nullable(),
    description: z.string().optional(),
    how: z.string().nullable().optional(),
    issueId: Ulid.nullable().optional(),
  })
  .openapi('Expectation')
export const CreateExpectationInput = z
  .strictObject({ projectId: Ulid, title: Title, description: z.string().trim().min(1).max(20_000), how: z.string().max(5000).optional(), issueId: Ulid.optional() })
  .openapi('CreateExpectationInput')
export const CreateExpectationResponse = z.strictObject({ id: Ulid, key: z.string() }).openapi('CreateExpectationResponse')
export const CompleteExpectationInput = z.strictObject({ note: z.string().max(2000).optional() }).openapi('CompleteExpectationInput')

export const AppNotification = z
  .strictObject({
    id: Ulid,
    kind: NotificationKind,
    title: z.string(),
    meta: z.string(),
    /** Projesiz sistem bildirimi (ör. haftalık özet) boş dize taşır. */
    projectId: Ulid.or(z.literal('')),
    visibility: Visibility,
    read: z.boolean(),
    urgent: z.boolean(),
    tone: z.enum(['success', 'danger', 'info', 'warning', 'teal']).optional(),
    to: z.string(),
    recordId: Ulid.nullable(),
    createdAt: IsoDateTime,
    /** WP-13: tercih kanalı ve bildirimden doğrudan eylemler (onay yalnız 'open'). */
    channel: NotifyChannel,
    recordType: z.string().nullable(),
    actions: z.array(NotificationAction),
  })
  .openapi('Notification')
export const ListNotificationsQuery = PageQuery.extend({
  unread: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  kind: CsvList.pipe(z.array(NotificationKind)).optional(),
}).openapi('ListNotificationsQuery')
export const MarkReadInput = z
  .union([z.strictObject({ ids: z.array(Ulid).min(1).max(200), project: Ulid.optional() }), z.strictObject({ all: z.literal(true), project: Ulid.optional() })])
  .openapi('MarkReadInput')
export const MarkReadResponse = z.strictObject({ count: z.number().int().min(0) }).openapi('MarkReadResponse')

export const Counters = z
  .strictObject({ questions: z.number().int().min(0), approvals: z.number().int().min(0), expectations: z.number().int().min(0), notifications: z.number().int().min(0) })
  .openapi('Counters')
/** `?project=SR,IA`: sayaçlar yalnız bu projelerin kayıtlarını sayar (kapsam daraltır, genişletmez). */
export const CountersQuery = z.strictObject({ project: ProjectFilter.optional() }).openapi('CountersQuery')

/** Denetim satırı (§8.2, §20.5): sonuç `ok|denied`. */
export const AuditEntry = z
  .strictObject({
    seq: z.number().int().min(1),
    at: IsoDateTime,
    actor: Actor,
    action: z.string(),
    recordType: z.string(),
    recordId: z.string(),
    summary: z.string(),
    result: z.enum(['ok', 'denied']),
    reason: z.string().nullable(),
    queuedAt: IsoDateTime.optional().openapi({ description: 'Ajanın beyan ettiği kuyruk zamanı; `at` sunucu saatidir.' }),
  })
  .openapi('AuditEntry')
/** `q` yalnız son bu kadar denetim satırında aranır (`seq > MAX(seq) - AUDIT_SEARCH_WINDOW`); ilk kullanıma önce bu pencere sınırlıdır. */
export const AUDIT_SEARCH_WINDOW = 50_000
export const AUDIT_CSV_MAX = 20
const auditCsv = (what: string) =>
  z
    .string()
    .min(1)
    .max(2048)
    .refine((v) => v.split(',').length <= AUDIT_CSV_MAX && v.split(',').every((x) => x.length > 0 && x.length <= 64), { message: `en çok ${AUDIT_CSV_MAX} ${what}, her biri 1-64 karakter` })
export const ListAuditQuery = PageQuery.extend({
  record: z.string().max(64).optional(),
  actor: auditCsv('aktör').optional().openapi({ description: 'Virgüllü aktör listesi (en çok 20). Ajan çağırırsa yok sayılır: yalnız kendi satırları.' }),
  action: auditCsv('eylem').optional().openapi({ description: 'Virgüllü eylem listesi (en çok 20).' }),
  result: z.enum(['ok', 'denied']).optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  q: z.string().min(1).max(100).optional().openapi({ description: `Özet, eylem, kayıt kimliği ve aktörde alt dize araması; yalnız son ${AUDIT_SEARCH_WINDOW} satırda.` }),
  sort: z.enum(['at:desc', 'at:asc']).optional().openapi({ description: 'Varsayılan: yeniden eskiye (seq).' }),
}).openapi('ListAuditQuery')
export const AuditFacets = z.strictObject({ actors: z.array(z.string()), actions: z.array(z.string()) }).openapi('AuditFacets')
export const AcceptedLoss = z
  .strictObject({ at: IsoDateTime, fromSeq: z.number().int().min(1), toSeq: z.number().int().min(0).openapi({ description: '`fromSeq`ten küçükse aralık boştur: kaç kaydın kaybolduğu bilinmiyor (eski veritabanı okunamadı, günlükte sonraki çapa yok).' }), state: z.enum(['accepted', 'inactive']), unproven: z.boolean() })
  .openapi('AcceptedLoss')
export const AuditVerify = z
  .strictObject({
    ok: z.boolean(),
    checked: z.number().int().min(0),
    brokenAtSeq: z.number().int().min(1).optional(),
    lastAnchor: z.strictObject({ seq: z.number().int(), at: IsoDateTime }).nullable(),
    acceptedLosses: z.array(AcceptedLoss).openapi({ description: 'Günlükteki bütün kabul edilmiş kayıp işaretleri (etkisizler dahil).' }),
  })
  .openapi('AuditVerify')

export const ChainNode = z.strictObject({ id: z.string(), key: z.string(), type: z.string(), title: z.string(), status: z.string() }).openapi('ChainNode')
export const ChainEdge = z.strictObject({ from: z.string(), to: z.string(), kind: z.enum(['answers', 'derives', 'implements', 'supersedes']) }).openapi('ChainEdge')
export const Chain = z.strictObject({ nodes: z.array(ChainNode), edges: z.array(ChainEdge) }).openapi('Chain')

/* ---------- salt okunur kayıtlar (B1) ---------- */
export const Goal = z
  .strictObject({ ...baseShape, status: z.literal('active'), purpose: z.string(), objectives: z.array(z.string()), principles: z.array(z.string()), successCriteria: z.array(z.string()) })
  .openapi('Goal')
export const Requirement = z
  .strictObject({
    ...baseShape,
    status: z.enum(['new', 'planned', 'in_progress', 'delivered', 'rejected']),
    goalId: Ulid.nullable(),
    objectiveId: z.number().int().nullable(),
    deliveryId: Ulid.nullable(),
    acceptance: z.array(z.string()),
    requestedBy: Actor,
  })
  .openapi('Requirement')
export const Risk = z
  .strictObject({
    ...baseShape,
    status: z.enum(['open', 'mitigating', 'accepted', 'closed']),
    probability: z.number().min(1).max(5),
    impact: z.number().min(1).max(5),
    mitigation: z.string(),
    ownerId: Actor.nullable(),
  })
  .openapi('Risk')
export const Delivery = z
  .strictObject({
    ...baseShape,
    status: z.enum(['planned', 'in_review', 'delivered', 'failed']),
    repo: z.string(),
    pr: z.string().nullable(),
    ci: z.enum(['passed', 'failed', 'running', 'none']),
    version: z.string(),
    releaseNotes: z.string(),
  })
  .openapi('Delivery')
export const Report = z
  .strictObject({
    ...baseShape,
    status: z.enum(['unread', 'read']),
    authorId: Actor,
    body: z.string(),
    attachments: z.array(z.string()),
    /** `haftalik_ozet`: sunucunun ürettiği haftalık CEO özeti (dahili); diğerleri ajan/CEO raporudur. */
    kind: z.enum(['rapor', 'haftalik_ozet']),
    /** Haftalık özet için ISO hafta anahtarı (`2026-W47`), değilse null. */
    period: z.string().nullable(),
  })
  .openapi('Report')

export const ListByProjectQuery = PageQuery.extend({ project: ProjectFilter.optional() })
export const RECORD_SORT_KEYS = ['updated', 'created', 'name', 'key'] as const
export const ListExpectationsQuery = PageQuery.extend({ project: ProjectFilter.optional(), 'f.status': CsvList.pipe(z.array(z.enum(['open', 'done']))).optional(), ...ListSearch, sort: sortOf(RECORD_SORT_KEYS).optional() }).openapi('ListExpectationsQuery')
export const ListApprovalsQuery = PageQuery.extend({
  project: ProjectFilter.optional(),
  'f.status': CsvList.pipe(z.array(z.enum(['pending', 'approved', 'rejected']))).optional(),
  /** WP-18: onay türü, metin arama, `created_at` aralığı, sıralama. */
  'f.type': CsvList.pipe(z.array(z.enum(['imza', 'push', 'deploy', 'silme']))).optional(),
  ...ListSearch,
  sort: sortOf(RECORD_SORT_KEYS).optional(),
}).openapi('ListApprovalsQuery')

export const ApprovalPage = pageOf(Approval).openapi('ApprovalPage')
export const ExpectationPage = pageOf(Expectation).openapi('ExpectationPage')
export const NotificationPage = pageOf(AppNotification).openapi('NotificationPage')
export const AuditPage = pageOf(AuditEntry).openapi('AuditPage')
