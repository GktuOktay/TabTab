import { z, Ulid } from './common.js'

/** §20.6 hata kodu tablosu: HTTP durumu -> kodlar. */
export const ERROR_CODES_BY_STATUS = {
  400: ['bad_request', 'ambiguous_auth', 'bad_cursor'],
  401: ['unauthenticated'],
  403: ['agent_not_allowed', 'scope_missing', 'self_review', 'self_review_token', 'webauthn_required', 'customer_view_readonly', 'csrf', 'origin', 'forbidden'],
  405: ['method_not_allowed'],
  404: ['not_found'],
  409: ['rule_violation', 'version_conflict', 'idempotency_in_flight', 'idempotent_replay_secret', 'enroll_used', 'admin_exists', 'direct_create_disabled', 'not_configured', 'not_pending', 'step_not_available', 'step_not_verified', 'step_not_skippable'],
  412: ['precondition_failed'],
  415: ['unsupported_media_type'],
  421: ['bad_host'],
  422: ['validation_failed', 'hidden_characters', 'ambiguous_key', 'idempotency_mismatch', 'assertion_invalid', 'invalid_repo_path'],
  428: ['precondition_required', 'idempotency_required'],
  429: ['rate_limited', 'project_quota'],
  // Üst akış hatası: depo klonu okunamadı (`subcode` git_read_failed).
  502: ['upstream_error'],
  503: ['maintenance', 'not_ready', 'verify_unavailable', 'write_busy'],
  // Tabloda yok: işlenmemiş hata (sunucu iskeleti, 500). İç ayrıntı sızmaz.
  500: ['internal_error'],
} as const

export type ErrorStatus = keyof typeof ERROR_CODES_BY_STATUS

/** `409 rule_violation` ve `422 validation_failed` altında gelen alt kodlar (§20.6). */
export const RULE_VIOLATION_SUBCODES = [
  'spec_unsigned',
  'gates_pending',
  'open_findings',
  'wrong_stage',
  'already_signed',
  'approval_stale',
  'question_closed',
  'decision_not_accepted',
  'same_body',
  'cycle_in_parent',
  'last_credential',
  'too_many_pending',
  'claim_conflict',
  'claim_limit',
  'claim_unavailable',
  'lease_expired',
  'git_not_connected',
  'git_ref_missing',
  'git_read_failed',
  'project_archived',
  'signature_source_git',
  'signature_source_pending',
  'daily_request_quota',
  'daily_write_quota',
  // spec-0043: bağımlılık kilidi ve görev alanları.
  'dependency_open',
  'cycle_in_dependency',
  'dependency_protected',
  'verify_cmd_protected',
  // spec-0042: soru kuralları; `422 validation_failed` ile gelir.
  'recommendation_missing',
  'source_missing',
  'rollback_missing',
  'options_missing',
  'question_multiple',
  'question_too_long',
  // spec-0044: kuyruktan gelen satırın kalıcı retleri; `422 validation_failed` ile gelir.
  'queue_key_missing',
  'queue_time_invalid',
  'queue_line_expired',
  'queue_line_stale',
] as const

/** spec-0044: `queue_*` retlerinin ajana verilen sabit ayrıntı metni. */
export const QUEUE_REFUSALS = {
  queue_key_missing: 'Permanent refusal. queuedAt was sent without an idempotency key. Do not resend this line as it is.',
  queue_time_invalid: 'Permanent refusal. queuedAt is more than 5 minutes ahead of server time. Do not resend this line as it is.',
  queue_line_expired: 'Permanent refusal. queuedAt is more than 14 days old and no stored response exists for this key. Do not resend this line as it is.',
  queue_line_stale: 'Permanent refusal. A newer work summary from this agent is already on record, so this one does not overwrite it. Do not resend this line as it is.',
} as const satisfies Partial<Record<(typeof RULE_VIOLATION_SUBCODES)[number], string>>
export type QueueRefusalCode = keyof typeof QUEUE_REFUSALS

type AnyCode = (typeof ERROR_CODES_BY_STATUS)[ErrorStatus][number]

export const ERROR_CODES = Object.values(ERROR_CODES_BY_STATUS).flat() as unknown as readonly [AnyCode, ...AnyCode[]]

export const ErrorCode = z.enum(ERROR_CODES)
export const RuleViolationSubcode = z.enum(RULE_VIOLATION_SUBCODES)
export type ErrorCodeT = z.infer<typeof ErrorCode>

/** Kodun HTTP durumu (kod -> durum). */
export const STATUS_BY_CODE: Readonly<Record<ErrorCodeT, ErrorStatus>> = Object.fromEntries(
  (Object.entries(ERROR_CODES_BY_STATUS) as Array<[string, readonly string[]]>).flatMap(([status, codes]) => codes.map((c) => [c, Number(status)])),
) as Record<ErrorCodeT, ErrorStatus>

export const ProblemFieldError = z.strictObject({ path: z.string(), message: z.string() })

/**
 * RFC 9457 application/problem+json (§8.1). `type` = `urn:tabtab:problem:<code>`.
 * `subcode`: `409 rule_violation` alt kodu (§20.6), `502 upstream_error` için `git_read_failed` ve `422 validation_failed` için soru kuralı (spec-0042) ve kuyruk satırı (spec-0044) kodları. Müşteri görünümünde recordId/auditId taşınmaz (B-7).
 */
export const Problem = z
  .strictObject({
    type: z.string(),
    title: z.string(),
    status: z.number().int().min(400).max(599),
    code: ErrorCode,
    subcode: RuleViolationSubcode.optional(),
    detail: z.string(),
    recordId: Ulid.optional(),
    auditId: z.string().optional(),
    errors: z.array(ProblemFieldError).optional(),
  })
  .openapi('Problem')
export type Problem = z.infer<typeof Problem>
