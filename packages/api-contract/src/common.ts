import { z } from 'zod'
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi'

// `.openapi()` genişletmesi zod'a bir kez eklenir; tüm şema dosyaları `z`'yi buradan alır.
extendZodWithOpenApi(z)
export { z }

/** Ortak metin sınırları (spec §8.1; REST ve MCP aynı sabiti kullanır). */
export const LIMITS = {
  title: { min: 1, max: 200 },
  body: 20_000,
  specBody: 200_000,
  text: { min: 1, max: 5000 },
  reason: { min: 1, max: 2000 },
  label: { min: 1, max: 80 },
  pageDefault: 50,
  pageMax: 200,
} as const

export const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/
export const isUlid = (s: string): boolean => ULID_PATTERN.test(s)

export const Ulid = z.string().regex(ULID_PATTERN).openapi({ description: 'ULID', example: '01J9Z3K8M6Q4W2T7V5X1B0C8DE' })
export const IsoDateTime = z.iso.datetime().openapi({ description: 'ISO 8601 UTC' })
export const IsoDate = z.iso.date().openapi({ description: 'YYYY-MM-DD' })
export const RowVersion = z.number().int().min(0).openapi({ description: 'Satır sürümü (ETag). Spec içerik sürümü versionN ile karıştırılmaz.' })

export const Title = z.string().trim().min(LIMITS.title.min).max(LIMITS.title.max)
export const Reason = z.string().trim().min(LIMITS.reason.min).max(LIMITS.reason.max)
export const CommentText = z.string().trim().min(LIMITS.text.min).max(LIMITS.text.max)
export const LabelText = z.string().trim().min(LIMITS.label.min).max(LIMITS.label.max)
export const Body = z.string().max(LIMITS.body)

/** 'ceo' ya da ajan id'si. */
export const Actor = z.string().min(1)

/* ---------- domain ile eşit sabit kümeler (tip eşitlik testi: test/domain-equality.test.ts) ---------- */

export const Visibility = z.enum(['customer', 'internal'])
export const StateGroup = z.enum(['backlog', 'unstarted', 'started', 'completed', 'canceled'])
export const IssueStatus = z.enum(['backlog', 'blocked', 'todo', 'doing', 'review', 'done', 'canceled'])
export const Priority = z.enum(['urgent', 'high', 'medium', 'low', 'none'])
export const RelationType = z.enum(['blocks', 'blocked_by', 'relates', 'duplicate'])
export const GateName = z.enum(['spec-critic', 'appsec', 'architecture-board'])
export const GateStatus = z.enum(['pending', 'passed', 'failed', 'na'])
export const ApprovalType = z.enum(['imza', 'push', 'deploy', 'silme'])
export const NotificationKind = z.enum(['soru', 'onay', 'bildirim'])
export const Lane = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])
export const Scope = z.enum([
  'read',
  'write:issues',
  'write:questions',
  'write:specs',
  'write:comments',
  'write:docs',
  'write:approvals',
  'write:projects',
  'gate:spec-critic',
  'gate:appsec',
  'gate:architecture-board',
])
