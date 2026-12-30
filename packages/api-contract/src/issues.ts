import { z, Ulid, IsoDate, IsoDateTime, RowVersion, IssueStatus, Priority, RelationType, Title, Body, Actor, CommentText, Reason, Visibility } from './common.js'
import { baseShape } from './projects.js'
import { PageQuery, ProjectFilter, CsvList, DateBound, pageOf, sortOf } from './pagination.js'

export const IssueRelation = z.strictObject({ type: RelationType, issueId: Ulid }).openapi('IssueRelation')
export const IssueComment = z.strictObject({ id: Ulid, author: Actor, text: z.string(), at: IsoDateTime, visibility: z.enum(['internal', 'customer']).optional(), edited: z.boolean().optional() }).openapi('IssueComment')
export const IssueActivity = z
  .strictObject({
    id: Ulid,
    actor: Actor,
    kind: z.enum(['created', 'updated', 'comment', 'relation', 'archived']),
    field: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    at: IsoDateTime,
  })
  .openapi('IssueActivity')
/** Birleşik etkinlik akışı (denetim günlüğü + yorumlar): kim, hangi kanaldan, hangi alan eskiden yeniye. */
export const ActivityChange = z.strictObject({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() }).openapi('ActivityChange')
export const ActivityEntry = z
  .strictObject({
    id: z.string(),
    at: IsoDateTime,
    kind: z.enum(['created', 'changed', 'comment', 'relation', 'archived']),
    actor: z.strictObject({ kind: z.enum(['ceo', 'agent', 'system']), id: z.string(), name: z.string() }),
    via: z.enum(['rest', 'mcp', 'job', 'cli']),
    summary: z.string(),
    changes: z.array(ActivityChange),
    text: z.string().optional(),
  })
  .openapi('ActivityEntry')
export const ActivityQuery = z.strictObject({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).optional() }).openapi('ActivityQuery')
export const ActivityPage = z.strictObject({ items: z.array(ActivityEntry), nextCursor: z.string().nullable(), total: z.number().int().min(0) }).openapi('ActivityPage')
export const IssueRef = z.strictObject({ kind: z.enum(['spec', 'question', 'decision', 'delivery', 'doc']), id: z.string(), label: z.string() }).openapi('IssueRef')
export const IssueAttachment = z.strictObject({ id: z.string(), name: z.string(), size: z.string(), at: z.string() }).openapi('IssueAttachment')

/* ---------- spec-0043: görev alanları ---------- */

/** Tek satır: denetim, yön ve görünmez karakter ile satır ayırıcı yok. */
const NOT_ONE_LINE = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const listItem = (max: number) => z.string().min(1).max(max)
const taskFields = {
  taskCode: z.string().min(1).max(32),
  verifyCmd: z.string().min(1).max(500).refine((v) => !NOT_ONE_LINE.test(v), { message: 'tek satır; denetim ve yön karakteri yok' }).openapi({ description: 'Tek satır. TabTab çalıştırmaz.' }),
  fileOwnership: z.array(listItem(300)).max(100),
  skillsRequired: z.array(listItem(100)).max(30),
  checklist: z.array(z.strictObject({ kind: z.enum(['dor', 'dod']), text: listItem(300), done: z.boolean() })).max(50),
  deliverableRefs: z.array(listItem(500)).max(50),
}
export const IssueTask = z.strictObject(taskFields).partial().openapi('IssueTask')
/** Gönderilen alt alan bütünüyle değişir, gönderilmeyen kalır; `null` ya da boş dizi temizler. */
export const IssueTaskInput = z
  .strictObject({
    taskCode: taskFields.taskCode.nullable(),
    verifyCmd: taskFields.verifyCmd.nullable(),
    fileOwnership: taskFields.fileOwnership.nullable(),
    skillsRequired: taskFields.skillsRequired.nullable(),
    checklist: taskFields.checklist.nullable(),
    deliverableRefs: taskFields.deliverableRefs.nullable(),
  })
  .partial()
  .openapi('IssueTaskInput')
export const OpenDependencies = z.strictObject({ keys: z.array(z.string()), hidden: z.number().int().min(0) }).openapi('OpenDependencies')

/** `status` her zaman `issue_state.slug`, `stateId` ayrı (§20.9). */
export const Issue = z
  .strictObject({
    ...baseShape,
    status: IssueStatus,
    stateId: z.string(),
    description: z.string(),
    priority: Priority,
    /** §20.9: tek atanan (`assignee` yazılır); dizi biçimi en çok 1 öğe taşır. */
    assignees: z.array(Actor).max(1),
    labelIds: z.array(z.string()),
    cycleId: Ulid.nullable(),
    /** Birincil modül (`moduleIds[0]`). */
    moduleId: Ulid.nullable(),
    /** Modül kümesi (tam küme; `IssuePatch.moduleIds` ile yazılır). */
    moduleIds: z.array(Ulid).optional(),
    estimate: z.number(),
    startDate: IsoDate.nullable(),
    dueDate: IsoDate.nullable(),
    parentId: Ulid.nullable(),
    relations: z.array(IssueRelation),
    refs: z.array(IssueRef),
    attachments: z.array(IssueAttachment),
    comments: z.array(IssueComment),
    activity: z.array(IssueActivity),
    paused: z.boolean(),
    archived: z.boolean(),
    sequence: z.number().int(),
    workPackageId: Ulid.nullable(),
    specRef: z.string().nullable(),
    blockedBySpecId: Ulid.nullable().optional(),
    blockedPrevStatus: IssueStatus.nullable().optional(),
    /** Kanban elle sıra anahtarı (kesirli dizin). */
    sortKey: z.string().optional(),
    /** Yorum sayısı (SQL sayımı; liste satırında yorumlar yokken kartta gösterilir). */
    commentCount: z.number().int().min(0).optional(),
    /** spec-0043: açık bağımlılıklar; müşteri görünümünde yok. */
    openDependencies: OpenDependencies.optional(),
    /** spec-0043: yalnız ayrıntıda; müşteri görünümünde yok. */
    task: IssueTask.optional(),
  })
  .openapi('Issue')

/** Liste satırı: ağır alanlar (açıklama, ilişki, yorum, etkinlik, ek, ref) yok. */
export const IssueSummary = Issue.omit({ description: true, relations: true, refs: true, attachments: true, comments: true, activity: true, task: true }).openapi('IssueSummary')

/* ---------- istekler ---------- */

const issueFields = {
  title: Title,
  body: Body,
  priority: Priority,
  assignee: Actor.nullable(),
  labels: z.array(Ulid).max(50),
  cycleId: Ulid.nullable(),
  moduleIds: z.array(Ulid).max(20),
  estimate: z.number().min(0).max(10_000),
  startDate: IsoDate.nullable(),
  due: IsoDate.nullable(),
  paused: z.boolean(),
  specRef: z.string().min(1).max(64).nullable(),
  parentId: Ulid.nullable(),
}

export const CreateIssueInput = z
  .strictObject({
    projectId: Ulid,
    title: Title,
    body: issueFields.body.optional(),
    status: IssueStatus.optional(),
    priority: Priority.optional(),
    assignee: Actor.optional(),
    labels: issueFields.labels.optional(),
    cycleId: Ulid.optional(),
    moduleIds: issueFields.moduleIds.optional(),
    moduleId: Ulid.optional(),
    parentId: Ulid.optional(),
    specRef: z.string().min(1).max(64).optional(),
    due: IsoDate.optional(),
    estimate: issueFields.estimate.optional(),
    /** Yalnız CEO için kabul edilir (§20.7). */
    visibility: Visibility.optional(),
    task: IssueTaskInput.optional(),
  })
  .openapi('CreateIssueInput')

/**
 * Durum hariç alanlar; `stateId` K-2 kuralından geçer. `labels`/`moduleIds` tam küme, değiştirir (`moduleIds` sıralıdır,
 * ilk öğe birincil). `moduleId` tek başına kümeyi silmez: birincili değiştirir ve kümede tutar; `null` yalnız birincili çıkarır.
 */
export const IssuePatch = z
  .strictObject({
    title: issueFields.title,
    body: issueFields.body,
    priority: issueFields.priority,
    assignee: issueFields.assignee,
    labels: issueFields.labels,
    cycleId: issueFields.cycleId,
    moduleIds: issueFields.moduleIds,
    moduleId: Ulid.nullable(),
    estimate: issueFields.estimate,
    startDate: issueFields.startDate,
    due: issueFields.due,
    paused: issueFields.paused,
    specRef: issueFields.specRef,
    stateId: z.string().min(1),
    /** Kanban yerleşimi: kartın hemen üstündeki / altındaki komşu iş (null = ucu). Sunucu `sortKey`'i üretir. */
    position: z.strictObject({ after: Ulid.nullable(), before: Ulid.nullable() }),
    task: IssueTaskInput,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'en az bir alan' })
  .openapi('IssuePatch')

export const CreateIssueResponse = Issue.extend({ blockedBy: z.array(z.string()) }).openapi('CreateIssueResponse')
export const PatchIssueResponse = z.strictObject({ issue: Issue, changed: z.array(z.string()) }).openapi('PatchIssueResponse')

export const MoveIssueInput = z
  .union([z.strictObject({ status: IssueStatus }), z.strictObject({ stateId: z.string().min(1) })])
  .openapi('MoveIssueInput')

export const BulkIssuesInput = z
  .strictObject({
    ids: z.array(Ulid).min(1).max(100),
    patch: IssuePatch,
    ifVersions: z.record(Ulid, RowVersion),
  })
  .openapi('BulkIssuesInput')
export const BulkIssuesResponse = z
  .strictObject({
    changed: z.number().int().min(0),
    results: z.array(z.strictObject({ id: Ulid, ok: z.boolean(), error: z.strictObject({ code: z.string(), detail: z.string() }).optional() })),
  })
  .openapi('BulkIssuesResponse')

export const SetParentInput = z.strictObject({ parentId: Ulid.nullable() }).openapi('SetParentInput')
export const CreateRelationInput = z.strictObject({ type: RelationType, targetId: Ulid }).openapi('CreateRelationInput')
/** `visibility:'internal'`: CEO müşteri-görünür kayda iç yorum yazabilir (§20.7); ajan yorumu her zaman iç. */
export const CreateCommentInput = z.strictObject({ text: CommentText, visibility: z.literal('internal').optional() }).openapi('CreateCommentInput')
export const ArchiveReason = z.strictObject({ reason: Reason.optional() })

/* ---------- sorgu: ?project ?sort ?f.* ---------- */

export const ISSUE_SORT_KEYS = ['updated', 'created', 'priority', 'due', 'sequence', 'name', 'manual'] as const
export const IssueSort = sortOf(ISSUE_SORT_KEYS)

/** Gelişmiş koşullar: JSON `[{"f":"title|key","o":"contains|notContains|equals|notEquals","v":"…"}]` (en çok 8). */
export const IssueCondition = z.strictObject({ f: z.enum(['title', 'key']), o: z.enum(['contains', 'notContains', 'equals', 'notEquals']), v: z.string().min(1).max(200) })
export const IssueConditions = z
  .string()
  .max(2000)
  .transform((raw, ctx) => {
    try {
      const r = z.array(IssueCondition).max(8).safeParse(JSON.parse(raw))
      if (r.success) return r.data
    } catch {
      /* aşağıda hata */
    }
    ctx.addIssue({ code: 'custom', message: 'f.cond' })
    return z.NEVER
  })

export const ListIssuesQuery = PageQuery.extend({
  project: ProjectFilter.optional(),
  'f.status': CsvList.pipe(z.array(IssueStatus)).optional(),
  'f.assignee': CsvList.optional(),
  'f.label': CsvList.optional(),
  'f.cycle': CsvList.optional(),
  'f.module': CsvList.optional(),
  'f.q': z.string().trim().min(1).max(200).optional(),
  /** WP-18: öncelik (virgüllü), güncellenme aralığı, geciken, yalnız üst işler, gelişmiş koşullar. `none` = atanmamış/etiketsiz/cycle yok/modül yok. */
  'f.priority': CsvList.pipe(z.array(z.enum(['urgent', 'high', 'medium', 'low', 'none']))).optional(),
  from: DateBound.optional(),
  to: DateBound.optional(),
  'f.overdue': z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  'f.parent': Ulid.optional(),
  'f.root': z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  'f.cond': IssueConditions.optional(),
  /** spec-0043: açık bağımlılığı olanlar; müşteri görünümünde yok sayılır. */
  'f.locked': z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: IssueSort.optional(),
  archived: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
}).openapi('ListIssuesQuery')

export const IssuePage = pageOf(IssueSummary).openapi('IssuePage')
