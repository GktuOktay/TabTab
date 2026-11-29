import { z, Ulid, IsoDateTime, IsoDate } from './common.js'

// TabTab Runner (spec-0007): ajan uyandırma gelen kutusu (long-poll), çalışma metrikleri, CEO ayarları ve elle temel ölçüm.
// Runner yalnız ajan token'ının izin verdiğini yapar; CEO adına imza/onay/cevap üretemez. Serbest metin `untrusted` altında döner.

const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).openapi({ description: 'HH:MM (runner makinesinin yerel saati)' })
const Tokens = z.number().int().min(0).max(1_000_000_000)

export const RUNNER_MODES = ['resumed', 'fresh', 'triage'] as const
export const RUNNER_OUTCOMES = ['done', 'no_action', 'error', 'capped', 'timeout'] as const
export const RUNNER_ITEM_KINDS = ['issue', 'question', 'spec', 'diagram', 'approval'] as const
export const RUNNER_EVENT_KINDS = ['clarification_requested', 'question_answered', 'issue_assigned', 'issue_available', 'diagram_mark', 'approval_decided', 'comment'] as const

export const RunnerItemKind = z.enum(RUNNER_ITEM_KINDS).openapi('RunnerItemKind')

export const RunnerSettings = z
  .strictObject({
    /** Kill switch: varsayılan KAPALI. Kapalıyken gelen kutusu boş döner. */
    enabled: z.boolean(),
    /** Runner'ın izleyeceği proje kimlikleri; boş liste = hiçbiri. */
    projects: z.array(Ulid).max(200),
    debounceMinutes: z.number().int().min(0).max(120),
    cacheTtlMinutes: z.number().int().min(1).max(240),
    resumeMaxTranscriptTokens: z.number().int().min(1000).max(2_000_000),
    maxConcurrent: z.number().int().min(1).max(4),
    /** Günlük (UTC) toplam token sınırı (girdi+çıktı+önbellek okuma+yazma). */
    dailyTokenCap: z.number().int().min(10_000).max(1_000_000_000),
    quietStart: Hhmm.nullable(),
    quietEnd: Hhmm.nullable(),
    triageEnabled: z.boolean(),
    triageModel: z.string().trim().min(1).max(60),
    workerModel: z.string().trim().min(1).max(60),
  })
  .openapi('RunnerSettings')
export const RunnerSettingsPatch = RunnerSettings.partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'en az bir alan' })
  .openapi('RunnerSettingsPatch')

export const RunnerInboxEvent = z
  .strictObject({
    /** Kararlı kimlik (yeniden gönderimde tekilleştirme için). */
    id: z.string().min(1).max(200),
    kind: z.enum(RUNNER_EVENT_KINDS),
    itemKind: RunnerItemKind,
    itemId: z.string().min(1).max(64),
    itemKey: z.string().min(1).max(80),
    projectId: Ulid.nullable(),
    at: IsoDateTime,
    /** İşin etiketleri (yalnız iş kayıtları): runner model yönlendirmesi için (`architecture`, `security`). */
    labels: z.array(z.string()),
    /** Olay bir soruya/onaya aitse o kaydın anahtarı; `itemKind/itemId` oturum anahtarıdır (üst iş kaydı). */
    subjectKey: z.string().max(80).optional(),
    untrusted: z.strictObject({ title: z.string(), text: z.string() }),
  })
  .openapi('RunnerInboxEvent')

export const RunnerSessionInfo = z
  .strictObject({
    itemKind: RunnerItemKind,
    itemId: z.string(),
    sessionId: z.string().nullable(),
    lastUsedAt: IsoDateTime.nullable(),
    transcriptTokens: Tokens,
    summary: z.string().nullable(),
  })
  .openapi('RunnerSessionInfo')

export const RunnerInbox = z
  .strictObject({
    enabled: z.boolean(),
    /** Sonraki çağrıya verilecek imleç (ISO zaman). */
    cursor: IsoDateTime,
    settings: RunnerSettings,
    usage: z.strictObject({ todayTokens: Tokens }),
    events: z.array(RunnerInboxEvent),
    sessions: z.array(RunnerSessionInfo),
  })
  .openapi('RunnerInbox')

export const RunnerInboxQuery = z.strictObject({
  wait: z.coerce.number().int().min(0).max(60).optional(),
  cursor: IsoDateTime.optional(),
})

export const RunnerRunInput = z
  .strictObject({
    itemKind: RunnerItemKind,
    itemId: z.string().min(1).max(64),
    itemKey: z.string().min(1).max(80),
    model: z.string().min(1).max(60),
    mode: z.enum(RUNNER_MODES),
    inputTokens: Tokens,
    outputTokens: Tokens,
    cacheReadTokens: Tokens,
    cacheWriteTokens: Tokens,
    durationMs: z.number().int().min(0).max(86_400_000),
    outcome: z.enum(RUNNER_OUTCOMES),
    /** Çalışmanın oturum kimliği (triage için yok); sunucu `runner_session` eşlemesini günceller. */
    sessionId: z.string().min(1).max(128).nullable().optional(),
    /** Oturumun tahmini bağlam büyüklüğü (token). */
    transcriptTokens: Tokens.optional(),
  })
  .openapi('RunnerRunInput')

/** Çalışma başlangıcı bildirimi (yalnız olay: `runner.started`); kayıt yazmaz. */
export const RunnerStartInput = z.strictObject({ itemKind: RunnerItemKind, itemId: z.string().min(1).max(64) }).openapi('RunnerStartInput')

export const RunnerRun = RunnerRunInput.extend({ id: Ulid, projectId: Ulid.nullable(), createdAt: IsoDateTime }).openapi('RunnerRun')

export const BaselineInput = z
  .strictObject({
    day: IsoDate,
    label: z.string().trim().min(1).max(80),
    /** O oturumda ele alınan iş sayısı. */
    items: z.number().int().min(0).max(10_000).default(1),
    inputTokens: Tokens.optional(),
    outputTokens: Tokens.optional(),
    cacheReadTokens: Tokens.optional(),
    cacheWriteTokens: Tokens.optional(),
    /** `claude -p --output-format json` çıktısı (ya da yalnız `usage` nesnesi): alanlar buradan okunur. */
    usageJson: z.string().max(200_000).optional(),
  })
  .openapi('BaselineInput')

export const BaselineEntry = z
  .strictObject({
    id: Ulid,
    day: IsoDate,
    label: z.string(),
    items: z.number().int(),
    inputTokens: Tokens,
    outputTokens: Tokens,
    cacheReadTokens: Tokens,
    cacheWriteTokens: Tokens,
    source: z.enum(['manual', 'import']),
    createdAt: IsoDateTime,
  })
  .openapi('BaselineEntry')

const Mode = z.strictObject({ mode: z.enum(RUNNER_MODES), runs: z.number().int(), tokens: z.number().int(), avgTokens: z.number().nullable() })

export const RunnerMetrics = z
  .strictObject({
    days: z.number().int(),
    totals: z.strictObject({
      runs: z.number().int(),
      handledItems: z.number().int(),
      tokens: z.number().int(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
      cacheReadTokens: z.number().int(),
      cacheWriteTokens: z.number().int(),
      tokensPerItem: z.number().nullable(),
      cacheHitRatio: z.number().nullable(),
    }),
    byMode: z.array(Mode),
    daily: z.array(z.strictObject({ day: IsoDate, tokens: z.number().int(), runs: z.number().int() })),
    today: z.strictObject({ tokens: z.number().int(), cap: z.number().int(), capReached: z.boolean() }),
    baseline: z.strictObject({ entries: z.array(BaselineEntry), items: z.number().int(), tokens: z.number().int(), tokensPerItem: z.number().nullable() }),
    comparison: z.strictObject({ runnerTokensPerItem: z.number().nullable(), manualTokensPerItem: z.number().nullable(), savingsRatio: z.number().nullable() }),
  })
  .openapi('RunnerMetrics')

export const RunnerMetricsQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(90).optional() })
