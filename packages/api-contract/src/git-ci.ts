import { z, Ulid, IsoDateTime } from './common.js'
import { GitRef } from './git.js'

// Git CI sonucu, PR geri bağı ve sürüm notu (WP-11; F-115..F-117). CI sonucu GitHub'dan yoklanır ya da yerel webhook ile gelir
// (`check_run`, `workflow_run`); işe commit mesajındaki `[KOD-12]` anahtarıyla bağlanır.

export const CiState = z.enum(['passed', 'failed', 'running', 'none']).openapi('CiState')

export const GitCheck = z
  .strictObject({
    name: z.string(),
    status: z.enum(['queued', 'in_progress', 'completed']),
    conclusion: z.string().nullable(),
    url: z.string().nullable(),
    updatedAt: IsoDateTime,
  })
  .openapi('GitCheck')

/** İş üzerinde kod görünümü: CI özeti, kontroller, PR'lar ve bağlı commit'ler. Serbest metin (başlık, ileti) `untrusted` altında. */
export const IssueGitInfo = z
  .strictObject({
    issueId: Ulid,
    key: z.string(),
    ci: CiState,
    sha: z.string().nullable(),
    checks: z.array(GitCheck),
    pulls: z.array(z.strictObject({ number: z.number().int(), state: z.enum(['open', 'closed', 'merged']), url: z.string().nullable(), ci: CiState, untrusted: z.strictObject({ title: z.string() }) })),
    commits: z.array(z.strictObject({ sha: z.string(), authoredAt: IsoDateTime, untrusted: z.strictObject({ subject: z.string() }) })),
  })
  .openapi('IssueGitInfo')

export const SetGithubRepoInput = z.strictObject({ githubRepo: z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/).nullable() }).openapi('SetGithubRepoInput')

export const CiPollResult = z.strictObject({ polled: z.number().int(), updated: z.number().int() }).openapi('CiPollResult')

export const CreateReleaseNotesInput = z
  .strictObject({
    from: GitRef,
    to: GitRef.default('HEAD'),
    title: z.string().trim().min(1).max(200).optional(),
  })
  .openapi('CreateReleaseNotesInput')

export const ReleaseNotesCreated = z
  .strictObject({ documentId: Ulid, documentKey: z.string(), from: z.string(), to: z.string(), issues: z.number().int(), pulls: z.number().int(), commits: z.number().int() })
  .openapi('ReleaseNotesCreated')

/** Webhook gövdesi alt kümesi: `check_run` ve `workflow_run` (GitHub biçimi). Yalnız sunucuda ayrıştırılır; OpenAPI'de görünmez. */
const Sha = z.string().regex(/^[0-9a-f]{7,64}$/)
export const CheckRunPayload = z.object({
  check_run: z.object({
    name: z.string().min(1).max(200),
    head_sha: Sha,
    status: z.enum(['queued', 'in_progress', 'completed']),
    conclusion: z.string().max(50).nullable().optional(),
    html_url: z.string().max(500).nullable().optional(),
    head_commit_message: z.string().max(2000).optional(),
  }),
})
export const WorkflowRunPayload = z.object({
  workflow_run: z.object({
    name: z.string().min(1).max(200),
    head_sha: Sha,
    status: z.enum(['queued', 'in_progress', 'completed', 'requested', 'waiting', 'pending']),
    conclusion: z.string().max(50).nullable().optional(),
    html_url: z.string().max(500).nullable().optional(),
    head_commit: z.object({ message: z.string().max(2000) }).nullable().optional(),
  }),
})
