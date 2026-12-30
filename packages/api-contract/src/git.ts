import { z, Ulid, IsoDateTime, Actor } from './common.js'
import { SignatureSource } from './specs.js'

// B4 git bağlantısı (spec-0004 §4). Okuma salt okunurdur; push/merge/tag/deploy yalnız onay (`approval`) üzerinden yürür.

export const GitMode = z.enum(['poll', 'webhook'])
export const GitActionKind = z.enum(['push', 'merge', 'tag', 'deploy'])
export const GitActionStatus = z.enum(['requested', 'approved', 'rejected', 'running', 'succeeded', 'failed'])

/** Dal/etiket/ref adı: harf, rakam, `. _ / -`; `-` ile başlayamaz, `..` içeremez (argüman enjeksiyonu ve yol kaçışı yok). */
export const GitRef = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9._/-]+$/)
  .refine((s) => !s.startsWith('-') && !s.includes('..') && !s.startsWith('/') && !s.endsWith('/') && !s.endsWith('.lock'), { message: 'geçersiz ref adı' })

export const GitConnection = z
  .strictObject({
    id: Ulid,
    projectId: Ulid,
    repoPath: z.string(),
    defaultBranch: z.string(),
    mode: GitMode,
    isProduct: z.boolean(),
    lastSyncAt: IsoDateTime.nullable(),
    lastError: z.string().nullable(),
    commitCount: z.number().int().min(0),
    rowVersion: z.number().int().min(0),
    /** Yalnız `webhook` kipinde bağlantı kurulurken/yenilenirken bir kez döner. */
    webhookSecret: z.string().optional(),
  })
  .openapi('GitConnection')

export const ConnectGitInput = z
  .strictObject({
    /** `TABTAB_GIT_ROOT` altında, yerel klon. */
    repoPath: z.string().trim().min(1).max(1024),
    defaultBranch: GitRef.default('main'),
    mode: GitMode.default('poll'),
    /** TabTab'ın kendi (ürün) deposu; yönetilen proje depolarından ayrı işaretlenir. */
    isProduct: z.boolean().default(false),
  })
  .openapi('ConnectGitInput')

export const GitCommit = z
  .strictObject({
    id: Ulid,
    sha: z.string(),
    author: z.string(),
    authoredAt: IsoDateTime,
    subject: z.string(),
    branch: z.string().nullable(),
    /** Mesajdaki `[KOD-12]` anahtarlarından bağlanan iş anahtarları (yalnız aynı projenin işleri). */
    issues: z.array(z.string()),
  })
  .openapi('GitCommit')

export const GitBranch = z.strictObject({ name: z.string(), headSha: z.string(), updatedAt: IsoDateTime }).openapi('GitBranch')

export const GitPull = z
  .strictObject({
    number: z.number().int().min(1),
    title: z.string(),
    state: z.enum(['open', 'closed', 'merged']),
    headBranch: z.string(),
    baseBranch: z.string(),
    author: z.string(),
    url: z.string().nullable(),
    updatedAt: IsoDateTime,
    issues: z.array(z.string()),
  })
  .openapi('GitPull')

export const ListGitCommitsQuery = z
  .strictObject({
    branch: GitRef.optional(),
    /** İş anahtarı (`KOD-12`): yalnız o işe bağlı commit'ler. */
    issue: z.string().min(1).max(40).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .openapi('ListGitCommitsQuery')

export const GitSyncResult = z.strictObject({ commits: z.number().int(), newCommits: z.number().int(), linked: z.number().int(), branches: z.number().int() }).openapi('GitSyncResult')

/** Ajanın isteyebildiği eylemler. Parametreler sunucuda kanonik metne çevrilir; CEO'nun passkey'i bu metni imzalar. */
export const RequestGitActionInput = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('push'), branch: GitRef }),
    z.strictObject({ kind: z.literal('merge'), from: GitRef, into: GitRef }),
    z.strictObject({ kind: z.literal('tag'), tag: GitRef, ref: GitRef.optional() }),
    z.strictObject({ kind: z.literal('deploy'), target: z.enum(['staging', 'production']), ref: GitRef }),
  ])
  .openapi('RequestGitActionInput')

export const GitAction = z
  .strictObject({
    id: Ulid,
    projectId: Ulid,
    kind: GitActionKind,
    params: z.record(z.string(), z.string()),
    approvalId: Ulid,
    approvalKey: z.string(),
    status: GitActionStatus,
    result: z.string().nullable(),
    requestedBy: Actor,
    createdAt: IsoDateTime,
    finishedAt: IsoDateTime.nullable(),
  })
  .openapi('GitAction')

export const GitActionCreated = z.strictObject({ actionId: Ulid, approvalId: Ulid, approvalKey: z.string(), authMode: z.enum(['webauthn', 'session', 'auto']).optional() }).openapi('GitActionCreated')

/** Webhook gövdesi (GitHub biçimi alt kümesi). Başlık: `x-tabtab-signature: sha256=<hmac>`, `x-github-event`. */
export const GitWebhookPayload = z
  .object({
    pull_request: z
      .object({
        number: z.number().int().min(1),
        title: z.string().max(500),
        state: z.enum(['open', 'closed']),
        merged: z.boolean().optional(),
        html_url: z.string().max(500).optional(),
        head: z.object({ ref: z.string().max(200) }),
        base: z.object({ ref: z.string().max(200) }),
        user: z.object({ login: z.string().max(100) }),
      })
      .optional(),
  })
  .openapi('GitWebhookPayload')

/* ---------- D-2: depo spec görünümü (spec agency-bridge-deps) ---------- */

/** İmza kaydı etiketi; TabTab imzayı doğrulamaz, "onay" demez. */
export const RepoSpecSigState = z.enum(['none', 'content_matches', 'content_changed', 'path_mismatch', 'unreadable'])

export const RepoSpecItem = z
  .strictObject({
    path: z.string(),
    number: z.number().int().min(0).nullable(),
    title: z.string().nullable(),
    status: z.string().nullable(),
    sizeBytes: z.number().int().min(0),
    tooLarge: z.boolean(),
    signature: z.strictObject({ state: RepoSpecSigState, sigPath: z.string().nullable() }),
  })
  .openapi('RepoSpecItem')

export const RepoSpecList = z
  .strictObject({ branch: z.string(), commit: z.string(), items: z.array(RepoSpecItem), truncated: z.boolean(), skipped: z.number().int().min(0) })
  .openapi('RepoSpecList')

export const RepoSpecFileQuery = z.strictObject({ path: z.string().max(300).regex(/^specs\/[A-Za-z0-9._/-]+\.md$/).refine((s) => !s.split('/').includes('..'), { message: 'invalid path' }) })

export const RepoSpecFile = z.strictObject({ path: z.string(), commit: z.string(), content: z.string() }).openapi('RepoSpecFile')

/* ---------- spec-0046: tek spec'in git imza durumu (salt okunur; TabTab imzayı doğrulamaz) ---------- */

export const SpecGitSignature = z
  .strictObject({
    source: SignatureSource,
    status: z.enum(['not_connected', 'read_failed', 'not_found', 'ambiguous', 'matched']),
    match: z.enum(['content', 'title']).nullable(),
    path: z.string().nullable(),
    branch: z.string().nullable(),
    commit: z.string().nullable(),
    signature: RepoSpecSigState.nullable(),
  })
  .openapi('SpecGitSignature')
