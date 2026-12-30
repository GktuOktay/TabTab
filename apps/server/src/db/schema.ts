import { index, integer, primaryKey, sqliteTable, text, uniqueIndex, blob } from 'drizzle-orm/sqlite-core'

// Tür güvenli sorgu katmanı için B0 şeması (spec-0001 §6.1). Otorite `migrations/*.sql`'dir (CHECK, tetikleyici,
// kısmi indeks Drizzle'ın dışındadır); `test/db/schema-drift.test.ts` sütun adlarının uyuştuğunu doğrular.

export const ceoUser = sqliteTable('ceo_user', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  createdAt: text('created_at').notNull(),
  recoveryReviewAt: text('recovery_review_at'),
  username: text('username'),
  passwordHash: text('password_hash'),
  passwordChangedAt: text('password_changed_at'),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: text('locked_until'),
  lastFailedAt: text('last_failed_at'),
  recoveryKeyHash: text('recovery_key_hash'),
  recoveryKeyCreatedAt: text('recovery_key_created_at'),
})

export const passwordResetCode = sqliteTable('password_reset_code', {
  codeHash: text('code_hash').primaryKey(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
})

export const webauthnCredential = sqliteTable('webauthn_credential', {
  id: text('id').primaryKey(),
  publicKey: blob('public_key', { mode: 'buffer' }).notNull(),
  signCount: integer('sign_count').notNull().default(0),
  transports: text('transports'),
  aaguid: text('aaguid'),
  label: text('label'),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
})

export const enrollCode = sqliteTable('enroll_code', {
  codeHash: text('code_hash').primaryKey(),
  purpose: text('purpose', { enum: ['enroll', 'recovery'] }).notNull().default('enroll'),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
})

export const session = sqliteTable(
  'session',
  {
    idHash: text('id_hash').primaryKey(),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    csrfTokenHash: text('csrf_token_hash').notNull(),
    revokedAt: text('revoked_at'),
    customerView: integer('customer_view').notNull().default(0),
  },
  (t) => [index('session_expires_at_idx').on(t.expiresAt)],
)

export const webauthnChallenge = sqliteTable(
  'webauthn_challenge',
  {
    nonce: text('nonce').primaryKey(),
    purpose: text('purpose', { enum: ['login', 'register', 'sign', 'approve'] }).notNull(),
    subjectType: text('subject_type'),
    subjectId: text('subject_id'),
    versionN: integer('version_n'),
    bodyHash: text('body_hash'),
    challenge: text('challenge').notNull(),
    sessionId: text('session_id'),
    bindJson: text('bind_json'),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
  },
  (t) => [index('webauthn_challenge_expires_at_idx').on(t.expiresAt)],
)

export const agent = sqliteTable('agent', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  createdAt: text('created_at').notNull(),
  pausedAt: text('paused_at'),
  dailyRequestLimit: integer('daily_request_limit'),
  dailyWriteLimit: integer('daily_write_limit'),
  questionRules: text('question_rules').notNull().default('warn'),
})

export const agentUsageDay = sqliteTable(
  'agent_usage_day',
  {
    agentId: text('agent_id').notNull().references(() => agent.id),
    day: text('day').notNull(),
    requests: integer('requests').notNull().default(0),
    writes: integer('writes').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.day] })],
)

export const agentToken = sqliteTable(
  'agent_token',
  {
    id: text('id').primaryKey(),
    agentId: text('agent_id').notNull().references(() => agent.id),
    tokenHash: text('token_hash').notNull(),
    prefix: text('prefix').notNull(),
    scopes: text('scopes').notNull(),
    projects: text('projects').notNull(),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    lastUsedAt: text('last_used_at'),
    revokedAt: text('revoked_at'),
    revokedReason: text('revoked_reason'),
    pausedAt: text('paused_at'),
    pausedReason: text('paused_reason'),
  },
  (t) => [uniqueIndex('agent_token_token_hash_uq').on(t.tokenHash), index('agent_token_agent_id_idx').on(t.agentId)],
)

export const idempotencyKey = sqliteTable(
  'idempotency_key',
  {
    principalKey: text('principal_key').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    statusCode: integer('status_code'),
    responseJson: text('response_json'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.principalKey, t.key] }), index('idempotency_key_created_at_idx').on(t.createdAt)],
)

export const auditEvent = sqliteTable(
  'audit_event',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    id: text('id').notNull(),
    at: text('at').notNull(),
    actorKind: text('actor_kind', { enum: ['ceo', 'agent', 'system'] }).notNull(),
    actorId: text('actor_id').notNull(),
    tokenId: text('token_id'),
    via: text('via', { enum: ['rest', 'mcp', 'job', 'cli'] }).notNull(),
    action: text('action').notNull(),
    recordType: text('record_type').notNull(),
    recordId: text('record_id').notNull(),
    result: text('result', { enum: ['ok', 'denied'] }).notNull(),
    reason: text('reason'),
    before: text('before'),
    after: text('after'),
    summary: text('summary').notNull(),
    payloadJson: text('payload_json'),
    requestId: text('request_id'),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
    hashV: integer('hash_v').notNull().default(1),
  },
  (t) => [
    uniqueIndex('audit_event_hash_uq').on(t.hash),
    uniqueIndex('audit_event_id_uq').on(t.id),
    index('audit_event_record_idx').on(t.recordType, t.recordId),
    index('audit_event_actor_idx').on(t.actorId, t.at),
  ],
)

export const auditAnchor = sqliteTable(
  'audit_anchor',
  {
    eventId: text('event_id').primaryKey(),
    seq: integer('seq').notNull(),
    hash: text('hash').notNull(),
    at: text('at').notNull(),
    kind: text('kind', { enum: ['daily', 'sign'] }).notNull(),
    spooledAt: text('spooled_at'),
  },
  (t) => [index('audit_anchor_pending_idx').on(t.spooledAt, t.seq)],
)

export const projectCounter = sqliteTable(
  'project_counter',
  {
    projectId: text('project_id').notNull(),
    kind: text('kind').notNull(),
    next: integer('next').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.kind] })],
)

export const jobRun = sqliteTable(
  'job_run',
  {
    id: text('id').primaryKey(),
    job: text('job').notNull(),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    result: text('result', { enum: ['ok', 'failed'] }),
    detail: text('detail'),
  },
  (t) => [index('job_run_job_idx').on(t.job, t.startedAt)],
)

export const notifyPref = sqliteTable('notify_pref', {
  id: text('id').primaryKey(),
  prefsJson: text('prefs_json').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const notification = sqliteTable(
  'notification',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['soru', 'onay', 'bildirim', 'beklenen'] }).notNull(),
    title: text('title').notNull(),
    meta: text('meta').notNull().default(''),
    projectId: text('project_id'),
    recordType: text('record_type'),
    recordId: text('record_id'),
    toPath: text('to_path').notNull(),
    tone: text('tone', { enum: ['success', 'danger', 'info', 'warning', 'teal'] }),
    urgent: integer('urgent').notNull().default(0),
    visibility: text('visibility', { enum: ['internal', 'customer'] }).notNull(),
    createdAt: text('created_at').notNull(),
    readAt: text('read_at'),
    // WP-13 (1400): tercih kanalı ve yazım anında çözülen teslim kararı.
    channel: text('channel'),
    badge: integer('badge').notNull().default(1),
    push: integer('push').notNull().default(1),
    browser: integer('browser').notNull().default(1),
  },
  (t) => [index('notification_read_created_idx').on(t.readAt, t.createdAt), index('notification_project_idx').on(t.projectId)],
)

export const project = sqliteTable('project', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  status: text('status', { enum: ['active', 'paused', 'done', 'archived'] }).notNull().default('active'),
  startDate: text('start_date').notNull(),
  targetDate: text('target_date').notNull(),
  activePhaseId: text('active_phase_id'),
  visibility: text('visibility', { enum: ['internal', 'customer'] }).notNull().default('internal'),
  customerName: text('customer_name').notNull().default(''),
  color: text('color').notNull().default('#6366f1'),
  repo: text('repo').notNull().default(''),
  tags: text('tags').notNull().default('[]'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  version: integer('version').notNull().default(1),
  archivedAt: text('archived_at'),
  createdBy: text('created_by').notNull().default('ceo'),
  logoSha: text('logo_sha'),
  specSignatureSource: text('spec_signature_source', { enum: ['tabtab', 'git'] }).notNull().default('tabtab'),
})
