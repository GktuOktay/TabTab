import { z, Ulid, IsoDateTime, Title, Body, Reason, Actor } from './common.js'
import { baseShape } from './projects.js'
import { Cursor, PageQuery, ProjectFilter, CsvList, ListSearch, pageOf, sortOf } from './pagination.js'
import { Nonce } from './system.js'
import { ChangeReport, CreateQuestionExtra, OptionExtra, QuestionDraft, QuestionKind, QuestionTypeSpec, RecommendedValue, TypedValue } from './questions-extra.js'

export const Comment = z.strictObject({ id: Ulid, author: Actor, text: z.string(), at: IsoDateTime, visibility: z.enum(['internal', 'customer']).optional() }).openapi('Comment')

export const QuestionOption = z.strictObject({ id: z.string(), label: z.string(), pros: z.string(), cons: z.string(), ...OptionExtra }).openapi('QuestionOption')
export const QuestionAnswer = z
  .strictObject({ optionId: z.string().nullable(), custom: z.string().optional(), comment: z.string(), by: z.literal('ceo'), at: IsoDateTime, value: TypedValue.optional() })
  .openapi('QuestionAnswer')

/** §20.9 C-20: soru durumu `open|answered|withdrawn|converted`; spec-0005: `clarification_requested` = CEO netleştirme istedi (soru açık, top ajanda). */
export const QuestionStatus = z.enum(['open', 'clarification_requested', 'answered', 'withdrawn', 'converted'])
export const Question = z
  .strictObject({
    ...baseShape,
    status: QuestionStatus,
    askedBy: Actor,
    body: z.string(),
    options: z.array(QuestionOption),
    recommendedOptionId: z.string().nullable(),
    answer: QuestionAnswer.nullable(),
    comments: z.array(Comment),
    roundId: z.string().nullable(),
    decisionId: Ulid.nullable(),
    recommendation: z.string().nullable().optional(),
    source: z.string().nullable().optional(),
    rollbackCost: z.string().nullable().optional(),
    withdrawnReason: z.string().nullable().optional(),
    answerSeq: z.number().int().min(1).optional(),
    /** WP-12: soru türü (eksikse `single`), sınırlar, önerilen değer, tur başlığı, CEO taslağı, "cevabınla değiştirdim" kayıtları. */
    kind: QuestionKind.optional(),
    typeSpec: QuestionTypeSpec.optional(),
    recommendedValue: RecommendedValue.nullable().optional(),
    roundTitle: z.string().nullable().optional(),
    draft: QuestionDraft.nullable().optional(),
    changeReports: z.array(ChangeReport).optional(),
  })
  .openapi('Question')

export const DecisionOption = z.strictObject({ id: z.string(), label: z.string(), summary: z.string() }).openapi('DecisionOption')
export const Decision = z
  .strictObject({
    ...baseShape,
    status: z.enum(['proposed', 'accepted', 'superseded']),
    kind: z.enum(['adr', 'karar']),
    context: z.string(),
    options: z.array(DecisionOption),
    criteria: z.array(z.string()),
    scores: z.record(z.string(), z.array(z.number().min(1).max(5))),
    chosenOptionId: z.string().nullable(),
    rationale: z.string(),
    consequences: z.string(),
    supersededBy: Ulid.nullable(),
    sourceQuestionId: Ulid.nullable(),
    /** WP-18: kaynak sorunun anahtarı (liste "Kaynak soru" bağlantısı tüm soruları çekmesin). */
    sourceQuestionKey: z.string().nullable().optional(),
    comments: z.array(Comment),
    /** ADR-0009: kaynak sistemde (BookStack) verilmiş karar; kaynak ve zamanı. */
    decided: z.strictObject({ source: z.string(), at: z.string().nullable() }).nullable().optional(),
    /** Başlığı gövdeden türetilen karar için özgün başlık (örn. "Karar Kaydı"). */
    originalTitle: z.string().nullable().optional(),
  })
  .openapi('Decision')

/* ---------- istekler ---------- */

const OptionInput = z.strictObject({ label: z.string().trim().min(1).max(200), pros: z.string().max(2000).optional(), cons: z.string().max(2000).optional(), ...OptionExtra })

export const CreateQuestionInput = z
  .strictObject({
    projectId: Ulid,
    title: Title,
    body: Body.optional(),
    options: z.array(OptionInput).max(6).optional(),
    recommendation: z.string().max(2000).optional(),
    source: z.string().max(200).optional(),
    ...CreateQuestionExtra,
  })
  .openapi('CreateQuestionInput')
export const CreateQuestionResponse = z.strictObject({ id: Ulid, key: z.string() }).openapi('CreateQuestionResponse')

/** `optionId` ya da `custom` (biri zorunlu, ikisi birden olmaz). */
export const AnswerQuestionInput = z
  .strictObject({ optionId: z.string().min(1).optional(), custom: z.string().trim().min(1).max(5000).optional(), comment: z.string().max(5000).optional() })
  .refine((v) => (v.optionId === undefined) !== (v.custom === undefined), { message: 'optionId ya da custom (yalnız biri)' })
  .openapi('AnswerQuestionInput')
/** spec-0005: CEO cevap vermeden netleştirme ister (ya da geri soru sorar); metin yorum dizisine ve ajan akışına düşer. */
export const RequestClarificationInput = z.strictObject({ text: z.string().trim().min(1).max(5000) }).openapi('RequestClarificationInput')
/** spec-0005: ajan netleştirmeyi yorumla yanıtlar; isteğe bağlı şık/öneri revizyonu. Ajan cevaplayamaz. */
export const ReplyToQuestionInput = z
  .strictObject({ text: z.string().trim().min(1).max(5000), options: z.array(OptionInput).min(1).max(6).optional(), recommendation: z.string().max(2000).optional() })
  .openapi('ReplyToQuestionInput')
export const WithdrawQuestionInput = z.strictObject({ reason: Reason }).openapi('WithdrawQuestionInput')

export const AnswerItem = z
  .strictObject({
    questionId: Ulid,
    key: z.string(),
    /** `clarification`: cevap değil, CEO'nun netleştirme isteği (metin `answer.comment`'ta). Eksikse `answer`. */
    kind: z.enum(['answer', 'clarification']).optional(),
    answer: z.strictObject({ optionId: z.string().nullable().optional(), custom: z.string().optional(), comment: z.string(), value: TypedValue.optional() }),
    at: IsoDateTime,
    seq: z.number().int().min(1),
  })
  .openapi('AnswerItem')
export const AnswersQuery = z.strictObject({ since: z.coerce.number().int().min(0).optional() }).openapi('AnswersQuery')
export const AnswersResponse = z.strictObject({ items: z.array(AnswerItem), cursor: z.number().int().min(0) }).openapi('AnswersResponse')
export const AckAnswersInput = z.strictObject({ upTo: z.number().int().min(0) }).openapi('AckAnswersInput')
export const AckAnswersResponse = z.strictObject({ cursor: z.number().int().min(0) }).openapi('AckAnswersResponse')

export const AcceptDecisionInput = z.strictObject({ optionId: z.string().min(1), nonce: Nonce.optional(), assertion: z.unknown().optional() }).openapi('AcceptDecisionInput')
export const SupersedeDecisionInput = z
  .strictObject({
    title: Title,
    context: z.string().max(20_000),
    options: z.array(z.strictObject({ label: z.string().trim().min(1).max(200), summary: z.string().max(2000) })).min(1).max(10),
    nonce: Nonce.optional(),
    assertion: z.unknown().optional(),
  })
  .openapi('SupersedeDecisionInput')
export const CreateSpecFromDecisionInput = z
  .strictObject({ title: Title.optional(), body: z.string().max(200_000).optional(), lane: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() })
  .openapi('CreateSpecFromDecisionInput')

export const CommentableType = z.enum(['questions', 'decisions', 'specs'])

/* ---------- sorgular ---------- */
export const QUESTION_SORT_KEYS = ['updated', 'created', 'name', 'key'] as const
export const ListQuestionsQuery = z
  .strictObject({
    project: ProjectFilter.optional(),
    'f.status': CsvList.pipe(z.array(QuestionStatus)).optional(),
    /** WP-18: faz kimliği (`none` = fazsız), soran, metin arama, `created_at` aralığı, sıralama. */
    'f.phase': CsvList.optional(),
    'f.asker': CsvList.optional(),
    /** Soru turu anahtarı (WP-12): turdaki sorular. */
    'f.round': z.string().min(1).max(80).optional(),
    ...ListSearch,
    sort: sortOf(QUESTION_SORT_KEYS).optional(),
    cursor: Cursor.optional(),
    limit: PageQuery.shape.limit,
  })
  .openapi('ListQuestionsQuery')
export const ListDecisionsQuery = PageQuery.extend({
  ...ListSearch,
  sort: sortOf(QUESTION_SORT_KEYS).optional(),
  project: ProjectFilter.optional(),
  'f.status': CsvList.pipe(z.array(z.enum(['proposed', 'accepted', 'superseded']))).optional(),
}).openapi('ListDecisionsQuery')
export const QuestionPage = pageOf(Question).openapi('QuestionPage')
export const DecisionPage = pageOf(Decision).openapi('DecisionPage')
