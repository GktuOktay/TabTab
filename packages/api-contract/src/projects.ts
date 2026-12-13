import { PageQuery } from './pagination.js'
import { z, Ulid, IsoDate, IsoDateTime, RowVersion, Visibility, IssueStatus, StateGroup, Title, Actor } from './common.js'

/** Ortak kayıt tabanı (domain BaseRecord - `links` + `rowVersion`; `links` yerine `GET …/chain`, §20.9). */
export const baseShape = {
  id: Ulid,
  key: z.string().min(1),
  title: z.string(),
  phaseId: Ulid.nullable(),
  projectId: Ulid,
  visibility: Visibility,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  rowVersion: RowVersion,
}

export const PROJECT_CODE_PATTERN = /^[A-Z]{2,5}$/
export const ProjectCode = z.string().regex(PROJECT_CODE_PATTERN)
/** Yalnız https (§6.2 `project_link.url CHECK LIKE 'https://%'`). */
const Url = z.url({ protocol: /^https$/ }).max(2000)

export const ProjectLink = z.strictObject({ label: z.string().min(1).max(80), url: Url }).openapi('ProjectLink')

/** §20.9 C-20: proje durumu `active|paused|done|archived`. */
export const ProjectStatus = z.enum(['active', 'paused', 'done', 'archived'])
export const Project = z
  .strictObject({
    ...baseShape,
    status: ProjectStatus,
    short: z.string(),
    color: z.string(),
    logo: z.string().nullable(),
    client: z.string(),
    description: z.string(),
    startDate: IsoDate,
    targetDate: IsoDate,
    repo: z.string(),
    agents: z.array(z.string()),
    tags: z.array(z.string()),
    externalLinks: z.array(ProjectLink),
    activePhaseId: Ulid,
    /** Arşivlenme zamanı; arşivli = `archivedAt` dolu (spec-0018 REQ-1). */
    archivedAt: IsoDateTime.nullable(),
  })
  .openapi('Project')

export const PhaseStatus = z.enum(['planned', 'active', 'done'])
export const Phase = z
  .strictObject({
    ...baseShape,
    status: PhaseStatus,
    progress: z.number().min(0).max(100),
    start: IsoDate,
    end: IsoDate,
    customerSummary: z.string(),
  })
  .openapi('Phase')

export const IssueState = z
  .strictObject({ id: z.string(), projectId: Ulid, slug: IssueStatus, name: z.string(), group: StateGroup, color: z.string(), order: z.number().int(), wipLimit: z.number().int().min(1).max(1000).nullable().optional() })
  .openapi('IssueState')

/** Durum güncelleme (yalnız CEO): Kanban sütunu WIP sınırı; `null` sınırı kaldırır. */
export const UpdateStateInput = z.strictObject({ wipLimit: z.number().int().min(1).max(1000).nullable() }).openapi('UpdateStateInput')

export const Label = z.strictObject({ id: Ulid, projectId: Ulid, name: z.string(), color: z.string() }).openapi('Label')

/** §20.9 C-20: cycle/module durumu `planned|active|done`. */
export const WindowStatus = z.enum(['planned', 'active', 'done'])
export const Cycle = z
  .strictObject({ id: Ulid, projectId: Ulid, name: z.string(), description: z.string(), start: IsoDate, end: IsoDate, status: WindowStatus, rowVersion: RowVersion })
  .openapi('Cycle')
export const Module = z
  .strictObject({
    id: Ulid,
    projectId: Ulid,
    name: z.string(),
    description: z.string(),
    phaseId: Ulid.nullable(),
    lead: Actor.nullable(),
    start: IsoDate,
    end: IsoDate,
    status: z.enum(['planned', 'active', 'paused', 'done']),
    rowVersion: RowVersion,
  })
  .openapi('Module')

export const ProjectsMeta = z.strictObject({ states: z.array(IssueState), labels: z.array(Label), cycles: z.array(Cycle), modules: z.array(Module) }).openapi('ProjectsMeta')

/* ---------- istekler ---------- */

const text = (max: number) => z.string().trim().max(max)
const dateRange = <T extends { start: string; end: string }>(v: T) => v.end >= v.start

export const CreateProjectInput = z
  .strictObject({
    code: ProjectCode,
    title: Title,
    description: text(20_000).optional(),
    startDate: IsoDate,
    targetDate: IsoDate,
    customerName: text(200).optional(),
    /** Yalnız CEO için kabul edilir (§20.7); ajan göndermez. */
    visibility: Visibility.optional(),
  })
  .refine((v) => v.targetDate >= v.startDate, { message: 'targetDate >= startDate', path: ['targetDate'] })
  .openapi('CreateProjectInput')

export const ProjectPatch = z
  .strictObject({
    title: Title,
    description: text(20_000),
    status: ProjectStatus,
    startDate: IsoDate,
    targetDate: IsoDate,
    customerName: text(200),
    repo: text(500),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    tags: z.array(z.string().min(1).max(40)).max(30),
    externalLinks: z.array(ProjectLink).max(30),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'en az bir alan' })
  .openapi('ProjectPatch')

/** Arşivleme önizlemesi ve arşivleme yanıtı sayıları (spec-0018 REQ-9): arşivleme işleminde yeniden hesaplanır. */
export const ArchiveCounts = z
  .strictObject({
    openQuestions: z.number().int().min(0),
    pendingApprovals: z.number().int().min(0),
    pendingSignatures: z.number().int().min(0),
    activeClaims: z.number().int().min(0),
  })
  .openapi('ArchiveCounts')

/** `PATCH /projects/{id}` yanıtı: arşivlemede işlemde hesaplanan `archiveCounts` taşır. */
export const ProjectPatched = Project.extend({ archiveCounts: ArchiveCounts.optional() }).openapi('ProjectPatched')

/** `GET /projects` sorgusu: `includeArchived=true` yalnız CEO'da etkilidir (ajanda yok sayılır). */
export const ProjectListQuery = PageQuery.extend({ includeArchived: z.enum(['true', 'false']).transform((v) => v === 'true').optional() }).openapi('ProjectListQuery')

/** Oluşturma yanıtı: proje + varsayılan durumlar, etiketler, faz. */
export const ProjectCreated = Project.extend({ states: z.array(IssueState), labels: z.array(Label), phases: z.array(Phase) }).openapi('ProjectCreated')
export const ProjectDetail = Project.extend({ links: z.array(z.strictObject({ id: Ulid, label: z.string(), url: z.string() })) }).openapi('ProjectDetail')
export const CreateProjectLinkInput = ProjectLink.openapi('CreateProjectLinkInput')

export const CreateLabelInput = z
  .strictObject({ projectId: Ulid, name: z.string().trim().min(1).max(80), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) })
  .openapi('CreateLabelInput')

export const CreateCycleInput = z
  .strictObject({ projectId: Ulid, name: Title, start: IsoDate, end: IsoDate, description: text(20_000).optional(), visibility: Visibility.optional() })
  .refine(dateRange, { message: 'end >= start', path: ['end'] })
  .openapi('CreateCycleInput')
export const CycleBase = z.strictObject({ name: Title, description: text(20_000), start: IsoDate, end: IsoDate, status: WindowStatus })
export const CyclePatch = CycleBase.partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'en az bir alan' })
  .openapi('CyclePatch')

export const CreateModuleInput = z
  .strictObject({ projectId: Ulid, name: Title, start: IsoDate, end: IsoDate, description: text(20_000).optional(), phaseId: Ulid.optional(), lead: Actor.optional(), visibility: Visibility.optional() })
  .refine(dateRange, { message: 'end >= start', path: ['end'] })
  .openapi('CreateModuleInput')
export const ModulePatch = z
  .strictObject({ name: Title, description: text(20_000), start: IsoDate, end: IsoDate, status: z.enum(['planned', 'active', 'paused', 'done']), phaseId: Ulid.nullable(), lead: Actor.nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'en az bir alan' })
  .openapi('ModulePatch')
