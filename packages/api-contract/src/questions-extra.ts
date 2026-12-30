import { z, Ulid, IsoDateTime } from './common.js'

// WP-12 (F-61..F-63, F-99): zengin soru türleri, soru turu, taslak ve "cevabınla değiştirdim". Yalnız eklemedir; `questions.ts`
// yalnız bu parçaları isteğe bağlı alan olarak içeri alır. CEO ve ajan metinleri düz metindir (MCP'de `untrusted`).

export const QuestionKind = z.enum(['single', 'multi', 'yesno', 'ranking', 'number', 'date', 'text']).openapi('QuestionKind')

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** Türe özgü sınırlar: çoklu seçimde şık sayısı (min/max), sayıda değer aralığı + birim + adım, tarihte aralık, metinde en çok uzunluk. */
export const QuestionTypeSpec = z
  .strictObject({
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    unit: z.string().trim().min(1).max(24).optional(),
    step: z.number().finite().positive().optional(),
    minDate: Day.optional(),
    maxDate: Day.optional(),
  })
  .openapi('QuestionTypeSpec')

/** "Diyagramda göster": şık bir diyagramın düğümlerine bağlıdır. */
export const OptionDiagramRef = z
  .strictObject({ diagramId: Ulid, nodeIds: z.array(z.string().min(1).max(200)).max(20) })
  .openapi('OptionDiagramRef')

/** Tipli cevap değeri (tek seçim `/answer` yolundadır). */
export const TypedValue = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('multi'), optionIds: z.array(z.string().min(1)).max(6) }),
    z.strictObject({ kind: z.literal('yesno'), value: z.boolean() }),
    z.strictObject({ kind: z.literal('ranking'), optionIds: z.array(z.string().min(1)).max(6) }),
    z.strictObject({ kind: z.literal('number'), value: z.number().finite() }),
    z.strictObject({ kind: z.literal('date'), value: Day }),
    z.strictObject({ kind: z.literal('text'), value: z.string().max(5000) }),
  ])
  .openapi('TypedValue')

/** Önerilen değer (yanıtta): tipli değer ya da önerilen tek şık. */
export const RecommendedValue = z
  .union([TypedValue, z.strictObject({ kind: z.literal('single'), optionId: z.string().min(1) })])
  .openapi('RecommendedValue')

/**
 * Soru açarken öneri. Şıklar henüz kimliksiz olduğundan 0 tabanlı sıra numarasıyla verilir:
 * `options` = tek/çoklu seçimde önerilen şık(lar), sıralamada önerilen sıra (tüm şıklar); `yes`, `number`, `date` ilgili türlerde.
 */
export const RecommendedInput = z
  .strictObject({
    options: z.array(z.number().int().min(0).max(5)).max(6).optional(),
    yes: z.boolean().optional(),
    number: z.number().finite().optional(),
    date: Day.optional(),
  })
  .refine((v) => Object.values(v).filter((x) => x !== undefined).length === 1, { message: 'options, yes, number, date alanlarından yalnız biri' })
  .openapi('RecommendedInput')

/** `CreateQuestionInput`a eklenen isteğe bağlı alanlar (eksikse tek seçim; eski davranış aynen). */
export const CreateQuestionExtra = {
  /** spec-0042: geri dönüş maliyeti; kırpılınca boş kalan `null` saklanır. */
  rollbackCost: z.string().trim().max(500).optional(),
  kind: QuestionKind.optional(),
  spec: QuestionTypeSpec.optional(),
  recommended: RecommendedInput.optional(),
  /** Aynı turdaki soruların ortak anahtarı (ajan seçer, örn. `ilk-kurulum-1`); proje içinde etkindir. */
  roundId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/).optional(),
  roundTitle: z.string().trim().min(1).max(200).optional(),
  /** Sorunun ait olduğu iş kaydı (issue/spec/diagram anahtarı ya da kimliği, aynı proje). CEO cevabı bu işin konuşmasında işlenir. */
  relatedTo: z.string().trim().min(1).max(80).optional(),
} as const

export const OptionExtra = { diagram: OptionDiagramRef.optional() } as const

export const ChangeEntry = z
  .strictObject({
    type: z.string().trim().min(1).max(40),
    ref: z.string().trim().min(1).max(200),
    summary: z.string().trim().min(1).max(1000),
    before: z.string().max(1000).optional(),
    after: z.string().max(1000).optional(),
  })
  .openapi('ChangeEntry')

export const ChangeReport = z
  .strictObject({ id: Ulid, by: z.string(), at: IsoDateTime, summary: z.string(), changes: z.array(ChangeEntry) })
  .openapi('ChangeReport')

/** Ajan: CEO cevabı sonrası neyi değiştirdiğini bildirir. */
export const ReportChangeInput = z
  .strictObject({ summary: z.string().trim().min(1).max(2000), changes: z.array(ChangeEntry).max(20).optional() })
  .openapi('ReportChangeInput')

/** Yarım tur taslağı değeri: tipli değer ya da tek seçimde seçilen şık (`none` = "Hiçbiri"). */
export const DraftValue = z
  .union([TypedValue, z.strictObject({ kind: z.literal('single'), optionId: z.string().min(1).max(64), custom: z.string().max(5000).optional() })])
  .openapi('DraftValue')

export const QuestionDraft = z
  .strictObject({ value: DraftValue.nullable(), comment: z.string(), at: IsoDateTime })
  .openapi('QuestionDraft')

/** CEO: tipli cevap (çoklu seçim, evet/hayır, sıralama, sayı, tarih, metin). */
export const TypedAnswerInput = z.strictObject({ value: TypedValue, comment: z.string().max(5000).optional() }).openapi('TypedAnswerInput')
/** CEO: yarım tur taslağı (değer boş olabilir). */
export const SaveDraftInput = z.strictObject({ value: DraftValue.nullable(), comment: z.string().max(5000).optional() }).openapi('SaveDraftInput')
