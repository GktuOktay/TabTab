import { z, Ulid, IsoDate, IsoDateTime, Title, RowVersion } from './common.js'

// WP-8 (F-40, F-43, F-77, F-97): projede iki ayrı plan belgesi, birbirine bağlı.
//  - `teknik_plan` belge türü: faz, spec, görev, bağımlılık (her zaman internal).
//  - `musteri_plani` belge türü: müşteri dilinde ne teslim edilecek; kalemleri (`PlanItem`) teknik kayıtlara bağlanır.
// Müşteri özeti (`CustomerSummary`) yalnız müşteriye açık kayıtlardan sunucuda derlenir (görünürlük süzgeci: çağıran ne olursa olsun
// müşteri kapsamı); dışa aktarma (`customer-export`) aynı veriden kendi içinde yeterli, betiksiz HTML üretir.

const Detail = z.string().trim().max(2000)

/** Kalemin bağlanabildiği teknik kayıt türleri. */
export const PLAN_LINK_TYPES = ['phase', 'requirement', 'issue', 'document'] as const
export const PlanLinkType = z.enum(PLAN_LINK_TYPES).openapi('PlanLinkType')

export const PlanLinkInput = z.strictObject({ type: PlanLinkType, id: Ulid }).openapi('PlanLinkInput')

/** Çözülmüş bağ. Müşteri kapsamında yalnız müşteriye açık hedefler gelir. */
export const PlanLink = z
  .strictObject({ type: PlanLinkType, id: Ulid, key: z.string(), title: z.string(), customerVisible: z.boolean() })
  .openapi('PlanLink')

export const PlanItem = z
  .strictObject({
    id: Ulid,
    projectId: Ulid,
    position: z.number().int().min(0),
    title: z.string(),
    detail: z.string(),
    links: z.array(PlanLink),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
    rowVersion: RowVersion,
  })
  .openapi('PlanItem')

/** Projenin iki plan belgesi ve müşteri planı kalemleri. Müşteri kapsamında `technicalDocId` her zaman null. */
export const PlanSet = z
  .strictObject({
    projectId: Ulid,
    customerDocId: Ulid.nullable(),
    technicalDocId: Ulid.nullable(),
    customerDocKey: z.string().nullable(),
    technicalDocKey: z.string().nullable(),
    items: z.array(PlanItem),
  })
  .openapi('PlanSet')

export const CreatePlanItemInput = z
  .strictObject({ title: Title, detail: Detail.default(''), links: z.array(PlanLinkInput).max(20).default([]) })
  .openapi('CreatePlanItemInput')
export const PlanItemPatch = z
  .strictObject({ title: Title, detail: Detail, position: z.number().int().min(0).max(10_000), links: z.array(PlanLinkInput).max(20) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('PlanItemPatch')

/* ---------- müşteri özeti ---------- */

export const SummaryRequirement = z.strictObject({ key: z.string(), title: z.string(), status: z.enum(['new', 'planned', 'in_progress', 'delivered']), acceptance: z.array(z.string()) })
export const SummaryPhase = z.strictObject({ key: z.string(), title: z.string(), status: z.enum(['planned', 'active', 'done']), start: IsoDate, end: IsoDate, progress: z.number().int().min(0).max(100), summary: z.string(), late: z.boolean() })
export const SummaryDelivery = z.strictObject({ key: z.string(), title: z.string(), status: z.enum(['planned', 'in_review', 'delivered']), version: z.string(), releaseNotes: z.string() })
/** Karar: ne seçildi ve NEDEN (`why`: kararın bağlam metni). Yalnız müşteriye açık işaretli kararlar. */
export const SummaryDecision = z.strictObject({ key: z.string(), title: z.string(), chosen: z.string().nullable(), why: z.string() })
export const SummaryRisk = z.strictObject({ key: z.string(), title: z.string(), level: z.enum(['low', 'medium', 'high']), mitigation: z.string() })
export const SummaryItem = z.strictObject({ id: Ulid, title: z.string(), detail: z.string(), links: z.array(z.strictObject({ type: PlanLinkType, key: z.string(), title: z.string() })) })

export const CustomerSummary = z
  .strictObject({
    projectId: Ulid,
    projectCode: z.string(),
    projectTitle: z.string(),
    customerName: z.string(),
    generatedAt: IsoDateTime,
    goal: z.strictObject({ purpose: z.string(), objectives: z.array(z.string()), successCriteria: z.array(z.string()) }).nullable(),
    items: z.array(SummaryItem),
    phases: z.array(SummaryPhase),
    requirements: z.array(SummaryRequirement),
    deliveries: z.array(SummaryDelivery),
    decisions: z.array(SummaryDecision),
    risks: z.array(SummaryRisk),
    /** Müşteri planı belgesinin gövdesi (belge müşteriye açıksa). */
    planBody: z.string().nullable(),
  })
  .openapi('CustomerSummary')

/** Dışa aktarma: yalnız statik HTML (betiksiz, kendi içinde yeterli; PDF için tarayıcıdan "Yazdır → PDF olarak kaydet"). */
export const CustomerExportQuery = z
  .strictObject({
    format: z.enum(['html']).default('html'),
    /** `1`: dosya olarak indir (Content-Disposition: attachment). */
    download: z.enum(['0', '1']).default('0'),
  })
  .openapi('CustomerExportQuery')
