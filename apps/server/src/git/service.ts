import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative, isAbsolute, sep } from 'node:path'
import type { z } from 'zod'
import type { ConnectGitInput, RequestGitActionInput, GitWebhookPayload } from '@tabtab/api-contract'
import { canonicalJson, policyKindFor, type Principal } from '@tabtab/domain'
import type { ApprovalService } from '../approvals/service.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, validation } from '../core/errors.js'
import { Scope, isProjectArchivedAsync, projectArchivedError } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { currentAuthority, runInContext, type Authority } from '../db/async.js'
import { AppError } from '../http/problem.js'
import { actorLabel, auditDiff, mustProjectAsync } from '../work/common.js'
import type { ProjectRow } from '../work/rows.js'
import type { GitExecutor, GitReader } from './ports.js'
import { findRepoSpec, readRepoSpecFile, readRepoSpecs, RepoReadError } from './repo-specs.js'
import { GitRepo, type ActionRow, type ConnectionRow } from './repo.js'
import { CheckRunPayload, WorkflowRunPayload } from '@tabtab/api-contract'
import type { GitCiService } from './ci.js'

// Git bağlantısı (spec-0004 §4). OKUMA: yerel klonu yoklar ya da webhook alır; commit'ler `[KOD-12]` ile aynı projenin işine bağlanır.
// EYLEM (push/merge/tag/deploy): ajan yalnız `requestAction` çağırır (zarf onayı açar); yürütücüye YALNIZ `runApproved` ulaşır
// ve yalnız WebAuthn assertion'lı, `approved` onay satırı doğrulandıktan sonra, kayıt başına en çok bir kez.

export const ISSUE_KEY_RE = /\[([A-Z][A-Z0-9]{1,9}-\d{1,9})\]/g
const SYNC_LIMIT = 500
export const extractIssueKeys = (...texts: string[]): string[] => [...new Set(texts.flatMap((t) => [...t.matchAll(ISSUE_KEY_RE)].map((m) => m[1]!)))]

type Input<T extends z.ZodType> = z.infer<T>

/** Onaydan sonra değişen ve yürütmeyi durduran durumlar. */
const STOP_LABELS = { project_archived: 'proje arşivli', maintenance: 'bakım kipi', requester_revoked: 'isteyenin yetkisi düştü' } as const

export interface GitDeps {
  reader: GitReader
  executor: GitExecutor
  /** WP-11: CI sonucu (webhook ve yoklama). */
  ci?: GitCiService
}

export type RepoSubcode = 'not_found' | 'outside_git_root' | 'not_a_clone' | 'denylisted' | 'in_use' | 'ref_missing'

/** Dal var mı: salt okunur dosya yoklaması (`refs/heads/<b>` ve `packed-refs`); git süreci başlatılmaz. */
function branchExists(real: string, branch: string): boolean {
  if (branch.split('/').some((seg) => seg === '' || seg === '.' || seg === '..' || seg.startsWith('.'))) return false
  const gitDir = join(real, '.git')
  try {
    const st = lstatSync(join(gitDir, 'refs', 'heads', ...branch.split('/')))
    if (st.isFile()) return true
  } catch {
    /* gevşek ref yok: packed-refs'e bak */
  }
  try {
    const st = lstatSync(join(gitDir, 'packed-refs'))
    if (!st.isFile() || st.size > 8 * 1024 * 1024) return false
    const want = `refs/heads/${branch}`
    return readFileSync(join(gitDir, 'packed-refs'), 'utf8').split('\n').some((l) => !l.startsWith('#') && !l.startsWith('^') && l.slice(l.indexOf(' ') + 1).trim() === want)
  } catch {
    return false
  }
}

const noConnection = (): AppError => new AppError(409, 'rule_violation', 'Rule violation', 'The project has no git connection.', { subcode: 'git_not_connected' })

function describe(a: Input<typeof RequestGitActionInput>): { action: string; impact: string; reversible: boolean; params: Record<string, string>; type: 'push' | 'deploy' } {
  switch (a.kind) {
    case 'push':
      return { action: `git push origin ${a.branch}`, impact: `${a.branch} dalı uzak depoya gönderilir; geri alınamaz.`, reversible: false, params: { branch: a.branch }, type: 'push' }
    case 'merge':
      return { action: `git merge ${a.from} -> ${a.into}`, impact: `${a.from}, ${a.into} dalına birleştirilir (yerel klon).`, reversible: false, params: { from: a.from, into: a.into }, type: 'push' }
    case 'tag':
      return { action: `git tag ${a.tag}${a.ref ? ` @ ${a.ref}` : ''}`, impact: 'Açıklamalı etiket oluşturulur; silinebilir.', reversible: true, params: { tag: a.tag, ...(a.ref ? { ref: a.ref } : {}) }, type: 'push' }
    case 'deploy':
      return { action: `deploy ${a.ref} -> ${a.target}`, impact: `${a.ref}, ${a.target} ortamına dağıtılır.`, reversible: false, params: { target: a.target, ref: a.ref }, type: 'deploy' }
  }
}

export class GitService {
  private readonly rows: GitRepo

  constructor(
    private readonly d: CoreDeps,
    private readonly approvals: ApprovalService,
    private readonly git: GitDeps,
  ) {
    this.rows = new GitRepo(d.db)
    approvals.onEnvelopeDecided((id, decision) => this.onDecided(id, decision))
  }

  private get repo(): GitRepo {
    return this.rows
  }

  /* ===================== bağlantı ===================== */

  private async view(c: ConnectionRow, secret?: string) {
    return {
      id: c.id,
      projectId: c.project_id,
      repoPath: c.repo_path,
      defaultBranch: c.default_branch,
      mode: c.mode,
      isProduct: c.is_product === 1,
      lastSyncAt: c.last_sync_at,
      lastError: c.last_error,
      commitCount: await this.repo.commitCount(c.project_id),
      rowVersion: c.version,
      ...(secret !== undefined ? { webhookSecret: secret } : {}),
    }
  }

  /** Yazma yolunda arşivli proje 409 `project_archived`; `read: true` okuma yoludur (arşivli proje yalnız CEO'ya, adlandırılarak açılır, REQ-4). */
  private project(p: Principal, ref: string, read = false): Promise<ProjectRow> {
    const repo = this.d.repo
    return read ? mustProjectAsync(repo, Scope.of(p).withArchived(), ref, { read: true }) : mustProjectAsync(repo, Scope.of(p), ref)
  }

  async get(p: Principal, ref: string) {
    const proj = await this.project(p, ref, true)
    const c = await this.repo.connection(proj.id)
    if (!c) throw notFound()
    return this.view(c)
  }

  /* ===================== depo spec görünümü (D-2, salt okunur) ===================== */

  /** Her okumada: realpath kök altında, kayıtlı yola eşit, `.git` gerçek dizin; değilse 502 `git_read_failed`. */
  private async readableClone(p: Principal, ref: string): Promise<{ repo: string; branch: string }> {
    const proj = await this.project(p, ref, true)
    const c = await this.repo.connection(proj.id)
    if (!c) throw noConnection()
    const fail = (): AppError => new AppError(502, 'upstream_error', 'Bad gateway', 'The clone could not be read.', { subcode: 'git_read_failed' })
    try {
      const real = realpathSync(c.repo_path)
      const root = realpathSync(this.d.config.gitRoot)
      const rel = relative(root, real)
      if (real !== c.repo_path || rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw fail()
      if (!lstatSync(join(real, '.git')).isDirectory()) throw fail()
    } catch (e) {
      throw e instanceof AppError ? e : fail()
    }
    return { repo: c.repo_path, branch: c.default_branch }
  }

  private async fromRepo<T>(read: (repo: string, branch: string, bin: string) => Promise<T>, p: Principal, ref: string): Promise<T> {
    const { repo, branch } = await this.readableClone(p, ref)
    try {
      return await read(repo, branch, (this.git.reader as { bin?: string }).bin ?? 'git')
    } catch (e) {
      if (e instanceof RepoReadError) {
        if (e.kind === 'ref_missing') throw new AppError(409, 'rule_violation', 'Rule violation', 'The default branch does not exist in the clone.', { subcode: 'git_ref_missing' })
        if (e.kind === 'not_found') throw notFound()
        if (e.kind === 'too_large') throw validation({ path: 'path', code: 'too_large' })
      }
      throw new AppError(502, 'upstream_error', 'Bad gateway', 'The clone could not be read.', { subcode: 'git_read_failed' })
    }
  }

  repoSpecs(p: Principal, ref: string) {
    return this.fromRepo((repo, branch, bin) => readRepoSpecs(repo, branch, bin), p, ref)
  }

  repoSpecFile(p: Principal, ref: string, path: string) {
    return this.fromRepo((repo, branch, bin) => readRepoSpecFile(repo, branch, path, bin), p, ref)
  }

  /** spec-0046 REQ-12..REQ-14: spec'in depodaki karşılığı; salt okunur. Bağlantı yok ve okuma hatası yanıtın durumudur. */
  async specSignature(p: Principal, ref: string) {
    const spec = await this.d.specs.specByRef(Scope.of(p).withArchived(), ref)
    if (!spec) throw notFound()
    const source = spec.signature_source ?? 'tabtab'
    const body = (await this.d.specs.versionOf(spec.id, spec.current_version))!.body
    const none = { match: null, path: null, branch: null, commit: null, signature: null }
    try {
      return { source, ...(await this.fromRepo((repo, branch, bin) => findRepoSpec(repo, branch, { title: spec.title, body }, bin), p, spec.project_id)) }
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      const { subcode } = e.extra as { subcode?: string }
      if (subcode === 'git_not_connected') return { source, status: 'not_connected' as const, ...none }
      if (subcode === 'git_read_failed' || subcode === 'git_ref_missing') return { source, status: 'read_failed' as const, ...none }
      throw e
    }
  }

  /**
   * Yol `TABTAB_GIT_ROOT` altında gerçek (symlink çözülmüş) bir klon olmalı; `.git` gerçek bir DİZİN olmalı (S-09: dosya ya da
   * symlink olamaz); yasak liste ve ürün depoları reddedilir. Her çağrıda realpath yeniden çözülür. Hata: alt kod (yalnız CEO'ya gösterilir).
   */
  async inspectRepo(input: string, opts: { branch?: string; ignoreProject?: string; skipProduct?: boolean } = {}): Promise<{ ok: true; path: string } | { ok: false; subcode: RepoSubcode }> {
    let real: string
    let root: string
    try {
      real = realpathSync(input)
      root = realpathSync(this.d.config.gitRoot)
    } catch {
      return { ok: false, subcode: 'not_found' }
    }
    const rel = relative(root, real)
    if (rel === '' || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) return { ok: false, subcode: 'outside_git_root' }
    try {
      if (!lstatSync(join(real, '.git')).isDirectory()) return { ok: false, subcode: 'not_a_clone' }
    } catch {
      return { ok: false, subcode: 'not_a_clone' }
    }
    const banned = [...this.d.config.gitDenylist, ...(opts.skipProduct ? [] : await this.repo.productPaths())]
    for (const b of banned) {
      let rb = b
      try {
        rb = realpathSync(b)
      } catch {
        /* var olmayan yasak yol yazıldığı gibi karşılaştırılır */
      }
      if (real === rb || real.startsWith(rb + sep)) return { ok: false, subcode: 'denylisted' }
    }
    const other = await this.repo.connectionByPath(real)
    if (other && other.project_id !== opts.ignoreProject) return { ok: false, subcode: 'in_use' }
    if (opts.branch !== undefined && !branchExists(real, opts.branch)) return { ok: false, subcode: 'ref_missing' }
    return { ok: true, path: real }
  }

  private async resolveRepoPath(input: string): Promise<string> {
    const r = await this.inspectRepo(input, { skipProduct: true })
    if (r.ok) return r.path
    // `in_use` bağlantı kuralında ayrı (409); öbür alt kodlar tek doğrulama hatası.
    if (r.subcode === 'in_use') return realpathSync(input)
    throw validation({ path: 'repoPath', code: r.subcode })
  }

  connect(ctx: WriteCtx, ref: string, input: Input<typeof ConnectGitInput>): Promise<Written<Awaited<ReturnType<GitService['view']>>>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const proj = await this.project(ctx.principal, ref)
      const path = await this.resolveRepoPath(input.repoPath)
      const other = await this.repo.connectionByPath(path)
      if (other && other.project_id !== proj.id) throw new AppError(409, 'rule_violation', 'Rule violation', 'This clone is already connected to another project.', { subcode: 'git_repo_in_use' })
      const prev = await this.repo.connection(proj.id)
      const now = this.d.clock.nowIso()
      const secret = input.mode === 'webhook' ? randomBytes(32).toString('hex') : null
      await this.repo.upsertConnection({ id: prev?.id ?? this.d.ids.next('gc'), project_id: proj.id, repo_path: path, default_branch: input.defaultBranch, mode: input.mode, webhook_secret: secret, is_product: input.isProduct ? 1 : 0, created_at: prev?.created_at ?? now, updated_at: now })
      const cur = (await this.repo.connection(proj.id))!
      await tx.audit({ action: 'connectGit', recordType: 'project', recordId: proj.id, ...auditDiff(prev ? { mode: prev.mode, isProduct: prev.is_product } : null, { mode: cur.mode, isProduct: cur.is_product }), summary: `Git bağlantısı ${prev ? 'güncellendi' : 'kuruldu'}: ${proj.code} (${cur.mode})` })
      return this.view(cur, secret ?? undefined)
    })
  }

  disconnect(ctx: WriteCtx, ref: string): Promise<Written<null>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const proj = await this.project(ctx.principal, ref)
      if (!(await this.repo.deleteConnection(proj.id))) throw notFound()
      await tx.audit({ action: 'connectGit', recordType: 'project', recordId: proj.id, summary: `Git bağlantısı kaldırıldı: ${proj.code}` })
      return null
    })
  }

  /* ===================== eşitleme (salt okunur) ===================== */

  /** İş yoklaması ve elle eşitleme: yalnız okur, ağa çıkmaz. Hata bağlantı satırına yazılır. */
  async syncProject(projectId: string): Promise<{ commits: number; newCommits: number; linked: number; branches: number }> {
    // Arka plan yazıcısı arşivli projeye yazmaz (REQ-11); çağıranlar (`pollAll`, webhook, elle eşitleme) önceden eler, bu son kapıdır.
    if (await isProjectArchivedAsync(this.d.db, projectId)) throw projectArchivedError()
    const c = await this.repo.connection(projectId)
    if (!c) throw noConnection()
    const now = this.d.clock.nowIso()
    try {
      const [raw, branches] = await Promise.all([this.git.reader.log(c.repo_path, { limit: SYNC_LIMIT }), this.git.reader.branches(c.repo_path)])
      const commits = raw.map((r) => ({ ...r, issueKeys: extractIssueKeys(r.subject, r.body) }))
      const r = await this.writeSync(c, async () => {
        const applied = await this.repo.applySync(projectId, now, () => this.d.ids.next('gm'), commits, branches)
        await this.repo.markSync(projectId, now, null)
        return applied
      })
      return { commits: commits.length, newCommits: r.newCommits, linked: r.linked, branches: branches.length }
    } catch (e) {
      if (e instanceof AppError) throw e
      await this.writeSync(c, () => this.repo.markSync(projectId, now, (e as Error).message.slice(0, 300)))
      throw new AppError(409, 'rule_violation', 'Rule violation', 'The clone could not be read.', { subcode: 'git_read_failed' })
    }
  }

  /** Eşitleme yazması: arşiv (REQ-11) ve okunan klonun hâlâ bağlı olduğu, yazmayla aynı işlemde denetlenir. */
  private writeSync<T>(c: ConnectionRow, write: () => Promise<T>): Promise<T> {
    return this.d.db.tx(async () => {
      if (await isProjectArchivedAsync(this.d.db, c.project_id)) throw projectArchivedError()
      if ((await this.repo.connection(c.project_id))?.repo_path !== c.repo_path) throw noConnection()
      return write()
    })
  }

  async syncByRef(ctx: WriteCtx, ref: string) {
    const proj = await this.project(ctx.principal, ref)
    const r = await this.syncProject(proj.id)
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      await tx.audit({ action: 'syncGit', recordType: 'project', recordId: proj.id, summary: `Git eşitlendi: ${proj.code} (+${r.newCommits} commit)`, payload: r })
      return r
    })
    return w
  }

  /** Zamanlanmış iş: tüm `poll` bağlantıları; biri başarısız olsa diğerleri sürer. */
  async pollAll(): Promise<{ ok: number; failed: number; skipped?: Array<{ projectId: string; result: 'skipped:project_archived' }> }> {
    let ok = 0
    let failed = 0
    const skipped: Array<{ projectId: string; result: 'skipped:project_archived' }> = []
    for (const c of await this.repo.pollable()) {
      // Arşivli proje: sessizce atlanır (hata günlüğü ve bağlantı satırı yazımı yok, REQ-11).
      if (await isProjectArchivedAsync(this.d.db, c.project_id)) {
        skipped.push({ projectId: c.project_id, result: 'skipped:project_archived' })
        continue
      }
      try {
        await this.syncProject(c.project_id)
        ok++
      } catch {
        // Yoklama sırasında arşivlendiyse hata değil, atlama.
        if (await isProjectArchivedAsync(this.d.db, c.project_id)) skipped.push({ projectId: c.project_id, result: 'skipped:project_archived' })
        else failed++
      }
    }
    // WP-11: GitHub deposu tanımlı bağlantılarda CI sonuçları da yoklanır (hata bağlantıyı etkilemez).
    const ci = await this.git.ci?.pollAll().catch(() => undefined)
    if (ci) for (const x of ci.skipped) if (!skipped.some((y) => y.projectId === x.projectId)) skipped.push(x)
    // `skipped` yalnız atlanan varsa döner (mevcut `{ ok, failed }` sözleşmesi bozulmaz).
    return skipped.length > 0 ? { ok, failed, skipped } : { ok, failed }
  }

  /** Webhook: HMAC doğrulaması (zamanlama güvenli) sonra PR olayı ya da `push` → eşitleme. Kaynak adresi rota katmanında denetlenir. */
  async webhook(projectRef: string, rawBody: Buffer, signature: string | undefined, event: string | undefined): Promise<void> {
    // Arşiv durumu HMAC'ten SONRA bakılır (S-07): hatalı imza her durumda 401; `{ read: true }` arşivliyi 409'a çevirmeden çözer.
    const proj = await mustProjectAsync(this.d.repo, Scope.of({ kind: 'system', job: 'git-webhook' }), projectRef, { read: true })
    const c = await this.repo.connection(proj.id)
    if (!c || c.mode !== 'webhook' || !c.webhook_secret) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.')
    const want = createHmac('sha256', c.webhook_secret).update(rawBody).digest('hex')
    const got = (signature ?? '').replace(/^sha256=/, '')
    const a = Buffer.from(want)
    const b = Buffer.from(got)
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.')
    // Geçerli imza, arşivli proje: 2xx ve hiçbir şey yazılmaz (REQ-11; GitHub yeniden denemesin).
    if (proj.archived_at !== null) return
    if (event === 'pull_request') {
      let parsed: Input<typeof GitWebhookPayload>
      try {
        parsed = JSON.parse(rawBody.toString('utf8')) as Input<typeof GitWebhookPayload>
      } catch {
        throw validation({ path: 'body', code: 'invalid_json' })
      }
      const pr = parsed.pull_request
      if (!pr) throw validation({ path: 'pull_request', code: 'required' })
      const headSha = (pr.head as { sha?: unknown }).sha
      const pull: Parameters<GitRepo['upsertPull']>[0] = { id: this.d.ids.next('gp'), project_id: proj.id, number: pr.number, title: pr.title, state: pr.state === 'open' ? 'open' : pr.merged ? 'merged' : 'closed', head_branch: pr.head.ref, base_branch: pr.base.ref, author: pr.user.login, url: pr.html_url ?? null, updated_at: this.d.clock.nowIso(), head_sha: typeof headSha === 'string' && /^[0-9a-f]{7,64}$/.test(headSha) ? headSha : null }
      await this.d.db.tx(async () => {
        if (await isProjectArchivedAsync(this.d.db, proj.id)) return
        await this.repo.upsertPull(pull)
      })
    } else if ((event === 'check_run' || event === 'workflow_run') && this.git.ci) {
      let json: unknown
      try {
        json = JSON.parse(rawBody.toString('utf8'))
      } catch {
        throw validation({ path: 'body', code: 'invalid_json' })
      }
      if (event === 'check_run') {
        const r = CheckRunPayload.safeParse(json)
        if (!r.success) throw validation({ path: 'check_run', code: 'invalid' })
        const c = r.data.check_run
        await this.git.ci.ingest(proj.id, c.head_sha, [{ name: c.name, status: c.status, conclusion: c.conclusion ?? null, url: c.html_url ?? null }], c.head_commit_message)
      } else {
        const r = WorkflowRunPayload.safeParse(json)
        if (!r.success) throw validation({ path: 'workflow_run', code: 'invalid' })
        const c = r.data.workflow_run
        const status = c.status === 'completed' ? 'completed' : c.status === 'in_progress' ? 'in_progress' : 'queued'
        await this.git.ci.ingest(proj.id, c.head_sha, [{ name: c.name, status, conclusion: c.conclusion ?? null, url: c.html_url ?? null }], c.head_commit?.message)
      }
    } else if (event === 'push') {
      await this.syncProject(proj.id).catch(() => undefined)
    }
  }

  /* ===================== okuma ===================== */

  async commits(p: Principal, ref: string, q: { branch?: string | undefined; issue?: string | undefined; limit: number }) {
    const proj = await this.project(p, ref, true)
    return (await this.repo.commits(proj.id, { branch: q.branch, issueKey: q.issue, limit: q.limit })).map((c) => ({ id: c.id, sha: c.sha, author: c.author, authoredAt: c.authored_at, subject: c.subject, branch: c.branch, issues: c.issues }))
  }

  async branches(p: Principal, ref: string) {
    return (await this.repo.branches((await this.project(p, ref, true)).id)).map((b) => ({ name: b.name, headSha: b.head_sha, updatedAt: b.updated_at }))
  }

  async pulls(p: Principal, ref: string) {
    return (await this.repo.pulls((await this.project(p, ref, true)).id)).map((r) => ({ number: r.number, title: r.title, state: r.state, headBranch: r.head_branch, baseBranch: r.base_branch, author: r.author, url: r.url, updatedAt: r.updated_at, issues: extractIssueKeys(r.title) }))
  }

  async actions(p: Principal, ref: string) {
    const proj = await this.project(p, ref, true)
    return (await this.repo.actions(proj.id)).map((a) => ({
      id: a.id,
      projectId: a.project_id,
      kind: a.kind,
      params: JSON.parse(a.params_json) as Record<string, string>,
      approvalId: a.approval_id,
      approvalKey: a.approval_key,
      status: a.status,
      result: a.result,
      requestedBy: a.requested_by,
      createdAt: a.created_at,
      finishedAt: a.finished_at,
    }))
  }

  /* ===================== eylem isteği (ajan) ===================== */

  /** Eylemi YÜRÜTMEZ: zarf onayı + `git_action` satırı tek işlemde doğar. Onay metni sunucuda parametrelerden üretilir. */
  async requestAction(ctx: WriteCtx, ref: string, input: Input<typeof RequestGitActionInput>): Promise<Written<{ actionId: string; approvalId: string; approvalKey: string; authMode: 'webauthn' | 'session' | 'auto' }>> {
    const proj = await this.project(ctx.principal, ref)
    if (!(await this.repo.connection(proj.id))) throw noConnection()
    const desc = describe(input)
    const actionId = this.d.ids.next('ga')
    const by = actorLabel(ctx.principal)
    const w = await this.approvals.createAsync(
      ctx,
      { projectId: proj.id, type: desc.type, action: desc.action, impact: desc.impact, reversible: desc.reversible, evidence: [`git_action:${actionId}`, `repo:${proj.code}`, `params:${canonicalJson(desc.params)}`] },
      async (_tx, ap) => {
        if (!(await this.repo.connection(proj.id))) throw noConnection()
        const now = this.d.clock.nowIso()
        await this.repo.insertAction({ id: actionId, project_id: proj.id, kind: input.kind, params_json: JSON.stringify(desc.params), approval_id: ap.id, status: 'requested', result: null, requested_by: by, created_at: now, updated_at: now, finished_at: null })
      },
      { policyKind: policyKindFor(desc.type, input.kind) },
    )
    // WP-14: politikası `auto` olan eylem onay beklemez; satır kalıcı olduktan sonra burada yürür (CEO kararı yok, `decided_by = policy`).
    await this.approvals.settleAuto(w.value.row.id)
    return { auditId: w.auditId, value: { actionId, approvalId: w.value.body.id, approvalKey: w.value.body.key, authMode: w.value.row.auth_mode ?? 'session' } }
  }

  /* ===================== yürütme (yalnız onay sonrası) ===================== */

  private async onDecided(approvalId: string, decision: 'approved' | 'rejected'): Promise<void> {
    const a = await this.repo.actionByApproval(approvalId)
    if (!a) return
    if (decision === 'rejected') {
      await this.d.db.tx(async () => {
        await this.repo.transition(a.id, 'requested', 'rejected', this.d.clock.nowIso())
      }, { cls: 'guvenlik' })
      return
    }
    // `auto` kipinde bu akış isteyenindir: yetkisi, `system` bağlamı açılmadan önce yakalanır.
    const requester = currentAuthority()
    await runInContext({ kind: 'system', name: 'git-action' }, () => this.runApproved(a, requester))
  }

  /**
   * Yürütücünün TEK giriş noktası. Kapıların hepsi `requested → running` ile AYNI işlemde okunur: (1) onay satırı `approved` ve
   * WebAuthn assertion'ı kayıtlı, (2) onay türü eylemle uyumlu, (3) bağlantı hâlâ var (yürütücü yolu buradan alır), (4) proje arşivli
   * değil, bakım kapalı, `auto` kipinde isteyenin yetkisi sürüyor, (5) geçiş tek satır değiştirir (iki kez yürümez).
   */
  private async runApproved(a: ActionRow, requester: Authority | null): Promise<void> {
    const { clock } = this.d
    const sys: WriteCtx = { principal: { kind: 'system', job: 'git-action' }, requestId: null }
    const { value: repoPath } = await this.d.uow.writeAsync(sys, async (tx): Promise<string | null> => {
      const fail = async (msg: string): Promise<null> => {
        await this.repo.transition(a.id, 'requested', 'failed', clock.nowIso(), msg)
        return null
      }
      const ap = await this.d.specs.rawApproval(a.approval_id)
      // Kapı, onayın AÇILIRKEN kayda yazılan kipine göre: webauthn = CEO + assertion; session = CEO oturumu; auto = politika.
      const mode = ap?.auth_mode ?? 'session'
      const decidedOk = ap !== null && ap.status === 'approved' && (mode === 'auto' ? ap.decided_by === 'policy' : ap.decided_by === 'ceo' && (mode === 'session' || ap.assertion_json !== null))
      if (!ap || !decidedOk) return fail('not_approved')
      if (ap.type !== (a.kind === 'deploy' ? 'deploy' : 'push')) return fail('type_mismatch')
      const conn = await this.repo.connection(a.project_id)
      if (!conn) return fail('not_connected')
      // Onaydan sonra durum değiştiyse yürütücü çağrılmaz; eylem `failed` olur (kalıcı: kendiliğinden yürümez, yeni istek gerekir).
      const stop = await this.stopReason(a.project_id, mode === 'auto' ? requester : null)
      if (stop) {
        if (await this.repo.transition(a.id, 'requested', 'failed', clock.nowIso(), stop)) {
          await tx.audit({ action: 'executeGitAction', recordType: 'approval', recordId: a.approval_id, summary: `Git eylemi yürütülmedi (${STOP_LABELS[stop]}): ${a.kind}`, payload: { kind: a.kind, ok: false, reason: stop } })
        }
        return null
      }
      return (await this.repo.transition(a.id, 'requested', 'running', clock.nowIso())) ? conn.repo_path : null
    })
    if (repoPath === null) return
    let result: { ok: boolean; output: string }
    try {
      result = await this.git.executor.run({ actionId: a.id, kind: a.kind, params: JSON.parse(a.params_json) as Record<string, string>, repoPath })
    } catch (e) {
      result = { ok: false, output: `executor_error: ${(e as Error).message.slice(0, 500)}` }
    }
    // Dış etki oldu: sonuç uzun sıra sınıfında yazılır, eylem `running` kalmaz.
    await this.d.uow.writeAsync(sys, async (tx) => {
      await this.repo.transition(a.id, 'running', result.ok ? 'succeeded' : 'failed', clock.nowIso(), result.output.slice(0, 2000))
      await tx.audit({ action: 'executeGitAction', recordType: 'approval', recordId: a.approval_id, summary: `Git eylemi ${result.ok ? 'yürütüldü' : 'başarısız'}: ${a.kind}`, payload: { kind: a.kind, ok: result.ok, ...((await isProjectArchivedAsync(this.d.db, a.project_id)) ? { archivedDuringRun: true } : {}) } })
      await this.d.notifications.notifyAsync({ event: result.ok ? 'info' : 'job_failed', title: `Git ${a.kind} ${result.ok ? 'tamamlandı' : 'başarısız'}`, projectId: a.project_id, toPath: '/onaylar', record: null })
    }, { cls: 'guvenlik' })
  }

  private async stopReason(projectId: string, requester: Authority | null): Promise<keyof typeof STOP_LABELS | null> {
    if (await isProjectArchivedAsync(this.d.db, projectId)) return 'project_archived'
    if ((await this.repo.flag('maintenance')) !== null) return 'maintenance'
    if (requester?.kind !== 'recheck') return null
    try {
      await requester.run()
      return null
    } catch (e) {
      if (e instanceof AppError) return 'requester_revoked'
      throw e
    }
  }
}
