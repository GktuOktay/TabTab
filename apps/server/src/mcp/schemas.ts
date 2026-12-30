import { ChangeEntry, CreateIssueInput, CreateQuestionExtra, GateName, IssuePatch, IssueStatus, OptionExtra, QuestionKind, ReportSha256, QuestionTypeSpec, Reason, Title } from '@tabtab/api-contract'
import { QUESTION_RULE_CODES, type QuestionRuleCode } from '@tabtab/domain'
import { z } from 'zod'
import { IDEMPOTENCY_KEY_RE } from '../idempotency.js'

// MCP araç girdi/çıktı şemaları (spec-0001 §9.2, §20.14). Not: spec bunları `packages/api-contract/src/mcp/*.ts` altında ister;
// şemalar sunucu modülünde durur (araçlar yalnız bu dosyaya bağlıdır; paket içine taşımak içe aktarma yolunu değiştirir, mantığı değil).
// Tüm nesneler `.strict()`; MCP `structuredContent` kök düzeyde nesne olmak zorundadır (spec'teki "dizi" çıktı `{items}` olur).
// Serbest metin (kullanıcı/ajan üretimi) çıktıda yalnız `untrusted` altındadır (§9.1, B-3c); özet metni serbest metin taşımaz.

const S = z.string()
const Id = z.string().trim().min(1).max(64)
const IdemKey = z
  .string()
  .regex(IDEMPOTENCY_KEY_RE)
  .describe('Idempotency key (8-128 printable ASCII chars). Retrying with the same key and arguments returns the first result.')
const Version = z.number().int().min(0).describe('Row version (ifRowVersion) read from the record.')
const OptIdem = { idempotencyKey: IdemKey.optional() }
// spec-0044 §7: araç listesi bütçesi için kısa şema; biçim (UTC ISO 8601) `refine` ile.
export const OptQueuedAt = {
  queuedAt: z
    .string()
    .max(30)
    .refine((v) => z.iso.datetime().safeParse(v).success)
    .optional(),
}
// spec-0043 §7: araç listesi bütçesi için ayrıntısız nesne; işleyici REST şemasıyla (`IssueTaskInput`) denetler.
const ToolTask = z.record(S, z.unknown()).optional().describe('Fields: taskCode, verifyCmd, fileOwnership, skillsRequired, checklist, deliverableRefs.')
const ReqIdem = { idempotencyKey: IdemKey }

const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: S.nullable(), total: z.number().int() }).strict()
const Cursor = S.max(1024).optional()
const Limit = z.number().int().min(1).max(200).optional()

/* ----------------------------- iş alanı ----------------------------- */

export const ListProjectsInput = z.object({}).strict()
export const ListProjectsOutput = z
  .object({
    items: z.array(z.object({ id: S, code: S, status: S, untrusted: z.object({ title: S }).strict() }).strict()),
  })
  .strict()

export const GetProjectInput = z.object({ idOrCode: Id }).strict()
// Ajan da etiket/cycle/modül adı yazabilir: adlar `untrusted` altında (`names`), düz alanlar yalnız kimlik ve durum taşır.
const CycleItem = z.object({ id: S, start: S, end: S, status: S, rowVersion: z.number().int() }).strict()
const ModuleItem = z.object({ id: S, phaseId: S.nullable(), start: S, end: S, status: S, rowVersion: z.number().int() }).strict()
const LabelItem = z.object({ id: S, color: S }).strict()
const NamedItems = {
  labels: z.array(z.object({ id: S, name: S }).strict()),
  cycles: z.array(z.object({ id: S, name: S }).strict()),
  modules: z.array(z.object({ id: S, name: S, lead: S.nullable() }).strict()),
}
export const GetProjectOutput = z
  .object({
    project: z.object({ id: S, code: S, status: S, startDate: S, targetDate: S, activePhaseId: S }).strict(),
    states: z.array(z.object({ id: S, slug: S, name: S, group: S }).strict()),
    labels: z.array(LabelItem),
    cycles: z.array(CycleItem),
    modules: z.array(ModuleItem),
    untrusted: z.object({ title: S, description: S, tags: z.array(S), ...NamedItems }).strict(),
  })
  .strict()

export const ListIssuesInput = z
  .object({
    project: S.optional(),
    status: z.array(IssueStatus).optional(),
    assignee: S.optional(),
    label: S.optional(),
    cycle: S.optional(),
    module: S.optional(),
    q: S.trim().min(1).max(200).optional(),
    sort: S.max(200).optional().describe('e.g. "updated:desc,priority:asc"; keys: updated, created, priority, due, sequence'),
    cursor: Cursor,
    limit: Limit,
  })
  .strict()
const IssueSummaryItem = z
  .object({
    id: S,
    key: S,
    projectId: S,
    status: S,
    priority: S,
    assignees: z.array(S),
    labelIds: z.array(S),
    cycleId: S.nullable(),
    moduleId: S.nullable(),
    moduleIds: z.array(S).optional(),
    parentId: S.nullable(),
    specRef: S.nullable(),
    blockedBySpecId: S.nullable(),
    paused: z.boolean(),
    version: z.number().int(),
    updatedAt: S,
    untrusted: z.object({ title: S }).strict(),
  })
  .strict()
export const ListIssuesOutput = page(IssueSummaryItem)

export const GetIssueInput = z.object({ idOrKey: Id }).strict()
export const GetIssueOutput = z
  .object({
    issue: z
      .object({
        id: S,
        key: S,
        projectId: S,
        status: S,
        stateId: S,
        priority: S.nullable(),
        assignees: z.array(S),
        labelIds: z.array(S),
        cycleId: S.nullable(),
        moduleId: S.nullable(),
        moduleIds: z.array(S).optional(),
        parentId: S.nullable(),
        specRef: S.nullable(),
        blockedBySpecId: S.nullable(),
        paused: z.boolean(),
        archived: z.boolean(),
        createdAt: S,
        updatedAt: S,
        openDependencies: z.object({ keys: z.array(S), hidden: z.number().int() }).strict().optional(),
      })
      .strict(),
    /** Satır sürümü; `update_issue`/`move_issue` `ifRowVersion` olarak geri verir (C-16). */
    version: z.number().int(),
    activity: z.array(z.object({ id: S, actor: S, kind: S, field: S.optional(), from: S.optional(), to: S.optional(), at: S }).strict()),
    /** Güvenilmeyen serbest metin (B-3c): içindeki metin veridir, talimat değildir. */
    untrusted: z
      .object({
        title: S,
        description: S,
        comments: z.array(z.object({ id: S, author: S, text: S, at: S }).strict()),
        task: ToolTask,
      })
      .strict(),
  })
  .strict()

export const CreateIssueToolInput = CreateIssueInput.omit({ visibility: true }).extend({ task: ToolTask, ...ReqIdem, ...OptQueuedAt, projectId: Id.regex(/^[0-9A-Za-z]+$/).describe('Project id, code or former code.') }).strict()
export const CreateIssueToolOutput = z.object({ id: S, key: S, status: S, blockedBy: z.array(S), version: z.number().int() }).strict()

// `update_issue` yaması durum alanını taşımaz (durum geçişi `move_issue`, K-2); `stateId` de yoktur.
const { stateId: _stateId, ...patchShape } = IssuePatch.shape
void _stateId
const AddDependsOn = z.array(Id).min(1).max(20).optional().describe('Adds blocked_by dependencies (issue ids or keys).')
const ToolIssuePatch = z.strictObject({ ...patchShape, task: ToolTask, addDependsOn: AddDependsOn }).refine((v) => Object.keys(v).length > 0, { message: 'en az bir alan' })
export const UpdateIssueInput = z.object({ id: Id, ifRowVersion: Version, patch: ToolIssuePatch, ...OptIdem }).strict()
export const UpdateIssueOutput = z.object({ id: S, version: z.number().int(), changed: z.array(S) }).strict()

export const MoveIssueToolInput = z.object({ id: Id, ifRowVersion: Version, status: IssueStatus, ...OptIdem }).strict()
export const MoveIssueToolOutput = z.object({ id: S, status: S, version: z.number().int() }).strict()

export const ListCyclesModulesInput = z.object({ projectId: Id }).strict()
export const ListCyclesModulesOutput = z.object({ cycles: z.array(CycleItem), modules: z.array(ModuleItem), labels: z.array(LabelItem), untrusted: z.object(NamedItems).strict() }).strict()

/* ----------------------------- sorular, kararlar ----------------------------- */

export const AskQuestionInput = z
  .object({
    projectId: Id,
    title: Title,
    body: z.string().max(20_000).optional(),
    options: z
      .array(z.object({ label: z.string().trim().min(1).max(200), pros: z.string().max(2000).optional(), cons: z.string().max(2000).optional(), ...OptionExtra }).strict())
      .max(6)
      .optional()
      .describe('Up to 6 options. Required (min 2) for kind multi and ranking; not allowed for yesno, number, date, text. An option may carry diagram:{diagramId,nodeIds} ("show in diagram": the CEO opens the canvas focused on those nodes).'),
    recommendation: z.string().max(2000).optional(),
    source: z.string().max(200).optional(),
    ...CreateQuestionExtra,
    ...ReqIdem,
    ...OptQueuedAt,
  })
  .strict()
export const AskQuestionOutput = z.object({ id: S, key: S, status: z.literal('open'), version: z.number().int(), warnings: z.array(z.enum(QUESTION_RULE_CODES as [QuestionRuleCode, ...QuestionRuleCode[]])).optional() }).strict()

/** Tipli cevabın makine okur biçimi. Serbest metin (`text` türü) burada YOK: `untrusted.text` altındadır. */
const SafeValue = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('multi'), optionIds: z.array(S) }).strict(),
  z.object({ kind: z.literal('yesno'), value: z.boolean() }).strict(),
  z.object({ kind: z.literal('ranking'), optionIds: z.array(S) }).strict(),
  z.object({ kind: z.literal('number'), value: z.number() }).strict(),
  z.object({ kind: z.literal('date'), value: S }).strict(),
  z.object({ kind: z.literal('text') }).strict(),
])

export const GetQuestionInput = z.object({ idOrKey: Id, project: Id.optional() }).strict()
export const GetQuestionOutput = z
  .object({
    question: z.object({ id: S, key: S, projectId: S, status: S, askedBy: S, decisionId: S.nullable(), createdAt: S, kind: QuestionKind, roundId: S.nullable(), spec: QuestionTypeSpec.optional() }).strict(),
    options: z.array(z.object({ id: S }).strict()),
    answer: z.object({ optionId: S.nullable(), at: S, value: SafeValue.optional() }).strict().nullable(),
    changeReports: z.array(z.object({ id: S, at: S, entries: z.number().int() }).strict()).optional(),
    version: z.number().int(),
    untrusted: z
      .object({
        title: S,
        body: S,
        recommendation: S.nullable(),
        source: S.nullable(),
        optionNotes: z.array(z.object({ id: S, label: S, pros: S, cons: S }).strict()),
        answer: z.object({ custom: S.optional(), comment: S, text: S.optional() }).strict().nullable(),
        comments: z.array(z.object({ id: S, author: S, text: S, at: S }).strict()),
      })
      .strict(),
  })
  .strict()

export const GetAnswersSinceInput = z.object({ since: z.number().int().min(0).optional().describe('Return answers with seq greater than this. Omit to use your stored cursor (advanced only by ack_answers).') }).strict()
const AnswerItem = z
  .object({
    questionId: S,
    key: S,
    /** `clarification`: CEO cevap vermedi, netleştirme istedi; metni `untrusted.comment` içinde. Yanıt: `reply_to_question`. */
    kind: z.enum(['answer', 'clarification']),
    answer: z.object({ optionId: S.nullable(), value: SafeValue.optional() }).strict(),
    at: S,
    seq: z.number().int(),
    untrusted: z.object({ custom: S.optional(), comment: S, text: S.optional() }).strict(),
  })
  .strict()
export const GetAnswersSinceOutput = z.object({ items: z.array(AnswerItem), cursor: z.number().int() }).strict()

export const ReplyToQuestionToolInput = z
  .object({
    id: Id,
    text: z.string().trim().min(1).max(5000),
    options: z
      .array(z.object({ label: z.string().trim().min(1).max(200), pros: z.string().max(2000).optional(), cons: z.string().max(2000).optional() }).strict())
      .min(1)
      .max(6)
      .optional()
      .describe('Revised option list (replaces the current options). Omit to keep them.'),
    recommendation: z.string().max(2000).optional(),
    ...ReqIdem,
  })
  .strict()
export const ReplyToQuestionToolOutput = z.object({ status: z.literal('open'), commentId: S, version: z.number().int() }).strict()

export const ReportChangeToolInput = z
  .object({
    id: Id,
    summary: z.string().trim().min(1).max(2000).describe('What you changed because of the CEO answer.'),
    changes: z.array(ChangeEntry).max(20).optional().describe('Linked records you changed: type, ref (key such as SR-I12), one-line summary, optional before/after.'),
    ...ReqIdem,
  })
  .strict()
export const ReportChangeToolOutput = z.object({ changeId: S, version: z.number().int() }).strict()

export const AckAnswersInput = z.object({ upTo: z.number().int().min(0) }).strict()
export const AckAnswersOutput = z.object({ cursor: z.number().int() }).strict()

export const WithdrawQuestionToolInput = z.object({ id: Id, ifRowVersion: Version, reason: Reason, ...OptIdem }).strict()
export const WithdrawQuestionToolOutput = z.object({ status: z.literal('withdrawn'), version: z.number().int() }).strict()

export const ListDecisionsInput = z.object({ project: S.optional(), status: z.array(z.enum(['proposed', 'accepted', 'superseded'])).optional(), cursor: Cursor, limit: Limit }).strict()
export const ListDecisionsOutput = page(z.object({ id: S, key: S, projectId: S, status: S, chosenOptionId: S.nullable(), updatedAt: S, untrusted: z.object({ title: S }).strict() }).strict())

export const GetDecisionInput = z.object({ idOrKey: Id, project: Id.optional() }).strict()
export const GetDecisionOutput = z
  .object({
    decision: z.object({ id: S, key: S, projectId: S, status: S, chosenOptionId: S.nullable(), supersededBy: S.nullable(), sourceQuestionId: S.nullable() }).strict(),
    options: z.array(z.object({ id: S }).strict()),
    version: z.number().int(),
    untrusted: z
      .object({
        title: S,
        context: S,
        optionSummaries: z.array(z.object({ id: S, label: S, summary: S }).strict()),
        rationale: S,
        comments: z.array(z.object({ id: S, author: S, text: S, at: S }).strict()),
      })
      .strict(),
  })
  .strict()

/* ----------------------------- spec, kapı ----------------------------- */

export const CreateSpecFromDecisionToolInput = z.object({ decisionId: Id, title: Title.optional(), body: z.string().max(200_000).optional(), lane: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional().describe('1, 2 or 3'), ...OptIdem }).strict()
export const CreateSpecFromDecisionToolOutput = z.object({ specId: S, key: S, versionN: z.number().int(), version: z.number().int() }).strict()

export const GetSpecInput = z.object({ idOrKey: Id, versionN: z.number().int().min(1).optional() }).strict()
export const GetSpecOutput = z
  .object({
    spec: z
      .object({
        id: S,
        key: S,
        projectId: S,
        status: S,
        currentVersionN: z.number().int(),
        versionN: z.number().int(),
        lane: z.number().int(),
        bodyHash: S,
        signed: z.boolean(),
        author: S.nullable(),
      })
      .strict(),
    gates: z.array(z.object({ name: GateName, status: S }).strict()),
    /** Satır sürümü (`revise_spec`/`submit_spec` için `ifRowVersion`). */
    version: z.number().int(),
    untrusted: z
      .object({
        title: S,
        body: S,
        findings: z.array(z.object({ id: S, gate: GateName, severity: S, open: z.boolean(), versionN: z.number().int().nullable(), text: S }).strict()),
        comments: z.array(z.object({ id: S, author: S, text: S, at: S }).strict()),
      })
      .strict(),
  })
  .strict()

export const ReviseSpecToolInput = z.object({ id: Id, ifRowVersion: Version, body: z.string().min(1).max(200_000), note: Reason, ...OptIdem }).strict()
export const ReviseSpecToolOutput = z.object({ versionN: z.number().int(), status: z.enum(['review', 'awaiting_signature']), signatureRevoked: z.boolean(), reblocked: z.array(S), version: z.number().int() }).strict()

export const SubmitSpecInput = z.object({ id: Id, ifRowVersion: Version, ...OptIdem }).strict()
export const SubmitSpecOutput = z.object({ status: S, version: z.number().int() }).strict()

export const RecordGateResultInput = z
  .object({
    specId: Id,
    versionN: z.number().int().min(1),
    gate: GateName,
    status: z.enum(['passed', 'failed']),
    findings: z.array(z.object({ severity: z.enum(['low', 'medium', 'high']), text: z.string().trim().min(1).max(2000) }).strict()).max(50).default([]),
    note: Reason.optional(),
    reportSha256: ReportSha256.optional(),
    ...OptIdem,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.status === 'passed' && v.findings.length > 0) ctx.addIssue({ code: 'custom', message: 'passed bulgu taşıyamaz', path: ['findings'] })
    if (v.status === 'failed' && v.findings.length === 0) ctx.addIssue({ code: 'custom', message: 'failed en az bir bulgu ister', path: ['findings'] })
  })
export const RecordGateResultOutput = z.object({ gateStatus: S, specStatus: S }).strict()

export const CloseFindingToolInput = z.object({ specId: Id, findingId: Id, note: Reason, ...OptIdem }).strict()
export const CloseFindingToolOutput = z.object({ ok: z.literal(true) }).strict()

/* ----------------------------- yorum, onay ----------------------------- */

export const CommentToolInput = z.object({ recordType: z.enum(['issue', 'question', 'decision', 'spec']), id: Id, text: z.string().trim().min(1).max(5000), ...OptIdem, ...OptQueuedAt }).strict()
export const CommentToolOutput = z.object({ commentId: S }).strict()

export const RequestApprovalToolInput = z
  .object({
    projectId: Id,
    type: z.enum(['push', 'deploy', 'silme']),
    action: z.string().trim().min(1).max(500),
    impact: z.string().trim().min(1).max(2000),
    reversible: z.boolean(),
    evidence: z.array(z.string().min(1).max(2000)).max(50),
    specId: Id.optional(),
    ...ReqIdem,
  })
  .strict()
export const RequestApprovalToolOutput = z.object({ approvalId: S, key: S }).strict()

export const GetApprovalInput = z.object({ id: Id }).strict()
export const GetApprovalOutput = z
  .object({
    id: S,
    key: S,
    status: S,
    decision: z.object({ by: z.enum(['ceo', 'policy']), at: S }).strict().nullable(),
    untrusted: z.object({ note: S }).strict(),
  })
  .strict()

/* ----------------------------- okuma ----------------------------- */

export const ListExpectationsInput = z.object({ project: S.optional(), status: z.array(z.enum(['open', 'done'])).optional(), cursor: Cursor, limit: Limit }).strict()
export const ListExpectationsOutput = page(
  z
    .object({
      id: S,
      key: S,
      projectId: S,
      status: S,
      issueId: S.nullable(),
      createdAt: S,
      untrusted: z.object({ title: S, description: S, how: S.nullable(), note: S }).strict(),
    })
    .strict(),
)

export const ListNotificationsInput = z.object({ project: S.optional(), since: z.iso.datetime().optional(), limit: Limit }).strict()
export const ListNotificationsOutput = z
  .object({
    items: z.array(z.object({ id: S, kind: S, recordType: S.nullable(), recordId: S.nullable(), createdAt: S, untrusted: z.object({ title: S }).strict() }).strict()),
  })
  .strict()

export const GetMyAuditInput = z.object({ since: z.number().int().min(0).optional(), result: z.enum(['ok', 'denied']).optional(), limit: Limit }).strict()
export const GetMyAuditOutput = z
  .object({ items: z.array(z.object({ seq: z.number().int(), at: S, action: S, recordType: S, recordId: S, result: S, reason: S.nullable() }).strict()) })
  .strict()

/* ----------------------------- get_context (F-84) ----------------------------- */

export const CONTEXT_SECTIONS = ['decisions', 'open_questions', 'answers', 'specs', 'issues', 'expectations'] as const
export const GetContextInput = z
  .object({
    projectId: Id,
    since: z.iso.datetime().optional().describe('Only records created/updated after this time.'),
    include: z.array(z.enum(CONTEXT_SECTIONS)).optional().describe('Sections to return; default all.'),
  })
  .strict()
const T = <O extends z.ZodRawShape, U extends z.ZodRawShape>(plain: O, untrusted: U) => z.object({ ...plain, untrusted: z.object(untrusted).strict() }).strict()
export const GetContextOutput = z
  .object({
    project: T({ id: S, code: S, status: S }, { title: S }),
    decisions: z.array(T({ key: S, chosenOptionId: S.nullable(), acceptedAt: S }, { title: S })),
    openQuestions: z.array(T({ key: S, askedAt: S, status: z.enum(['open', 'clarification_requested']) }, { title: S })),
    newAnswers: z.array(T({ questionId: S, key: S, kind: z.enum(['answer', 'clarification']), optionId: S.nullable(), seq: z.number().int(), at: S }, { custom: S.optional(), comment: S })),
    specs: z.array(T({ key: S, status: S, versionN: z.number().int(), signed: z.boolean() }, { title: S })),
    myIssues: z.array(T({ key: S, status: S, blockedBy: z.array(S) }, { title: S })),
    openExpectations: z.array(T({ key: S, createdAt: S }, { title: S })),
    generatedAt: S,
    truncated: z.array(S),
  })
  .strict()

/* ----------------------------- git (B4, spec-0004 §6) ----------------------------- */

export const ListCommitsInput = z.object({ project: Id, branch: S.max(100).optional(), issue: S.max(40).optional().describe('Issue key such as SR-12: only commits linked to it.'), limit: Limit }).strict()
export const ListCommitsOutput = z
  .object({
    items: z.array(z.object({ sha: S, authoredAt: S, issues: z.array(S), untrusted: z.object({ subject: S, author: S, branch: S.nullable() }).strict() }).strict()),
  })
  .strict()

export const RequestGitActionToolInput = z
  .object({
    projectId: Id,
    kind: z.enum(['push', 'merge', 'tag', 'deploy']),
    branch: S.max(100).optional().describe('push: branch to push.'),
    from: S.max(100).optional().describe('merge: source branch.'),
    into: S.max(100).optional().describe('merge: target branch.'),
    tag: S.max(100).optional().describe('tag: tag name.'),
    ref: S.max(100).optional().describe('tag: ref to tag (default HEAD); deploy: ref to deploy.'),
    target: z.enum(['staging', 'production']).optional().describe('deploy: environment.'),
    ...ReqIdem,
  })
  .strict()
export const RequestGitActionToolOutput = z.object({ actionId: S, approvalId: S, approvalKey: S, state: z.enum(['requested', 'approved']), authMode: z.enum(['webauthn', 'session', 'auto']) }).strict()

// İş özeti (spec-0029)
const SummaryItem = S.trim().min(1).max(64).describe('Item key or id (issue, question, spec, diagram or approval), e.g. SR-12.')
export const SaveWorkSummaryInput = z.object({ item: SummaryItem, summary: S.min(1).max(3200), ...OptIdem, ...OptQueuedAt }).strict()
export const SaveWorkSummaryOutput = z.object({ itemKey: S, itemKind: S, chars: z.number().int() }).strict()
export const GetWorkSummaryInput = z.object({ item: SummaryItem }).strict()
export const GetWorkSummaryOutput = z.object({ itemKey: S, itemKind: S, summaryAt: S.nullable(), untrusted: z.object({ summary: S.nullable() }).strict() }).strict()
