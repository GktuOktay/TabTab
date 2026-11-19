import { z, Ulid, IsoDateTime } from './common.js'
import { DateBound } from './pagination.js'

// WP-19: karar zaman çizelgesi (F-74) ve ajan karnesi (F-106). İkisi de salt okunur türev görünümdür; yeni kayıt türü yoktur.
// Karar metinleri (neden, bağlam) CEO/ajan yazımıdır: ekranda düz metin olarak gösterilir.

const Ref = z.strictObject({ id: Ulid, key: z.string() })

export const DecisionTimelineQuery = z
  .strictObject({
    project: z.string().min(1).max(64).optional(),
    from: DateBound.optional(),
    to: DateBound.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .openapi('DecisionTimelineQuery')

export const DecisionTimelineItem = z
  .strictObject({
    id: Ulid,
    key: z.string(),
    title: z.string(),
    projectId: Ulid,
    status: z.enum(['accepted', 'superseded']),
    /** Kabul anı (denetim kaydından; yoksa son güncelleme). */
    decidedAt: IsoDateTime,
    /** Neden: CEO'nun cevap/notu, yoksa karar bağlamı (en çok 500 karakter). */
    reason: z.string(),
    chosenLabel: z.string().nullable(),
    /** Hangi soruya cevaben alındı. */
    question: Ref.nullable(),
    /** Bu kararın yerini alan karar ve anı. */
    supersededBy: Ref.nullable(),
    supersededAt: IsoDateTime.nullable(),
    supersededReason: z.string().nullable(),
    /** Bu kararın yerini aldığı önceki karar. */
    supersedes: Ref.nullable(),
    /** Bu karardan doğan spec/ADR kayıtları. */
    specs: z.array(Ref),
  })
  .openapi('DecisionTimelineItem')

export const DecisionTimeline = z.strictObject({ items: z.array(DecisionTimelineItem), total: z.number().int().min(0) }).openapi('DecisionTimeline')

export const AgentScorecardQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(365).default(30) }).openapi('AgentScorecardQuery')

export const AgentScorecard = z
  .strictObject({
    agentId: z.string(),
    displayName: z.string(),
    paused: z.boolean(),
    /** Dönem içinde `done` yaptığı iş sayısı. */
    completedIssues: z.number().int().min(0),
    /** Alma → bırakma ortalaması (saat); normal bırakılan alma yoksa `null`. */
    avgCycleHours: z.number().min(0).nullable(),
    claims: z.strictObject({ total: z.number().int().min(0), released: z.number().int().min(0), expired: z.number().int().min(0), forced: z.number().int().min(0) }),
    questions: z.strictObject({ asked: z.number().int().min(0), answered: z.number().int().min(0), avgAnswerHours: z.number().min(0).nullable() }),
    gates: z.strictObject({ passed: z.number().int().min(0), failed: z.number().int().min(0), passRate: z.number().min(0).max(1).nullable() }),
    /** Dönemde reddedilen ya da değişiklik istenen (yazarı bu ajan olan) spec sayısı. */
    rejections: z.number().int().min(0),
    /** Runner ölçümü; runner verisi yoksa `null`. */
    tokens: z.strictObject({ runs: z.number().int().min(0), inputTokens: z.number().int().min(0), outputTokens: z.number().int().min(0), cacheReadTokens: z.number().int().min(0), cacheWriteTokens: z.number().int().min(0) }).nullable(),
  })
  .openapi('AgentScorecard')

export const AgentScorecardList = z.strictObject({ days: z.number().int().min(1), items: z.array(AgentScorecard) }).openapi('AgentScorecardList')
