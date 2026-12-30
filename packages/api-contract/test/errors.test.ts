import { describe, expect, it } from 'vitest'
import { AgentView, ArchiveCounts, ERROR_CODES, ERROR_CODES_BY_STATUS, ErrorCode, Problem, ProjectListQuery, ProjectPatched, Project, Question, QUEUE_REFUSALS, RULE_VIOLATION_SUBCODES, STATUS_BY_CODE, UpdateAgentRequest } from '../src/index.js'
import { CreateQuestionExtra } from '../src/questions-extra.js'

// §20.6 tablosundan elle çıkarılmış beklenen küme.
const SPEC_20_6 = [
  'bad_request', 'ambiguous_auth', 'bad_cursor', 'unauthenticated',
  'agent_not_allowed', 'scope_missing', 'self_review', 'self_review_token', 'webauthn_required', 'customer_view_readonly', 'csrf', 'origin',
  'not_found', 'rule_violation', 'version_conflict', 'idempotency_in_flight', 'idempotent_replay_secret', 'enroll_used',
  'precondition_failed', 'unsupported_media_type',
  'validation_failed', 'hidden_characters', 'ambiguous_key', 'idempotency_mismatch', 'assertion_invalid',
  'precondition_required', 'idempotency_required', 'rate_limited', 'maintenance', 'not_ready', 'upstream_error',
]

// spec-0027 CB-1: sunucunun ürettiği, tabloya sonradan eklenen kodlar.
const SPEC_0027 = {
  forbidden: 403, method_not_allowed: 405, admin_exists: 409, direct_create_disabled: 409, not_configured: 409, not_pending: 409,
  step_not_available: 409, step_not_verified: 409, step_not_skippable: 409, bad_host: 421, invalid_repo_path: 422, project_quota: 429, verify_unavailable: 503,
}

// spec-0031: yazma sırası dolduğunda ya da süresi bittiğinde.
const SPEC_0031 = { write_busy: 503 }

// spec-0042: soru kuralları; `422 validation_failed` alt kodları.
const SPEC_0042 = ['recommendation_missing', 'source_missing', 'rollback_missing', 'options_missing', 'question_multiple', 'question_too_long']

// spec-0043: bağımlılık kilidi ve görev alanları.
const SPEC_0043 = ['dependency_open', 'cycle_in_dependency', 'dependency_protected', 'verify_cmd_protected']

// spec-0044: kuyruk satırı retleri; `422 validation_failed` alt kodları.
const SPEC_0044 = ['queue_key_missing', 'queue_time_invalid', 'queue_line_expired', 'queue_line_stale']

describe('§20.6 hata kodları', () => {
  it('tablodaki her kod var (+ internal_error)', () => {
    expect([...ERROR_CODES].sort()).toEqual([...SPEC_20_6, ...Object.keys(SPEC_0027), ...Object.keys(SPEC_0031), 'internal_error'].sort())
  })
  it('spec-0027: 13 kodun durumu', () => {
    for (const [code, status] of Object.entries(SPEC_0027)) expect([code, (STATUS_BY_CODE as Record<string, number>)[code]]).toEqual([code, status])
  })
  it('spec-0031: write_busy durumu', () => {
    for (const [code, status] of Object.entries(SPEC_0031)) expect([code, (STATUS_BY_CODE as Record<string, number>)[code]]).toEqual([code, status])
  })
  it('kodlar benzersiz ve her kodun durumu bir', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length)
    expect(STATUS_BY_CODE.not_found).toBe(404)
    expect(STATUS_BY_CODE.rule_violation).toBe(409)
    expect(STATUS_BY_CODE.precondition_failed).toBe(412)
    expect(STATUS_BY_CODE.idempotency_required).toBe(428)
    expect(STATUS_BY_CODE.not_ready).toBe(503)
    expect(STATUS_BY_CODE.upstream_error).toBe(502)
    for (const [status, codes] of Object.entries(ERROR_CODES_BY_STATUS)) for (const c of codes) expect(STATUS_BY_CODE[c]).toBe(Number(status))
  })
  it('rule_violation alt kodları tabloyla aynı', () => {
    expect([...RULE_VIOLATION_SUBCODES].sort()).toEqual(
      ['spec_unsigned', 'gates_pending', 'open_findings', 'wrong_stage', 'already_signed', 'approval_stale', 'question_closed', 'decision_not_accepted', 'same_body', 'cycle_in_parent', 'last_credential', 'too_many_pending', 'claim_conflict', 'claim_limit', 'claim_unavailable', 'lease_expired', 'git_not_connected', 'git_ref_missing', 'git_read_failed', 'project_archived', 'signature_source_git', 'signature_source_pending', 'daily_request_quota', 'daily_write_quota', ...SPEC_0042, ...SPEC_0043, ...SPEC_0044].sort(),
    )
  })
  it('ErrorCode bilinmeyen kodu reddeder', () => {
    expect(ErrorCode.safeParse('nope').success).toBe(false)
  })
})

describe('Problem şeması: git alt kodları', () => {
  it('502 upstream_error + git_read_failed kabul edilir', () => {
    const p = { type: 'urn:tabtab:problem:upstream_error', title: 'Bad gateway', status: 502, code: 'upstream_error', subcode: 'git_read_failed', detail: 'x' }
    expect(Problem.safeParse(p).success).toBe(true)
  })
})

describe('Problem şeması', () => {
  const ok = { type: 'urn:tabtab:problem:not_found', title: 'Not found', status: 404, code: 'not_found', detail: 'x' }
  it('sunucu iskeletinin çıktısını kabul eder', () => {
    expect(Problem.safeParse(ok).success).toBe(true)
    expect(Problem.safeParse({ ...ok, status: 422, code: 'validation_failed', errors: [{ path: 'title', message: 'required' }] }).success).toBe(true)
    expect(Problem.safeParse({ ...ok, status: 409, code: 'rule_violation', subcode: 'spec_unsigned' }).success).toBe(true)
  })
  it('bilinmeyen alan, kod ya da durum reddedilir', () => {
    expect(Problem.safeParse({ ...ok, extra: 1 }).success).toBe(false)
    expect(Problem.safeParse({ ...ok, code: 'x' }).success).toBe(false)
    expect(Problem.safeParse({ ...ok, status: 200 }).success).toBe(false)
    expect(Problem.safeParse({ ...ok, subcode: 'nope' }).success).toBe(false)
  })
})

describe('spec-0042: soru kuralları sözleşmesi', () => {
  it('422 validation_failed + alt kod Problem olarak geçerli', () => {
    for (const subcode of SPEC_0042) {
      const p = { type: 'urn:tabtab:problem:validation_failed', title: 'x', status: 422, code: 'validation_failed', subcode, detail: 'x' }
      expect([subcode, Problem.safeParse(p).success]).toEqual([subcode, true])
    }
  })
  it('rollbackCost kırpılır, 500 kabul, 501 ret; isteğe bağlı', () => {
    expect(CreateQuestionExtra.rollbackCost.parse(` ${'a'.repeat(500)} `)).toBe('a'.repeat(500))
    expect(CreateQuestionExtra.rollbackCost.safeParse('a'.repeat(501)).success).toBe(false)
    expect(CreateQuestionExtra.rollbackCost.parse('   ')).toBe('')
    expect(CreateQuestionExtra.rollbackCost.parse(undefined)).toBeUndefined()
    expect(Question.shape.rollbackCost.safeParse(null).success).toBe(true)
  })
  it('questionRules: yalnız warn ve reject; tek başına PATCH gövdesi olur', () => {
    expect(UpdateAgentRequest.safeParse({ questionRules: 'reject' }).success).toBe(true)
    expect(UpdateAgentRequest.safeParse({ questionRules: 'warn' }).success).toBe(true)
    expect(UpdateAgentRequest.safeParse({ questionRules: 'off' }).success).toBe(false)
    expect(AgentView.shape.questionRules.safeParse(undefined).success).toBe(true)
  })
})

describe('spec-0018: project_archived sözleşmesi', () => {
  it('409 rule_violation + project_archived Problem olarak geçerli', () => {
    const p = { type: 'urn:tabtab:problem:rule_violation', title: 'Rule violation', status: 409, code: 'rule_violation', subcode: 'project_archived', detail: 'x' }
    expect(Problem.safeParse(p).success).toBe(true)
  })
  it('ArchiveCounts dört tamsayı ister; ProjectPatched archiveCounts taşıyabilir; Project.archivedAt zorunlu ve null olabilir', () => {
    const c = { openQuestions: 1, pendingApprovals: 0, pendingSignatures: 2, activeClaims: 0 }
    expect(ArchiveCounts.safeParse(c).success).toBe(true)
    expect(ArchiveCounts.safeParse({ ...c, activeClaims: -1 }).success).toBe(false)
    expect(ArchiveCounts.safeParse({ ...c, extra: 1 }).success).toBe(false)
    expect(ArchiveCounts.safeParse({ openQuestions: 1 }).success).toBe(false)
    expect(Project.shape.archivedAt.safeParse(null).success).toBe(true)
    expect(Project.shape.archivedAt.safeParse('2026-12-12T10:00:00.000Z').success).toBe(true)
    expect(Project.shape.archivedAt.safeParse(undefined).success).toBe(false)
    expect(ProjectPatched.shape.archiveCounts.safeParse(c).success).toBe(true)
    expect(ProjectPatched.shape.archiveCounts.safeParse(undefined).success).toBe(true)
  })
  it('GET /projects sorgusu includeArchived kabul eder (true/false)', () => {
    expect(ProjectListQuery.parse({ includeArchived: 'true' }).includeArchived).toBe(true)
    expect(ProjectListQuery.parse({ includeArchived: 'false' }).includeArchived).toBe(false)
    expect(ProjectListQuery.parse({}).includeArchived).toBeUndefined()
    expect(ProjectListQuery.safeParse({ includeArchived: 'yes' }).success).toBe(false)
  })
})

describe('spec-0043: bağımlılık alt kodları', () => {
  it('409 rule_violation + alt kod Problem olarak geçerli', () => {
    for (const subcode of SPEC_0043) {
      const p = { type: 'urn:tabtab:problem:rule_violation', title: 'x', status: 409, code: 'rule_violation', subcode, detail: 'x' }
      expect([subcode, Problem.safeParse(p).success]).toEqual([subcode, true])
    }
  })
})

describe('spec-0044: kuyruk retleri', () => {
  it('her alt kodun sabit bir kalıcı ret metni var ve Problem olarak geçerli', () => {
    expect(Object.keys(QUEUE_REFUSALS).sort()).toEqual([...SPEC_0044].sort())
    for (const [subcode, detail] of Object.entries(QUEUE_REFUSALS)) {
      expect(detail).toMatch(/^Permanent refusal\. .+ Do not resend this line as it is\.$/)
      const p = { type: 'urn:tabtab:problem:validation_failed', title: 'x', status: 422, code: 'validation_failed', subcode, detail }
      expect([subcode, Problem.safeParse(p).success]).toEqual([subcode, true])
    }
  })
})
