import { z, Ulid, IsoDateTime } from './common.js'
import { Report } from './approvals.js'

// Haftalık CEO özeti. Sunucu `report` kaydı (tür `haftalik_ozet`) üretir; yapısal veri `WeeklyDigestData` olarak kayıtla birlikte
// saklanır, gövde (`body`) aynı verinin markdown dökümüdür. Dahili rapordur: müşteriye ve ajana görünmez.

export const DIGEST_KIND = 'haftalik_ozet'
/** ISO hafta anahtarı, örn. `2026-W47`. */
export const WeekKey = z
  .string()
  .regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/)
  .openapi('WeekKey')

const Ref = { id: Ulid, key: z.string(), title: z.string(), projectId: Ulid }
const Level = z.enum(['low', 'medium', 'high'])

export const DigestProject = z.strictObject({ id: Ulid, code: z.string(), title: z.string() }).openapi('DigestProject')

export const DigestCompletedGroup = z
  .strictObject({
    projectId: Ulid,
    /** Bu projede bu hafta biten toplam iş (liste kısaltılmış olabilir). */
    count: z.number().int().min(0),
    items: z.array(z.strictObject({ id: Ulid, key: z.string(), title: z.string(), doneAt: IsoDateTime })),
  })
  .openapi('DigestCompletedGroup')

const Oldest = z.strictObject({ id: Ulid, key: z.string(), title: z.string(), projectId: Ulid, createdAt: IsoDateTime }).nullable()

export const WeeklyDigestData = z
  .strictObject({
    version: z.literal(1),
    week: WeekKey,
    timezone: z.string(),
    /** Haftanın başı (dahil) ve sonu (hariç), UTC an. */
    from: IsoDateTime,
    to: IsoDateTime,
    generatedAt: IsoDateTime,
    /** Hafta bitmeden üretildi (hafta başından bugüne). */
    partial: z.boolean(),
    projects: z.array(DigestProject),
    completed: z.strictObject({ total: z.number().int().min(0), groups: z.array(DigestCompletedGroup) }),
    deliveries: z.array(z.strictObject({ ...Ref, version: z.string(), deliveredAt: IsoDateTime })),
    decisions: z.array(z.strictObject({ ...Ref, decidedAt: IsoDateTime })),
    signedSpecs: z.array(z.strictObject({ ...Ref, signedAt: IsoDateTime })),
    waiting: z.strictObject({
      questions: z.strictObject({ count: z.number().int().min(0), oldest: Oldest }),
      approvals: z.strictObject({ count: z.number().int().min(0), signatures: z.number().int().min(0), oldest: Oldest }),
    }),
    stuck: z.array(z.strictObject({ ...Ref, reason: z.enum(['blocked', 'stale']), since: IsoDateTime, days: z.number().int().min(0) })),
    risks: z.array(z.strictObject({ ...Ref, change: z.enum(['new', 'changed']), status: z.string(), score: z.number().int(), level: Level })),
    agents: z.array(
      z.strictObject({
        agentId: z.string(),
        displayName: z.string(),
        completed: z.number().int().min(0),
        questionsAsked: z.number().int().min(0),
        /** Yalnız eski kayıtlı özetlerde bulunur; yeni özet yazmaz (spec-0029 REQ-11). */
        tokens: z.strictObject({ runs: z.number().int().min(0), inputTokens: z.number().int().min(0), outputTokens: z.number().int().min(0) }).nullable().optional(),
      }),
    ),
    nextWeek: z.strictObject({
      from: IsoDateTime,
      to: IsoDateTime,
      overdue: z.number().int().min(0),
      issues: z.array(z.strictObject({ ...Ref, due: z.string() })),
    }),
  })
  .openapi('WeeklyDigestData')

export const DigestView = z.strictObject({ report: Report, data: WeeklyDigestData }).openapi('DigestView')

export const GenerateDigestInput = z
  .strictObject({
    /** Verilmezse içinde bulunulan hafta (hafta başından bugüne). */
    week: WeekKey.optional(),
    /** Aynı hafta için özet varsa yeniden hesaplar (yoksa mevcut olan döner). */
    refresh: z.boolean().default(false),
  })
  .openapi('GenerateDigestInput')

export const GenerateDigestResult = z.strictObject({ created: z.boolean(), refreshed: z.boolean(), report: Report }).openapi('GenerateDigestResult')

/** Pano kartı "Bu hafta": canlı sayılar ve son özet. */
export const DigestThisWeek = z
  .strictObject({
    week: WeekKey,
    from: IsoDateTime,
    to: IsoDateTime,
    counts: z.strictObject({ completed: z.number().int().min(0), decisions: z.number().int().min(0), signedSpecs: z.number().int().min(0), deliveries: z.number().int().min(0), waiting: z.number().int().min(0) }),
    latest: z.strictObject({ id: Ulid, key: z.string(), week: WeekKey, createdAt: IsoDateTime }).nullable(),
  })
  .openapi('DigestThisWeek')
