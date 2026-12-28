import type { Db } from '../db/connection.js'
import { asyncOf, type AsyncDb } from '../db/async.js'
import type { GitActionKind, RawBranch, RawCommit } from './ports.js'

// B4 SQL katmanı (spec-0004 §4). Proje kapsamı servis katmanında `mustProject` ile çözülür; burada her sorgu `project_id` alır.

export interface ConnectionRow {
  id: string
  project_id: string
  repo_path: string
  default_branch: string
  mode: 'poll' | 'webhook'
  webhook_secret: string | null
  is_product: 0 | 1
  last_sync_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
  version: number
}

export interface CommitRow {
  id: string
  project_id: string
  sha: string
  author: string
  authored_at: string
  subject: string
  branch: string | null
}

export interface PullRow {
  id: string
  project_id: string
  number: number
  title: string
  state: 'open' | 'closed' | 'merged'
  head_branch: string
  base_branch: string
  author: string
  url: string | null
  updated_at: string
  /** WP-11: PR başının sha'sı (CI sonucu bununla eşleşir). */
  head_sha?: string | null
}

export interface ActionRow {
  id: string
  project_id: string
  kind: GitActionKind
  params_json: string
  approval_id: string
  status: 'requested' | 'approved' | 'rejected' | 'running' | 'succeeded' | 'failed'
  result: string | null
  requested_by: string
  created_at: string
  updated_at: string
  finished_at: string | null
}

export interface UpdateRunRow {
  id: string
  started_at: string
  finished_at: string
  from_version: string
  to_version: string
  image_digest: string
  status: 'succeeded' | 'refused' | 'rolled_back' | 'failed'
  reason: string | null
  steps_json: string
  backup_file: string | null
}

const marks = (n: number): string => Array.from({ length: n }, () => '?').join(',')

export class GitRepo {
  constructor(private readonly conn: Db) {}

  private get db(): AsyncDb {
    return asyncOf(this.conn)
  }

  /* ---- bağlantı ---- */
  async connection(projectId: string): Promise<ConnectionRow | null> {
    return (await this.db.get('SELECT * FROM git_connection WHERE project_id = ?', [projectId]) as ConnectionRow | undefined) ?? null
  }
  async connectionByPath(repoPath: string): Promise<ConnectionRow | null> {
    return (await this.db.get('SELECT * FROM git_connection WHERE repo_path = ?', [repoPath]) as ConnectionRow | undefined) ?? null
  }
  async productPaths(): Promise<string[]> {
    return (await this.db.all('SELECT repo_path FROM git_connection WHERE is_product = 1') as Array<{ repo_path: string }>).map((r) => r.repo_path)
  }
  async pollable(): Promise<ConnectionRow[]> {
    return await this.db.all("SELECT * FROM git_connection WHERE mode = 'poll' ORDER BY created_at") as ConnectionRow[]
  }
  async upsertConnection(c: Omit<ConnectionRow, 'last_sync_at' | 'last_error' | 'version'> & { version?: number }): Promise<void> {
    await this.db.run(`INSERT INTO git_connection (id, project_id, repo_path, default_branch, mode, webhook_secret, is_product, created_at, updated_at, version)
         VALUES (@id, @project_id, @repo_path, @default_branch, @mode, @webhook_secret, @is_product, @created_at, @updated_at, 1)
         ON CONFLICT (project_id) DO UPDATE SET repo_path = excluded.repo_path, default_branch = excluded.default_branch, mode = excluded.mode,
           webhook_secret = excluded.webhook_secret, is_product = excluded.is_product, updated_at = excluded.updated_at, version = git_connection.version + 1`, { ...c })
  }
  async deleteConnection(projectId: string): Promise<boolean> {
    return (await this.db.run('DELETE FROM git_connection WHERE project_id = ?', [projectId])).changes > 0
  }
  async markSync(projectId: string, at: string, error: string | null): Promise<void> {
    await this.db.run('UPDATE git_connection SET last_sync_at = ?, last_error = ?, version = version + 1 WHERE project_id = ?', [at, error, projectId])
  }
  async commitCount(projectId: string): Promise<number> {
    return (await this.db.get('SELECT COUNT(*) AS c FROM git_commit WHERE project_id = ?', [projectId]) as { c: number }).c
  }

  /* ---- eşitleme ---- */
  async issueIdsByKeys(projectId: string, keys: readonly string[]): Promise<Map<string, string>> {
    if (!keys.length) return new Map()
    const rows = await this.db.all(`SELECT id, key FROM issue WHERE project_id = ? AND key IN (${marks(keys.length)})`, [projectId, ...keys]) as Array<{ id: string; key: string }>
    return new Map(rows.map((r) => [r.key, r.id]))
  }

  /** Tek işlemde: yeni commit'leri ekler (mevcutlar atlanır), iş bağlarını yazar, dalları yeniler. */
  async applySync(projectId: string, now: string, newId: () => string, commits: ReadonlyArray<RawCommit & { issueKeys: string[] }>, branches: readonly RawBranch[]): Promise<{ newCommits: number; linked: number }> {
    return await this.db.tx(async (): Promise<{ newCommits: number; linked: number }> => {
      let newCommits = 0
      let linked = 0
      const allKeys = [...new Set(commits.flatMap((c) => c.issueKeys))]
      const issueIds = await this.issueIdsByKeys(projectId, allKeys)
      for (const c of commits) {
        const r = await this.db.run('INSERT INTO git_commit (id, project_id, sha, author, authored_at, subject, branch, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [newId(), projectId, c.sha, c.author, c.authoredAt, c.subject, c.branch, now])
        newCommits += r.changes
        const row = (await this.db.get('SELECT id FROM git_commit WHERE project_id = ? AND sha = ?', [projectId, c.sha])) as { id: string }
        for (const k of c.issueKeys) {
          const iid = issueIds.get(k)
          if (iid) linked += (await this.db.run('INSERT INTO git_commit_issue (commit_id, issue_id) VALUES (?, ?) ON CONFLICT (commit_id, issue_id) DO NOTHING', [row.id, iid])).changes
        }
      }
      await this.db.run('DELETE FROM git_branch WHERE project_id = ?', [projectId])
      for (const x of branches) await this.db.run('INSERT INTO git_branch (project_id, name, head_sha, updated_at) VALUES (?, ?, ?, ?)', [projectId, x.name, x.headSha, now])
      return { newCommits, linked }
    })
  }

  /* ---- okuma ---- */
  async commits(projectId: string, f: { branch?: string | undefined; issueKey?: string | undefined; limit: number }): Promise<Array<CommitRow & { issues: string[] }>> {
    const where = ['c.project_id = ?']
    const params: unknown[] = [projectId]
    if (f.branch) {
      where.push('c.branch = ?')
      params.push(f.branch)
    }
    if (f.issueKey) {
      where.push('c.id IN (SELECT ci.commit_id FROM git_commit_issue ci JOIN issue i ON i.id = ci.issue_id WHERE i.key = ? AND i.project_id = ?)')
      params.push(f.issueKey, projectId)
    }
    const rows = await this.db.all(`SELECT c.* FROM git_commit c WHERE ${where.join(' AND ')} ORDER BY c.authored_at DESC, c.id DESC LIMIT ?`, [...params, f.limit]) as CommitRow[]
    if (!rows.length) return []
    const links = await this.db.all(`SELECT ci.commit_id AS cid, i.key AS key FROM git_commit_issue ci JOIN issue i ON i.id = ci.issue_id WHERE ci.commit_id IN (${marks(rows.length)}) ORDER BY i.key`, rows.map((r) => r.id)) as Array<{ cid: string; key: string }>
    return rows.map((r) => ({ ...r, issues: links.filter((l) => l.cid === r.id).map((l) => l.key) }))
  }
  async branches(projectId: string): Promise<Array<{ name: string; head_sha: string; updated_at: string }>> {
    return await this.db.all('SELECT name, head_sha, updated_at FROM git_branch WHERE project_id = ? ORDER BY name', [projectId]) as Array<{ name: string; head_sha: string; updated_at: string }>
  }
  async pulls(projectId: string): Promise<PullRow[]> {
    return await this.db.all('SELECT * FROM git_pull_request WHERE project_id = ? ORDER BY updated_at DESC, number DESC LIMIT 200', [projectId]) as PullRow[]
  }
  async upsertPull(p: PullRow): Promise<void> {
    await this.db.run(`INSERT INTO git_pull_request (id, project_id, number, title, state, head_branch, base_branch, author, url, updated_at, head_sha)
         VALUES (@id, @project_id, @number, @title, @state, @head_branch, @base_branch, @author, @url, @updated_at, @head_sha)
         ON CONFLICT (project_id, number) DO UPDATE SET title = excluded.title, state = excluded.state, head_branch = excluded.head_branch,
           base_branch = excluded.base_branch, author = excluded.author, url = excluded.url, updated_at = excluded.updated_at, head_sha = COALESCE(excluded.head_sha, git_pull_request.head_sha)`, { ...p, head_sha: p.head_sha ?? null })
  }

  /* ---- eylemler ---- */
  async insertAction(a: ActionRow): Promise<void> {
    await this.db.run('INSERT INTO git_action (id, project_id, kind, params_json, approval_id, status, result, requested_by, created_at, updated_at, finished_at) VALUES (@id, @project_id, @kind, @params_json, @approval_id, @status, @result, @requested_by, @created_at, @updated_at, @finished_at)', { ...a })
  }
  async actionByApproval(approvalId: string): Promise<ActionRow | null> {
    return (await this.db.get('SELECT * FROM git_action WHERE approval_id = ?', [approvalId]) as ActionRow | undefined) ?? null
  }
  async actions(projectId: string): Promise<Array<ActionRow & { approval_key: string }>> {
    return await this.db.all('SELECT g.*, a.key AS approval_key FROM git_action g JOIN approval a ON a.id = g.approval_id WHERE g.project_id = ? ORDER BY g.created_at DESC, g.id DESC LIMIT 100', [projectId]) as Array<ActionRow & { approval_key: string }>
  }
  /** `from` durumundaysa `to`'ya geçirir; tam bir satır değiştiyse true (tek seferlik yürütme kilidi). */
  async transition(id: string, from: ActionRow['status'], to: ActionRow['status'], now: string, result?: string | null): Promise<boolean> {
    const fin = to === 'succeeded' || to === 'failed' || to === 'rejected' ? now : null
    return (await this.db.run('UPDATE git_action SET status = ?, updated_at = ?, finished_at = COALESCE(?, finished_at), result = COALESCE(?, result) WHERE id = ? AND status = ?', [to, now, fin, result ?? null, id, from])).changes === 1
  }

  /* ---- bakım bayrağı ve güncelleme kaydı ---- */
  async flag(key: string): Promise<string | null> {
    return (await this.db.get('SELECT value FROM system_flag WHERE key = ?', [key]) as { value: string } | undefined)?.value ?? null
  }
  async setFlag(key: string, value: string | null, now: string): Promise<void> {
    if (value === null) await this.db.run('DELETE FROM system_flag WHERE key = ?', [key])
    else await this.db.run('INSERT INTO system_flag (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [key, value, now])
  }
  async insertUpdateRun(r: UpdateRunRow): Promise<void> {
    await this.db.run('INSERT INTO update_run (id, started_at, finished_at, from_version, to_version, image_digest, status, reason, steps_json, backup_file) VALUES (@id, @started_at, @finished_at, @from_version, @to_version, @image_digest, @status, @reason, @steps_json, @backup_file)', { ...r })
  }
  async updateRuns(limit: number): Promise<UpdateRunRow[]> {
    return await this.db.all('SELECT * FROM update_run ORDER BY finished_at DESC, id DESC LIMIT ?', [limit]) as UpdateRunRow[]
  }
  async lastMigration(): Promise<string | null> {
    return (await this.db.get('SELECT tag FROM schema_migration ORDER BY idx DESC LIMIT 1') as { tag: string } | undefined)?.tag ?? null
  }
}
