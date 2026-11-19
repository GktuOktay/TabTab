import { z, Ulid, IsoDate, Title, Visibility, Actor } from './common.js'
import { baseShape, Phase, PhaseStatus } from './projects.js'
import { Delivery, Goal, Report, Requirement, Risk } from './approvals.js'
import { CsvList, ListSearch, PageQuery, ProjectFilter, pageOf, sortOf } from './pagination.js'

// WP-3: planlama kayıtları (faz, iş paketi, amaç, ister, risk, teslim, rapor). Görünüm şemaları domain tipleriyle eşittir
// (`Goal`, `Requirement`, `Risk`, `Delivery`, `Report`: approvals.ts); liste/okuma yanıtları ek alan taşıyabilir.
// Serbest metin sunucuda yazarken süzülür; ajan yalnız ister, risk, teslim ve rapor açar (içerik her zaman internal).

const Text = (max: number) => z.string().trim().max(max)
const Items = (max: number, each = 500) => z.array(z.string().trim().min(1).max(each)).max(max)
const ProjectRef = z.string().min(1).max(64)
const StatusFilter = <const T extends readonly [string, ...string[]]>(values: T) => CsvList.pipe(z.array(z.enum(values))).optional()

/* ---------- ortak sorgu ---------- */

export const PLAN_SORT_KEYS = ['updated', 'created', 'title', 'key'] as const
export const RISK_SORT_KEYS = [...PLAN_SORT_KEYS, 'priority'] as const
export const WINDOW_SORT_KEYS = [...PLAN_SORT_KEYS, 'start'] as const
const listQuery = <K extends readonly [string, ...string[]], S extends readonly [string, ...string[]]>(statuses: S, sorts: K) =>
  PageQuery.extend({
    project: ProjectFilter.optional(),
    'f.status': StatusFilter(statuses),
    /** WP-18: başlık/anahtar (+ içerik) araması. */
    'f.q': ListSearch['f.q'],
    sort: sortOf(sorts).optional(),
    /** `created_at` aralığı (tarih süzgeci, YYYY-MM-DD, uçlar dahil). */
    from: IsoDate.optional(),
    to: IsoDate.optional(),
  })

/* ---------- faz ---------- */

export const PHASE_STATUSES = ['planned', 'active', 'done'] as const
export const ListPhasesQuery = listQuery(PHASE_STATUSES, WINDOW_SORT_KEYS).openapi('ListPhasesQuery')
export const PhasePage = pageOf(Phase).openapi('PhasePage')
export const CreatePhaseInput = z
  .strictObject({ projectId: ProjectRef, title: Title, start: IsoDate, end: IsoDate, status: PhaseStatus.optional(), customerSummary: Text(2000).optional(), visibility: Visibility.optional() })
  .openapi('CreatePhaseInput')
export const PhasePatch = z
  .strictObject({ title: Title, start: IsoDate, end: IsoDate, status: PhaseStatus, progress: z.number().int().min(0).max(100), customerSummary: Text(2000) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('PhasePatch')

/* ---------- iş paketi ---------- */

export const WorkPackage = z
  .strictObject({ ...baseShape, status: z.enum(['planned', 'active', 'done']), paused: z.boolean(), description: z.string() })
  .openapi('WorkPackage')
export const WORK_PACKAGE_STATUSES = ['planned', 'active', 'done'] as const
export const ListWorkPackagesQuery = listQuery(WORK_PACKAGE_STATUSES, WINDOW_SORT_KEYS).openapi('ListWorkPackagesQuery')
export const WorkPackagePage = pageOf(WorkPackage).openapi('WorkPackagePage')
export const CreateWorkPackageInput = z
  .strictObject({ projectId: ProjectRef, title: Title, phaseId: Ulid.nullable().optional(), description: Text(5000).optional(), visibility: Visibility.optional() })
  .openapi('CreateWorkPackageInput')
export const WorkPackagePatch = z
  .strictObject({ title: Title, phaseId: Ulid.nullable(), description: Text(5000), status: z.enum(WORK_PACKAGE_STATUSES), paused: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('WorkPackagePatch')

/* ---------- amaç ---------- */

export const GoalPage = pageOf(Goal).openapi('GoalPage')
const GoalFields = {
  purpose: Text(5000),
  objectives: Items(30),
  principles: Items(30),
  successCriteria: Items(30),
}
/** Projede tek amaç kaydı olur (F-122); ikinci oluşturma `409 rule_violation`. */
export const CreateGoalInput = z
  .strictObject({ projectId: ProjectRef, title: Title.optional(), visibility: Visibility.optional(), purpose: GoalFields.purpose.default(''), objectives: GoalFields.objectives.default([]), principles: GoalFields.principles.default([]), successCriteria: GoalFields.successCriteria.default([]) })
  .openapi('CreateGoalInput')
export const GoalPatch = z
  .strictObject({ title: Title, ...GoalFields })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('GoalPatch')

/* ---------- ister ---------- */

export const REQUIREMENT_STATUSES = ['new', 'planned', 'in_progress', 'delivered', 'rejected'] as const
export const ListRequirementsQuery = listQuery(REQUIREMENT_STATUSES, PLAN_SORT_KEYS).extend({ 'f.orphan': z.enum(['true', 'false']).transform((v) => v === 'true').optional() }).openapi('ListRequirementsQuery')
export const RequirementPage = pageOf(Requirement).openapi('RequirementPage')
export const CreateRequirementInput = z
  .strictObject({ projectId: ProjectRef, title: Title, acceptance: Items(30).default([]), goalId: Ulid.nullable().optional(), objectiveId: z.number().int().min(0).nullable().optional(), visibility: Visibility.optional() })
  .openapi('CreateRequirementInput')
export const RequirementPatch = z
  .strictObject({ title: Title, status: z.enum(REQUIREMENT_STATUSES), acceptance: Items(30), goalId: Ulid.nullable(), objectiveId: z.number().int().min(0).nullable(), deliveryId: Ulid.nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('RequirementPatch')

/* ---------- risk ---------- */

export const RISK_STATUSES = ['open', 'mitigating', 'accepted', 'closed'] as const
export const RISK_LEVELS = ['high', 'medium', 'low'] as const
/** `f.level`: olasılık x etki puanı yüksek >= 15, orta >= 8, düşük < 8. */
export const ListRisksQuery = listQuery(RISK_STATUSES, RISK_SORT_KEYS).extend({ 'f.level': StatusFilter(RISK_LEVELS) }).openapi('ListRisksQuery')
export const RiskPage = pageOf(Risk).openapi('RiskPage')
const Scale = z.number().int().min(1).max(5)
export const CreateRiskInput = z
  .strictObject({ projectId: ProjectRef, title: Title, probability: Scale, impact: Scale, mitigation: Text(5000).default(''), ownerId: Actor.nullable().optional(), visibility: Visibility.optional() })
  .openapi('CreateRiskInput')
export const RiskPatch = z
  .strictObject({ title: Title, status: z.enum(RISK_STATUSES), probability: Scale, impact: Scale, mitigation: Text(5000), ownerId: Actor.nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('RiskPatch')

/* ---------- teslim ---------- */

export const DELIVERY_STATUSES = ['planned', 'in_review', 'delivered', 'failed'] as const
export const ListDeliveriesQuery = listQuery(DELIVERY_STATUSES, PLAN_SORT_KEYS).extend({ 'f.ci': StatusFilter(['passed', 'failed', 'running', 'none'] as const) }).openapi('ListDeliveriesQuery')
/** Liste/okuma: domain `Delivery` + bağlı iş kimlikleri (`links.from`). Müşteri görünümünde repo/pr/ci boştur (sade hal). */
export const DeliveryView = Delivery.extend({ issueIds: z.array(Ulid) }).openapi('DeliveryView')
export const DeliveryPage = pageOf(DeliveryView).openapi('DeliveryPage')
export const CreateDeliveryInput = z
  .strictObject({
    projectId: ProjectRef,
    title: Title,
    repo: Text(500).default(''),
    pr: Text(200).nullable().optional(),
    ci: z.enum(['passed', 'failed', 'running', 'none']).default('none'),
    version: Text(80).default(''),
    releaseNotes: Text(20_000).default(''),
    issueIds: z.array(Ulid).max(200).default([]),
    visibility: Visibility.optional(),
  })
  .openapi('CreateDeliveryInput')
export const DeliveryPatch = z
  .strictObject({
    title: Title,
    status: z.enum(DELIVERY_STATUSES),
    repo: Text(500),
    pr: Text(200).nullable(),
    ci: z.enum(['passed', 'failed', 'running', 'none']),
    version: Text(80),
    releaseNotes: Text(20_000),
    /** Bağlı işler: verilirse küme bu listeyle DEĞİŞTİRİLİR (aynı projeden, görünür işler). */
    issueIds: z.array(Ulid).max(200),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('DeliveryPatch')

/* ---------- rapor ---------- */

export const REPORT_STATUSES = ['unread', 'read'] as const
export const ListReportsQuery = listQuery(REPORT_STATUSES, PLAN_SORT_KEYS).extend({ 'f.author': CsvList.optional(), 'f.kind': CsvList.pipe(z.array(z.enum(['rapor', 'haftalik_ozet']))).optional() }).openapi('ListReportsQuery')
export const ReportPage = pageOf(Report).openapi('ReportPage')
export const CreateReportInput = z
  .strictObject({ projectId: ProjectRef, title: Title, body: Text(100_000).default(''), attachments: Items(20, 300).default([]), visibility: Visibility.optional() })
  .openapi('CreateReportInput')

/** Her tür için kısa ad (yol, etiket); sözleşmedeki liste yanıtları ile eşleşir. */
export const PLANNING_KINDS = ['phases', 'work-packages', 'goals', 'requirements', 'risks', 'deliveries', 'reports'] as const
export type PlanningKind = (typeof PLANNING_KINDS)[number]
