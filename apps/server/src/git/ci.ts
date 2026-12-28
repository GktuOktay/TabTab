import type { Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { notFound } from '../core/errors.js'
import type { WriteCtx } from '../core/tx.js'
import type { Written } from '../core/tx.js'
import { bumpRowAsync, placeholders } from '../core/rowops.js'
import { Scope, isProjectArchivedAsync } from '../core/scope.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
import { contains, insertOrder } from '../db/dialect.js'
import { AppError } from '../http/problem.js'
import { mustProjectAsync } from '../work/common.js'
import type { CiFetcher, RawCheck } from './ports.js'
import type { GitRepo } from './repo.js'

// Git CI sonucu (WP-11, F-115). Kontrol sonuçları (check-run) commit sha'sına yazılır; sha işe `[KOD-12]` anahtarıyla bağlanır
// (eşitlenmiş commit, webhook'taki commit mesajı ya da PR başlığı/dalı). İşin CI durumu, işe bağlı EN SON sha'nın kontrollerinin
// özetidir. Teslimin `ci` alanı, içindeki işlerin en kötü durumudur: `failed` ya da `running` iken teslim "delivered" olamaz (domain kuralı).

export type Ci = 'passed' | 'failed' | 'running' | 'none'

const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale'])

/** Kontrol kümesi özeti: başarısız > çalışıyor > geçti; küme boşsa `none`. */
export function aggregateCi(checks: ReadonlyArray<{ status: string; conclusion: string | null }>): Ci {
  if (checks.length === 0) return 'none'
  if (checks.some((c) => c.status === 'completed' && c.conclusion !== null && FAILED.has(c.conclusion))) return 'failed'
  if (checks.some((c) => c.status !== 'completed')) return 'running'
  return 'passed'
}

const RANK: Record<Ci, number> = { none: 0, passed: 1, running: 2, failed: 3 }
const worst = (xs: readonly Ci[]): Ci => xs.reduce<Ci>((a, b) => (RANK[b] > RANK[a] ? b : a), 'none')

const KEY_LOOSE = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,9}-\d{1,9})(?![A-Za-z0-9])/g
const KEY_BRACKET = /\[([A-Z][A-Z0-9]{1,9}-\d{1,9})\]/g
/** Başlık/ileti: `[KOD-12]`. Dal adı: gevşek `feat/KOD-12-...` (büyük harfe çevrilir). */
export const keysIn = (text: string, loose = false): string[] => [...new Set([...text.matchAll(loose ? KEY_LOOSE : KEY_BRACKET)].map((m) => m[1]!.toUpperCase()))]

interface CheckRow {
  name: string
  status: 'queued' | 'in_progress' | 'completed'
  conclusion: string | null
  url: string | null
  updated_at: string
}

export class GitCiService {
  constructor(
    private readonly d: CoreDeps,
    private readonly rows: GitRepo,
    private readonly fetcher: CiFetcher | null,
  ) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get repo(): Async<GitRepo> {
    return asAsync(this.rows)
  }

  /* ===================== yazma: kontrol sonuçları ===================== */

  /** Sonuçları sha'ya yazar, işlere bağlar, işlerin ve teslimlerin CI durumunu yeniden hesaplar. Değişen iş anahtarlarını döner. */
  async ingest(projectId: string, sha: string, checks: readonly RawCheck[], message?: string): Promise<{ issues: string[]; deliveries: number }> {
    const now = this.d.clock.nowIso()
    const sys: WriteCtx = { principal: { kind: 'system', job: 'git-ci' }, requestId: null }
    const out = await this.d.uow.writeAsync(sys, async (tx) => {
      // Dış çağrı sırasında arşivlenmiş olabilir: yazma yok.
      if (await isProjectArchivedAsync(this.db, projectId)) return { issues: [], deliveries: 0 }
      // sha → iş bağı: eşitlenmiş commit, iletideki anahtar, aynı sha'yı baş alan PR (başlık/dal).
      const keys = new Set<string>(message ? keysIn(message) : [])
      for (const r of (await this.db.all('SELECT i.key AS key FROM git_commit c JOIN git_commit_issue ci ON ci.commit_id = c.id JOIN issue i ON i.id = ci.issue_id WHERE c.project_id = ? AND c.sha = ?', [projectId, sha])) as Array<{ key: string }>) keys.add(r.key)
      for (const p of (await this.db.all('SELECT title, head_branch FROM git_pull_request WHERE project_id = ? AND head_sha = ?', [projectId, sha])) as Array<{ title: string; head_branch: string }>) {
        for (const k of keysIn(p.title)) keys.add(k)
        for (const k of keysIn(p.head_branch, true)) keys.add(k)
      }
      const issues = await this.repo.issueIdsByKeys(projectId, [...keys])
      const issueIds = [...issues.values()]
      const before = await this.ciByIssue(projectId, issueIds)

      const up = `INSERT INTO git_check_run (project_id, sha, name, status, conclusion, url, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (project_id, sha, name) DO UPDATE SET status = excluded.status, conclusion = excluded.conclusion, url = excluded.url, updated_at = excluded.updated_at`
      for (const c of checks) await this.db.run(up, [projectId, sha, c.name, c.status, c.conclusion, c.url, now])
      for (const id of issueIds) await this.db.run('INSERT INTO git_check_issue (project_id, sha, issue_id) VALUES (?, ?, ?) ON CONFLICT (project_id, sha, issue_id) DO NOTHING', [projectId, sha, id])

      const deliveries = await this.refreshDeliveries(issueIds, now)
      const after = await this.ciByIssue(projectId, issueIds)
      const state = worst([...after.values()])
      // Bildirim yalnız "başarısız"a GEÇİŞTE (aynı sha'nın her yeni kontrolünde yinelenmez).
      const newlyFailed = [...issues.entries()].filter(([, id]) => after.get(id) === 'failed' && before.get(id) !== 'failed').map(([k]) => k)
      if (issueIds.length > 0) {
        await tx.audit({ action: 'ingestCi', recordType: 'project', recordId: projectId, summary: `CI sonucu işlendi: ${[...issues.keys()].join(', ')} (${state})`, payload: { sha: sha.slice(0, 12), checks: checks.length, issues: [...issues.keys()], ci: state, deliveries } })
        if (newlyFailed.length > 0) await this.d.notifications.notifyAsync({ event: 'job_failed', title: `CI başarısız: ${newlyFailed.join(', ')}`, projectId, toPath: '/isler', record: null })
      }
      return { issues: [...issues.keys()], deliveries }
    })
    return out.value
  }

  /** İçinde verilen işlerden biri olan teslimlerin `ci` alanını işlerin en kötü durumuna çeker (teslim edilmişlere dokunmaz). */
  private async refreshDeliveries(issueIds: readonly string[], now: string): Promise<number> {
    if (issueIds.length === 0) return 0
    const rows = (await this.db.all(`SELECT DISTINCT d.id AS id, d.project_id AS project_id, d.status AS status, d.ci AS ci FROM delivery d JOIN delivery_issue di ON di.delivery_id = d.id WHERE di.issue_id IN (${placeholders(issueIds.length)})`, issueIds)) as Array<{ id: string; project_id: string; status: string; ci: Ci }>
    let changed = 0
    for (const dl of rows) {
      if (dl.status === 'delivered') continue
      const members = (await this.db.all('SELECT issue_id FROM delivery_issue WHERE delivery_id = ?', [dl.id])) as Array<{ issue_id: string }>
      const next = worst([...(await this.ciByIssue(dl.project_id, members.map((m) => m.issue_id))).values()])
      if (next !== 'none' && next !== dl.ci) {
        // Sürüm koşulu yok: değer bu işlemde okunan satırlardan türetilir.
        await bumpRowAsync(this.db, 'delivery', dl.id, { ci: next }, now, null)
        changed++
      }
    }
    return changed
  }

  /* ===================== okuma ===================== */

  private async shasOf(projectId: string, issueId: string): Promise<string[]> {
    const rows = (await this.db.all(
        `SELECT sha FROM git_check_issue WHERE project_id = ? AND issue_id = ?
         UNION SELECT c.sha FROM git_commit_issue ci JOIN git_commit c ON c.id = ci.commit_id WHERE ci.issue_id = ?
         UNION SELECT p.head_sha FROM git_pull_request p JOIN issue i ON i.id = ? WHERE p.project_id = ? AND p.head_sha IS NOT NULL AND (${contains('p.title', "'[' || i.key || ']'")} OR ${contains('upper(p.head_branch)', 'i.key')})`,
        [projectId, issueId, issueId, issueId, projectId],
      )) as Array<{ sha: string | null }>
    return rows.map((r) => r.sha).filter((s): s is string => !!s)
  }

  private async checksOf(projectId: string, sha: string): Promise<CheckRow[]> {
    return (await this.db.all('SELECT name, status, conclusion, url, updated_at FROM git_check_run WHERE project_id = ? AND sha = ? ORDER BY name', [projectId, sha])) as CheckRow[]
  }

  /** İşe bağlı en son (kontrolü olan) sha ve kontrolleri. */
  private async ciByIssue(projectId: string, issueIds: readonly string[]): Promise<Map<string, Ci>> {
    const out = new Map<string, Ci>()
    for (const id of issueIds) out.set(id, (await this.issueCi(projectId, id)).ci)
    return out
  }

  private async issueCi(projectId: string, issueId: string): Promise<{ ci: Ci; sha: string | null; checks: CheckRow[] }> {
    const shas = await this.shasOf(projectId, issueId)
    if (shas.length === 0) return { ci: 'none', sha: null, checks: [] }
    const top = (await this.db.get(`SELECT sha, MAX(updated_at) AS m, MAX(${insertOrder('git_check_run')}) AS r FROM git_check_run WHERE project_id = ? AND sha IN (${placeholders(shas.length)}) GROUP BY sha ORDER BY m DESC, r DESC LIMIT 1`, [projectId, ...shas])) as { sha: string } | undefined
    if (!top) return { ci: 'none', sha: null, checks: [] }
    const checks = await this.checksOf(projectId, top.sha)
    return { ci: aggregateCi(checks), sha: top.sha, checks }
  }

  async issueGit(p: Principal, ref: string) {
    // Kimlikle tek kayıt: arşivli projenin işini yalnız CEO açar (REQ-4).
    const issue = await asAsync(this.d.repo).issueByRef(Scope.of(p).withArchived(), ref)
    if (!issue) throw notFound()
    const st = await this.issueCi(issue.project_id, issue.id)
    const mine = (await this.repo.pulls(issue.project_id)).filter((r) => keysIn(r.title).includes(issue.key) || keysIn(r.head_branch, true).includes(issue.key))
    const pulls = await Promise.all(mine.map(async (r) => ({ number: r.number, state: r.state, url: r.url, ci: r.head_sha ? aggregateCi(await this.checksOf(issue.project_id, r.head_sha)) : ('none' as Ci), untrusted: { title: r.title } })))
    const commits = (await this.repo.commits(issue.project_id, { issueKey: issue.key, limit: 10 })).map((c) => ({ sha: c.sha, authoredAt: c.authored_at, untrusted: { subject: c.subject } }))
    return {
      issueId: issue.id,
      key: issue.key,
      ci: st.ci,
      sha: st.sha,
      checks: st.checks.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion, url: c.url, updatedAt: c.updated_at })),
      pulls,
      commits,
    }
  }

  /* ===================== yoklama (GitHub REST) ===================== */

  setGithubRepo(ctx: WriteCtx, ref: string, githubRepo: string | null): Promise<Written<null>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const proj = await mustProjectAsync(asAsync(this.d.repo), Scope.of(ctx.principal), ref)
      const r = await this.db.run('UPDATE git_connection SET github_repo = ?, version = version + 1, updated_at = ? WHERE project_id = ?', [githubRepo, this.d.clock.nowIso(), proj.id])
      if (r.changes === 0) throw new AppError(409, 'rule_violation', 'Rule violation', 'The project has no git connection.', { subcode: 'git_not_connected' })
      await tx.audit({ action: 'setGithubRepo', recordType: 'project', recordId: proj.id, after: JSON.stringify({ githubRepo }), summary: `GitHub deposu ${githubRepo ? `ayarlandı: ${githubRepo}` : 'kaldırıldı'} (${proj.code})` })
      return null
    })
  }

  /** Yoklanacak sha'lar: işe bağlı son commit'ler ve açık PR başları. */
  private async candidateShas(projectId: string): Promise<string[]> {
    const a = (await this.db.all(`SELECT c.sha AS sha FROM git_commit c JOIN git_commit_issue ci ON ci.commit_id = c.id WHERE c.project_id = ? GROUP BY c.sha ORDER BY MAX(c.authored_at) DESC, MIN(${insertOrder('c')}) LIMIT 30`, [projectId])) as Array<{ sha: string }>
    const b = (await this.db.all("SELECT head_sha AS sha FROM git_pull_request WHERE project_id = ? AND state = 'open' AND head_sha IS NOT NULL LIMIT 20", [projectId])) as Array<{ sha: string }>
    return [...new Set([...a, ...b].map((x) => x.sha))]
  }

  async pollProject(projectId: string): Promise<{ polled: number; updated: number }> {
    const c = await this.repo.connection(projectId)
    const gh = ((await this.db.get('SELECT github_repo FROM git_connection WHERE project_id = ?', [projectId])) as { github_repo: string | null } | undefined)?.github_repo
    if (!c) throw new AppError(409, 'rule_violation', 'Rule violation', 'The project has no git connection.', { subcode: 'git_not_connected' })
    if (!gh || !this.fetcher) throw new AppError(409, 'rule_violation', 'Rule violation', 'No GitHub repository is configured for CI polling.', { subcode: 'github_repo_missing' })
    let polled = 0
    let updated = 0
    for (const sha of await this.candidateShas(projectId)) {
      let checks: RawCheck[]
      try {
        checks = await this.fetcher.checkRuns(gh, sha)
      } catch {
        continue
      }
      polled++
      if (await isProjectArchivedAsync(this.db, projectId)) break // ağ çağrısı sırasında arşivlenmiş olabilir: yazma yok
      if (checks.length === 0) continue
      const before = (await this.db.all('SELECT name, status, conclusion FROM git_check_run WHERE project_id = ? AND sha = ?', [projectId, sha])) as Array<{ name: string; status: string; conclusion: string | null }>
      const same = checks.length === before.length && checks.every((n) => before.some((b) => b.name === n.name && b.status === n.status && b.conclusion === n.conclusion))
      if (same) continue
      await this.ingest(projectId, sha, checks)
      updated++
    }
    return { polled, updated }
  }

  async pollByRef(ctx: WriteCtx, ref: string) {
    const proj = await mustProjectAsync(asAsync(this.d.repo), Scope.of(ctx.principal), ref)
    const r = await this.pollProject(proj.id)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      await tx.audit({ action: 'pollGitCi', recordType: 'project', recordId: proj.id, summary: `CI yoklandı: ${proj.code} (${r.updated} değişti)`, payload: r })
      return r
    })
  }

  /** Zamanlanmış iş: GitHub deposu tanımlı tüm bağlantılar; biri başarısız olsa diğerleri sürer. */
  async pollAll(): Promise<{ ok: number; failed: number; skipped: Array<{ projectId: string; result: 'skipped:project_archived' }> }> {
    const skipped: Array<{ projectId: string; result: 'skipped:project_archived' }> = []
    if (!this.fetcher) return { ok: 0, failed: 0, skipped }
    let ok = 0
    let failed = 0
    for (const r of (await this.db.all('SELECT project_id FROM git_connection WHERE github_repo IS NOT NULL')) as Array<{ project_id: string }>) {
      // Arşivli proje: ağa çıkılmaz, satır yazılmaz, hata günlüğü yok (REQ-11).
      if (await isProjectArchivedAsync(this.db, r.project_id)) {
        skipped.push({ projectId: r.project_id, result: 'skipped:project_archived' })
        continue
      }
      try {
        await this.pollProject(r.project_id)
        ok++
      } catch {
        failed++
      }
    }
    return { ok, failed, skipped }
  }
}
