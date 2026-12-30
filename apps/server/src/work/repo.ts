import { awaitsTabtabSql } from '../specs/repo.js'
import { isUlid } from '@tabtab/api-contract'
import { type AsyncDb } from '../db/async.js'
import { addExtras } from '../core/listfilter.js'
import { runPageAsync, type OrderKey, type Page } from '../core/paging.js'
import { nextCounterAsync, raiseCounterAsync } from '../core/rowops.js'
import { AppError } from '../http/problem.js'
import { assertProjectWritableAsync, type Scope } from '../core/scope.js'
import { insertOrder } from '../db/dialect.js'
import type { OpenDependencies } from '@tabtab/domain'
import type { AuditFeedRow, ActivityRow, CommentRow, IssueRow, LabelRow, LinkRow, PhaseRow, ProjectRow, SpecInfo, StateRow, WindowRow } from './rows.js'

// TEK SQL YERİ (T-15, §20.7): çekirdek kaynakların tüm sorguları burada ve `Scope` parametresiyle yazılır; servisler
// (`src/work/*.ts`, `repo.ts` hariç) `db.prepare` çağıramaz (eslint). Okumalar kapsamlıdır (`scope.where`); `raw*` ve
// yazma yöntemleri yalnız servis tarafından yetki + kapsam kontrolünden SONRA, bulunan kaydın kimliğiyle çağrılır.

type Val = string | number | null

const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(',')

/** spec-0043: `x` işinin açık (durumu `done` olmayan) doğrudan bağımlılığı var mı; görünürlükten bağımsız, kilidin SQL'i. */
export const openDependencySql = (x: string): string => `EXISTS (SELECT 1 FROM issue_relation r JOIN issue d ON d.id = r.to_id WHERE r.from_id = ${x}.id AND r.type = 'blocked_by' AND d.status <> 'done')`

const PROJECT_COLS = { project: 'p.id', code: 'p.code', visibility: 'p.visibility' }
const issueCols = { project: 'i.project_id', visibility: 'i.visibility' }

export interface IssueFilter {
  projects?: string[] | undefined
  status?: string[] | undefined
  assignee?: string[] | undefined
  label?: string[] | undefined
  cycle?: string[] | undefined
  module?: string[] | undefined
  q?: string | undefined
  priority?: string[] | undefined
  from?: string | undefined
  to?: string | undefined
  overdue?: boolean | undefined
  /** spec-0043: yalnız bağımlılık bekleyen açık işler; müşteri görünümünde yok sayılır. */
  locked?: boolean | undefined
  /** Geciken eşiği (YYYY-MM-DD); verilmezse sunucu günü. */
  today?: string | undefined
  root?: boolean | undefined
  parent?: string | undefined
  cond?: ReadonlyArray<{ f: 'title' | 'key'; o: 'contains' | 'notContains' | 'equals' | 'notEquals'; v: string }> | undefined
  archived?: boolean | undefined
  sort?: ReadonlyArray<{ key: IssueSortKey; dir: 'asc' | 'desc' }> | undefined
  cursor?: string | undefined
  limit?: number | undefined
}

export type IssueSortKey = 'updated' | 'created' | 'priority' | 'due' | 'sequence' | 'name' | 'manual'

const ISSUE_SORT: Record<IssueSortKey, string> = {
  updated: 'i.updated_at',
  created: 'i.created_at',
  priority: "CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END",
  due: "COALESCE(i.due, '9999-12-31')",
  sequence: 'i.sequence',
  name: 'lower(i.title)',
  manual: 'i.sort_key',
}

export const DEFAULT_ISSUE_SORT: ReadonlyArray<{ key: IssueSortKey; dir: 'asc' | 'desc' }> = [{ key: 'updated', dir: 'desc' }]

export const issueOrderKeys = (sort: IssueFilter['sort']): OrderKey[] => (sort && sort.length ? sort : DEFAULT_ISSUE_SORT).map((s) => ({ expr: ISSUE_SORT[s.key], dir: s.dir }))

/** `%` ve `_` kaçışı (`LIKE ... ESCAPE '\'`). */
const likeEsc = (s: string): string => s.replace(/[\\%_]/g, (m) => `\\${m}`)

export class WorkRepo {
  constructor(private readonly db: AsyncDb) {}

  /* ===================== sayaç, anahtar ===================== */

  /** Sayaçtan sıradaki numara (aynı işlemde; satır yoksa 1'den başlar). */
  async nextCounter(projectId: string, kind: string): Promise<number> {
    if (kind !== 'answer') return await nextCounterAsync(this.db, projectId, kind)
    // Yanıt ve netleştirme tek sırayı paylaşır; sayaç geride kalmışsa (eski aktarım) kullanılmış en büyük numaranın üstüne çekilir.
    const used = await this.db.get('SELECT COALESCE((SELECT MAX(seq) FROM question_answer), 0) AS a, COALESCE((SELECT MAX(seq) FROM question_clarification), 0) AS c') as { a: number; c: number }
    return await nextCounterAsync(this.db, projectId, kind, Math.max(used.a, used.c) + 1)
  }

  async initCounters(projectId: string, kinds: readonly string[]): Promise<void> {
    for (const k of kinds) await raiseCounterAsync(this.db, projectId, k)
  }

  async agentExists(id: string): Promise<boolean> {
    return await this.db.get('SELECT 1 FROM agent WHERE id = ?', [id]) !== undefined
  }

  /* ===================== proje ===================== */

  /** Kod ya da id (`ULID`) ya da eski kod (alias); kapsam dışı ya da yok → null. */
  async projectByRef(scope: Scope, ref: string): Promise<ProjectRow | null> {
    const w = scope.where(PROJECT_COLS, { isProject: true })
    if (isUlid(ref)) return ((await this.db.get(`SELECT p.* FROM project p WHERE p.id = ? AND ${w.sql}`, [ref, ...w.params])) as ProjectRow | undefined) ?? null
    const row = await this.db.readTx(async () => (await this.db.get(`SELECT p.* FROM project p WHERE p.code = ? AND ${w.sql}`, [ref, ...w.params])) ?? (await this.db.get(`SELECT p.* FROM project p WHERE p.id = (SELECT project_id FROM project_key_alias WHERE old_code = ?) AND ${w.sql}`, [ref, ...w.params])))
    return (row as ProjectRow | undefined) ?? null
  }

  /** Alias dahil tüm kodlar (K-27 benzersizlik); yalnız oluşturma doğrulaması için. */
  async takenProjectCodes(): Promise<string[]> {
    const rows = await this.db.readTx(async () => [...(await this.db.all('SELECT code FROM project')), ...(await this.db.all('SELECT old_code AS code FROM project_key_alias'))])
    return (rows as Array<{ code: string }>).map((r) => r.code)
  }

  /**
   * Proje kodları/id'leri → kapsam içindeki proje id'leri (liste süzgeci; TÜM listelerin ortak çözüm noktası). Salt okunur: `scope`
   * değişmez. Adlandırılmış arşivli projeyi açmak isteyen liste `namedScopeAsync` (`work/named-scope.ts`) kullanır.
   */
  async projectIdsByRefs(scope: Scope, refs: readonly string[]): Promise<string[]> {
    if (!refs.length) return []
    const w = scope.where(PROJECT_COLS, { isProject: true })
    return (await this.db.all(`SELECT p.id FROM project p WHERE (p.id IN (${placeholders(refs.length)}) OR p.code IN (${placeholders(refs.length)})) AND ${w.sql}`, [...refs, ...refs, ...w.params]) as Array<{ id: string }>).map((r) => r.id)
  }

  async listProjects(scope: Scope, q: { cursor?: string | undefined; limit?: number | undefined }): Promise<Page<ProjectRow>> {
    return await runPageAsync<ProjectRow>({
      db: this.db,
      select: 'SELECT p.* FROM project p',
      idExpr: 'p.id',
      where: scope.where(PROJECT_COLS, { isProject: true }),
      keys: [{ expr: 'p.code', dir: 'asc' }],
      cursor: q.cursor,
      limit: q.limit,
      map: (rows) => rows as unknown as ProjectRow[],
    })
  }

  /** Yazma koruması (K-2): kaydın proje kimliği arşivliyse 409 `project_archived` (`uow.write` içinde çağrılır). */
  async guardProjectWrite(projectId: string | null): Promise<void> {
    await assertProjectWritableAsync(this.db, projectId)
  }

  /**
   * Arşiv önizleme/sonuç sayıları (REQ-9): açık soru, bekleyen onay, imza bekleyen spec (`awaiting_signature`), etkin kira
   * (`released_at IS NULL`). Mevcut pano sayaçlarıyla aynı tanımlar (`dashboard`, `summary`); kayıt arşivli (`archived_at`) olanlar sayılmaz.
   */
  async archiveCounts(projectId: string): Promise<{ openQuestions: number; pendingApprovals: number; pendingSignatures: number; activeClaims: number }> {
    const one = async (sql: string): Promise<number> => ((await this.db.get(sql, [projectId])) as { c: number }).c
    const [openQuestions, pendingApprovals, pendingSignatures, activeClaims] = await this.db.readTx(() => Promise.all([
      one("SELECT COUNT(*) AS c FROM question WHERE project_id = ? AND status = 'open' AND archived_at IS NULL"),
      one("SELECT COUNT(*) AS c FROM approval WHERE project_id = ? AND status = 'pending' AND archived_at IS NULL"),
      one(`SELECT COUNT(*) AS c FROM spec WHERE project_id = ? AND status = 'awaiting_signature' AND archived_at IS NULL AND ${awaitsTabtabSql('spec.project_id')}`),
      one('SELECT COUNT(*) AS c FROM issue_claim WHERE released_at IS NULL AND issue_id IN (SELECT id FROM issue WHERE project_id = ?)'),
    ]))
    return { openQuestions, pendingApprovals, pendingSignatures, activeClaims }
  }

  /** Projenin etkin kiralarını serbest bırakır (`forced`/`project_archived`); iş satırlarına dokunmaz. Dönüş: bırakılan sayısı. Arşivleme `tx`'inde çağrılır. */
  async releaseProjectClaims(projectId: string, nowIso: string): Promise<number> {
    return (await this.db.run("UPDATE issue_claim SET released_at = ?, release_reason = 'forced', release_note = 'project_archived' WHERE released_at IS NULL AND issue_id IN (SELECT id FROM issue WHERE project_id = ?)", [nowIso, projectId])).changes
  }

  async insertProject(r: ProjectRow & { created_by: string }): Promise<void> {
    await this.db.run(`INSERT INTO project (id, code, title, description, status, start_date, target_date, active_phase_id, visibility, customer_name, color, repo, tags, created_at, updated_at, version, archived_at, created_by)
         VALUES (@id, @code, @title, @description, @status, @start_date, @target_date, @active_phase_id, @visibility, @customer_name, @color, @repo, @tags, @created_at, @updated_at, @version, @archived_at, @created_by)`, { ...r })
  }

  /** Whitelist'li alan güncellemesi; `version` bir artar. `expected` verilmişse satır sürümü de tutmalıdır (spec-0031 Y2). */
  async update(table: 'project' | 'issue' | 'cycle' | 'module', id: string, fields: Record<string, Val>, nowIso: string, expected: number | null = null): Promise<void> {
    const cols = Object.keys(fields)
    if (cols.some((c) => !/^[a-z_]+$/.test(c))) throw new Error('bad column name')
    const set = [...cols.map((c) => `"${c}" = @${c}`), 'version = version + 1', 'updated_at = @_now'].join(', ')
    const where = expected === null ? '' : ' AND version = @_expected'
    const r = await this.db.run(`UPDATE ${table} SET ${set} WHERE id = @_id${where}`, { ...fields, _id: id, _now: nowIso, ...(expected === null ? {} : { _expected: expected }) })
    if (expected !== null && r.changes === 0) throw new AppError(409, 'version_conflict', 'Version conflict', 'The record was changed by another write; reload and retry.')
  }

  async projectLinks(projectId: string): Promise<LinkRow[]> {
    return await this.db.all('SELECT * FROM project_link WHERE project_id = ? ORDER BY id', [projectId]) as LinkRow[]
  }

  async insertLink(l: LinkRow): Promise<void> {
    await this.db.run('INSERT INTO project_link (id, project_id, label, url) VALUES (@id, @project_id, @label, @url)', { ...l })
  }

  async deleteLink(projectId: string, linkId: string): Promise<number> {
    return (await this.db.run('DELETE FROM project_link WHERE project_id = ? AND id = ?', [projectId, linkId])).changes
  }

  async deleteAllLinks(projectId: string): Promise<void> {
    await this.db.run('DELETE FROM project_link WHERE project_id = ?', [projectId])
  }

  /* ===================== faz, durum, etiket ===================== */

  async insertPhase(p: Omit<PhaseRow, 'version'> & { created_by: string }): Promise<void> {
    await this.db.run(`INSERT INTO phase (id, key, project_id, title, status, visibility, created_at, updated_at, version, created_by, start, "end", progress, customer_summary)
         VALUES (@id, @key, @project_id, @title, @status, @visibility, @created_at, @updated_at, 1, @created_by, @start, @end, @progress, @customer_summary)`, p)
  }

  async setActivePhase(projectId: string, phaseId: string): Promise<void> {
    await this.db.run('UPDATE project SET active_phase_id = ? WHERE id = ?', [phaseId, projectId])
  }

  async listPhases(scope: Scope, projectId: string): Promise<PhaseRow[]> {
    const w = scope.where({ project: 'f.project_id', visibility: 'f.visibility' })
    return await this.db.all(`SELECT f.* FROM phase f WHERE f.project_id = ? AND ${w.sql} ORDER BY f.start, f.id`, [projectId, ...w.params]) as PhaseRow[]
  }

  async insertState(s: Omit<StateRow, 'wip_limit'>): Promise<void> {
    await this.db.run('INSERT INTO issue_state (id, project_id, slug, name, color, position) VALUES (@id, @project_id, @slug, @name, @color, @position)', s)
  }

  async listStates(scope: Scope, projectId: string): Promise<StateRow[]> {
    const w = scope.where({ project: 's.project_id' })
    return await this.db.all(`SELECT s.* FROM issue_state s WHERE s.project_id = ? AND ${w.sql} ORDER BY s.position`, [projectId, ...w.params]) as StateRow[]
  }

  async setStateWip(id: string, wip: number | null): Promise<void> {
    await this.db.run('UPDATE issue_state SET wip_limit = ? WHERE id = ?', [wip, id])
  }

  async stateBySlug(projectId: string, slug: string): Promise<StateRow | null> {
    return (await this.db.get('SELECT * FROM issue_state WHERE project_id = ? AND slug = ?', [projectId, slug]) as StateRow | undefined) ?? null
  }

  async stateById(projectId: string, id: string): Promise<StateRow | null> {
    return (await this.db.get('SELECT * FROM issue_state WHERE project_id = ? AND id = ?', [projectId, id]) as StateRow | undefined) ?? null
  }

  async insertLabel(l: LabelRow): Promise<void> {
    await this.db.run('INSERT INTO label (id, project_id, name, color) VALUES (@id, @project_id, @name, @color)', { ...l })
  }

  async listLabels(scope: Scope, projectId: string): Promise<LabelRow[]> {
    const w = scope.where({ project: 'l.project_id' })
    return await this.db.all(`SELECT l.* FROM label l WHERE l.project_id = ? AND ${w.sql} ORDER BY l.name`, [projectId, ...w.params]) as LabelRow[]
  }

  async labelNameTaken(projectId: string, name: string): Promise<boolean> {
    return await this.db.get('SELECT 1 FROM label WHERE project_id = ? AND name = ?', [projectId, name]) !== undefined
  }

  async labelsInProject(projectId: string, ids: readonly string[]): Promise<string[]> {
    if (!ids.length) return []
    return (await this.db.all(`SELECT id FROM label WHERE project_id = ? AND id IN (${placeholders(ids.length)})`, [projectId, ...ids]) as Array<{ id: string }>).map((r) => r.id)
  }

  /* ===================== cycle, modül ===================== */

  async insertWindow(table: 'cycle' | 'module', r: WindowRow & { created_by: string }): Promise<void> {
    const lead = table === 'module' ? ', lead' : ''
    const leadV = table === 'module' ? ', @lead' : ''
    await this.db.run(`INSERT INTO ${table} (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, created_by, start, "end", description${lead})
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, 1, @created_by, @start, @end, @description${leadV})`, { ...r, lead: r.lead ?? null })
  }

  async windowByRef(table: 'cycle' | 'module', scope: Scope, ref: string): Promise<WindowRow | null> {
    const w = scope.where({ project: 'c.project_id', visibility: 'c.visibility' })
    const col = isUlid(ref) ? 'c.id' : 'c.key'
    return (await this.db.get(`SELECT c.* FROM ${table} c WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as WindowRow | undefined) ?? null
  }

  async listWindows(table: 'cycle' | 'module', scope: Scope, projectId: string): Promise<WindowRow[]> {
    const w = scope.where({ project: 'c.project_id', visibility: 'c.visibility' })
    return await this.db.all(`SELECT c.* FROM ${table} c WHERE c.project_id = ? AND c.archived_at IS NULL AND ${w.sql} ORDER BY c.start, c.id`, [projectId, ...w.params]) as WindowRow[]
  }

  async deleteWindow(table: 'cycle' | 'module', id: string): Promise<void> {
    if (table === 'module') await this.db.run('DELETE FROM issue_module WHERE module_id = ?', [id])
    await this.db.run(`DELETE FROM ${table} WHERE id = ?`, [id])
  }

  /** `cycle` silinince `issue.cycle_id` FK ile boşa düşer; kaç iş etkilendi (denetim ayrıntısı). */
  async issuesInCycle(cycleId: string): Promise<number> {
    return (await this.db.get('SELECT COUNT(*) AS c FROM issue WHERE cycle_id = ?', [cycleId]) as { c: number }).c
  }

  async windowIdsInProject(table: 'cycle' | 'module', projectId: string, ids: readonly string[]): Promise<string[]> {
    if (!ids.length) return []
    return (await this.db.all(`SELECT id FROM ${table} WHERE project_id = ? AND id IN (${placeholders(ids.length)})`, [projectId, ...ids]) as Array<{ id: string }>).map((r) => r.id)
  }

  /* ===================== iş ===================== */

  async issueByRef(scope: Scope, ref: string): Promise<IssueRow | null> {
    const w = scope.where(issueCols)
    const col = isUlid(ref) ? 'i.id' : 'i.key'
    return (await this.db.get(`SELECT i.* FROM issue i WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as IssueRow | undefined) ?? null
  }

  /** Kaydın kimliğiyle ham okuma (yetki + kapsam kontrolü yapılmış kayıtlar için; örn. üst zincir). */
  async rawIssue(id: string): Promise<IssueRow | null> {
    return (await this.db.get('SELECT * FROM issue WHERE id = ?', [id]) as IssueRow | undefined) ?? null
  }

  async listIssues(scope: Scope, f: IssueFilter): Promise<Page<IssueRow>> {
    const w = scope.where(issueCols)
    const sql: string[] = [w.sql]
    const params: unknown[] = [...w.params]
    if (f.projects) {
      if (!f.projects.length) sql.push('0 = 1')
      else {
        sql.push(`i.project_id IN (${placeholders(f.projects.length)})`)
        params.push(...f.projects)
      }
    }
    sql.push(f.archived === true ? 'i.archived_at IS NOT NULL' : 'i.archived_at IS NULL')
    if (f.status?.length) {
      sql.push(`i.status IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    if (f.assignee?.length) {
      const named = f.assignee.filter((x) => x !== 'none')
      const parts: string[] = []
      if (named.length) {
        parts.push(`i.assignee IN (${placeholders(named.length)})`)
        params.push(...named)
      }
      if (f.assignee.includes('none')) parts.push('i.assignee IS NULL')
      sql.push(`(${parts.join(' OR ')})`)
    }
    if (f.label?.length) {
      const named = f.label.filter((x) => x !== 'none')
      const parts: string[] = []
      if (named.length) {
        parts.push(`EXISTS (SELECT 1 FROM issue_label il JOIN label l ON l.id = il.label_id WHERE il.issue_id = i.id AND (l.id IN (${placeholders(named.length)}) OR l.name IN (${placeholders(named.length)})))`)
        params.push(...named, ...named)
      }
      if (f.label.includes('none')) parts.push('NOT EXISTS (SELECT 1 FROM issue_label il WHERE il.issue_id = i.id)')
      sql.push(`(${parts.join(' OR ')})`)
    }
    if (f.cycle?.length) {
      const named = f.cycle.filter((x) => x !== 'none')
      const parts: string[] = []
      if (named.length) {
        parts.push(`i.cycle_id IN (${placeholders(named.length)})`)
        params.push(...named)
      }
      if (f.cycle.includes('none')) parts.push('i.cycle_id IS NULL')
      sql.push(`(${parts.join(' OR ')})`)
    }
    if (f.module?.length) {
      const named = f.module.filter((x) => x !== 'none')
      const parts: string[] = []
      if (named.length) {
        parts.push(`EXISTS (SELECT 1 FROM issue_module im WHERE im.issue_id = i.id AND im.module_id IN (${placeholders(named.length)}))`)
        params.push(...named)
      }
      if (f.module.includes('none')) parts.push('NOT EXISTS (SELECT 1 FROM issue_module im WHERE im.issue_id = i.id)')
      sql.push(`(${parts.join(' OR ')})`)
    }
    if (f.priority?.length) {
      sql.push(`i.priority IN (${placeholders(f.priority.length)})`)
      params.push(...f.priority)
    }
    if (f.root) sql.push('i.parent_id IS NULL')
    if (f.parent) {
      sql.push('i.parent_id = ?')
      params.push(f.parent)
    }
    if (f.overdue) {
      sql.push("i.due IS NOT NULL AND i.due < ? AND i.status NOT IN ('done','canceled')")
      params.push(f.today ?? new Date().toISOString().slice(0, 10))
    }
    if (f.locked && !scope.customer) sql.push(`i.archived_at IS NULL AND i.status NOT IN ('done','canceled') AND ${openDependencySql('i')}`)
    for (const c of f.cond ?? []) {
      const col = c.f === 'title' ? 'i.title' : 'i.key'
      if (c.o === 'equals') sql.push(`lower(${col}) = lower(?)`)
      else if (c.o === 'notEquals') sql.push(`lower(${col}) <> lower(?)`)
      else sql.push(`${c.o === 'notContains' ? 'NOT ' : ''}lower(${col}) LIKE lower(?) ESCAPE '\\'`)
      params.push(c.o === 'equals' || c.o === 'notEquals' ? c.v : `%${likeEsc(c.v)}%`)
    }
    if (f.q) {
      const like = `%${likeEsc(f.q)}%`
      sql.push("(lower(i.title) LIKE lower(?) ESCAPE '\\' OR lower(i.body) LIKE lower(?) ESCAPE '\\' OR lower(i.key) LIKE lower(?) ESCAPE '\\')")
      params.push(like, like, like)
    }
    addExtras(sql, params, { from: f.from, to: f.to }, { search: [], date: 'i.updated_at' })
    return await runPageAsync<IssueRow>({
      db: this.db,
      select: 'SELECT i.* FROM issue i',
      idExpr: 'i.id',
      where: { sql: sql.join(' AND '), params: params as string[] },
      keys: issueOrderKeys(f.sort),
      cursor: f.cursor,
      limit: f.limit,
      map: (rows) => rows as unknown as IssueRow[],
    })
  }

  /** Bir durum sütunundaki en büyük sıra anahtarı (yeni iş sona eklenir). */
  async maxSortKey(projectId: string, stateId: string): Promise<string> {
    const r = await this.db.get('SELECT MAX(sort_key) AS k FROM issue WHERE project_id = ? AND state_id = ? AND archived_at IS NULL', [projectId, stateId]) as { k: string | null }
    return r.k ?? ''
  }

  async insertIssue(r: IssueRow): Promise<void> {
    await this.db.run(`INSERT INTO issue (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, sequence, body, state_id, priority, assignee, cycle_id, parent_id, spec_ref, start_date, due, estimate, paused, blocked_by_spec_id, blocked_prev_status, sort_key, task_json)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @sequence, @body, @state_id, @priority, @assignee, @cycle_id, @parent_id, @spec_ref, @start_date, @due, @estimate, @paused, @blocked_by_spec_id, @blocked_prev_status, @sort_key, @task_json)`, { ...r })
  }

  /** İş başına etiket kimlikleri (sıralı). */
  async labelIdsOf(issueIds: readonly string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>()
    if (!issueIds.length) return out
    for (const r of await this.db.all(`SELECT issue_id, label_id FROM issue_label WHERE issue_id IN (${placeholders(issueIds.length)}) ORDER BY label_id`, issueIds) as Array<{ issue_id: string; label_id: string }>) {
      const a = out.get(r.issue_id) ?? []
      a.push(r.label_id)
      out.set(r.issue_id, a)
    }
    return out
  }

  async moduleIdsOf(issueIds: readonly string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>()
    if (!issueIds.length) return out
    for (const r of await this.db.all(`SELECT issue_id, module_id FROM issue_module WHERE issue_id IN (${placeholders(issueIds.length)}) ORDER BY ${insertOrder('issue_module')}`, issueIds) as Array<{ issue_id: string; module_id: string }>) {
      const a = out.get(r.issue_id) ?? []
      a.push(r.module_id)
      out.set(r.issue_id, a)
    }
    return out
  }

  async setIssueLabels(issueId: string, ids: readonly string[]): Promise<void> {
    await this.db.run('DELETE FROM issue_label WHERE issue_id = ?', [issueId])
    for (const id of ids) await this.db.run('INSERT INTO issue_label (issue_id, label_id) VALUES (?, ?)', [issueId, id])
  }

  async setIssueModules(issueId: string, ids: readonly string[]): Promise<void> {
    await this.db.run('DELETE FROM issue_module WHERE issue_id = ?', [issueId])
    for (const id of ids) await this.db.run('INSERT INTO issue_module (issue_id, module_id) VALUES (?, ?)', [issueId, id])
  }

  /** Görünür iş kimlikleri (müşteri görünümünde referans süzmesi, §20.7). */
  async visibleIssueIds(scope: Scope, ids: readonly string[]): Promise<Set<string>> {
    if (!ids.length) return new Set()
    const w = scope.where(issueCols)
    return new Set((await this.db.all(`SELECT i.id FROM issue i WHERE i.id IN (${placeholders(ids.length)}) AND ${w.sql}`, [...ids, ...w.params]) as Array<{ id: string }>).map((r) => r.id))
  }

  /* ---------- ilişki, etkinlik, yorum ---------- */

  async relationsOf(scope: Scope, issueId: string): Promise<Array<{ type: string; issueId: string }>> {
    const w = scope.where({ project: 't.project_id', visibility: 't.visibility' })
    return (await this.db.all(`SELECT r.type AS type, r.to_id AS "issueId" FROM issue_relation r JOIN issue t ON t.id = r.to_id WHERE r.from_id = ? AND ${w.sql} ORDER BY r.id`, [issueId, ...w.params]) as Array<{ type: string; issueId: string }>)
  }

  /** Ham ilişki (yetki kontrolü yapılmış kayıt için; kural girdisi). */
  async rawRelationsOf(issueId: string): Promise<Array<{ type: string; issueId: string }>> {
    return await this.db.all('SELECT type, to_id AS "issueId" FROM issue_relation WHERE from_id = ?', [issueId]) as Array<{ type: string; issueId: string }>
  }

  async insertRelation(id: string, fromId: string, toId: string, type: string): Promise<void> {
    await this.db.run('INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, ?)', [id, fromId, toId, type])
  }

  async deleteRelationPair(a: string, b: string): Promise<number> {
    return (await this.db.run('DELETE FROM issue_relation WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', [a, b, b, a])).changes
  }

  /** İş başına açık bağımlılıklar: hepsi sayılır, anahtarı yalnız kapsamda görünenler verir. Açığı olmayan iş haritada yoktur. */
  async openDependencies(scope: Scope, issueIds: readonly string[]): Promise<Map<string, OpenDependencies>> {
    const out = new Map<string, OpenDependencies>()
    if (!issueIds.length) return out
    const w = scope.withArchived().where({ project: 'd.project_id', visibility: 'd.visibility' })
    const rows = await this.db.all(`SELECT r.from_id AS "issueId", d.key AS key, CASE WHEN ${w.sql} THEN 1 ELSE 0 END AS seen FROM issue_relation r JOIN issue d ON d.id = r.to_id WHERE r.from_id IN (${placeholders(issueIds.length)}) AND r.type = 'blocked_by' AND d.status <> 'done' ORDER BY r.id`, [...w.params, ...issueIds]) as Array<{ issueId: string; key: string; seen: number }>
    for (const r of rows) {
      const o = out.get(r.issueId) ?? { keys: [], hidden: 0 }
      if (r.seen) o.keys.push(r.key)
      else o.hidden++
      out.set(r.issueId, o)
    }
    return out
  }

  async openDependenciesOf(scope: Scope, issueId: string): Promise<OpenDependencies> {
    return (await this.openDependencies(scope, [issueId])).get(issueId) ?? { keys: [], hidden: 0 }
  }

  /** `issueId`, `onId`'ye doğrudan ya da zincirle bağımlı mı. `UNION` ziyaret edileni tekrar etmez: döngülü veride de biter. */
  async dependsOn(issueId: string, onId: string): Promise<boolean> {
    return await this.db.get(`WITH RECURSIVE dep(id) AS (SELECT CAST(? AS TEXT) UNION SELECT r.to_id FROM issue_relation r JOIN dep ON r.from_id = dep.id WHERE r.type = 'blocked_by') SELECT 1 AS hit FROM dep WHERE id = ?`, [issueId, onId]) !== undefined
  }

  async insertActivity(a: ActivityRow): Promise<void> {
    await this.db.run('INSERT INTO issue_activity (id, issue_id, at, actor, kind, field, "from", "to", text, visibility) VALUES (@id, @issue_id, @at, @actor, @kind, @field, @from, @to, @text, @visibility)', { ...a })
  }

  async activityOf(scope: Scope, issueId: string): Promise<ActivityRow[]> {
    // İlişki ve görev satırları iç bilgidir; okurken süzülür (eski satırlar dahil).
    const cust = scope.customer ? " AND visibility = 'customer' AND kind <> 'relation' AND COALESCE(field, '') <> 'task'" : ''
    return await this.db.all(`SELECT * FROM issue_activity WHERE issue_id = ?${cust} ORDER BY at, id`, [issueId]) as ActivityRow[]
  }

  /** Yorum sayıları (tek SQL, N+1 yok): kapsamda görünen yorumlar. */
  async commentCounts(scope: Scope, issueIds: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    if (!issueIds.length) return out
    const cust = scope.customer ? " AND visibility = 'customer'" : ''
    for (const r of await this.db.all(`SELECT record_id, COUNT(*) AS c FROM comment WHERE record_type = 'issue' AND record_id IN (${placeholders(issueIds.length)})${cust} GROUP BY record_id`, issueIds) as Array<{ record_id: string; c: number }>) out.set(r.record_id, r.c)
    return out
  }

  /** Birleşik akış kaynağı: bir işe ait başarılı denetim satırları (yazma eylemleri; okuma satırı yok). */
  async auditOfIssue(issueId: string): Promise<AuditFeedRow[]> {
    return await this.db.all(`SELECT a.id, a.at, a.actor_kind, a.actor_id, a.via, a.action, a.before, a.after, a.summary, g.display_name AS actor_name
         FROM audit_event a LEFT JOIN agent g ON a.actor_kind = 'agent' AND g.id = a.actor_id
         WHERE a.record_type = 'issue' AND a.record_id = ? AND a.result = 'ok' ORDER BY a.seq DESC`, [issueId]) as AuditFeedRow[]
  }

  async agentNames(): Promise<Map<string, string>> {
    return new Map((await this.db.all('SELECT id, display_name FROM agent') as Array<{ id: string; display_name: string }>).map((r) => [r.id, r.display_name]))
  }

  async insertComment(c: CommentRow): Promise<void> {
    await this.db.run('INSERT INTO comment (id, record_type, record_id, author, text, at, visibility) VALUES (@id, @record_type, @record_id, @author, @text, @at, @visibility)', { ...c })
  }

  async commentsOf(scope: Scope, type: string, recordId: string): Promise<CommentRow[]> {
    const cust = scope.customer ? " AND visibility = 'customer'" : ''
    return await this.db.all(`SELECT * FROM comment WHERE record_type = ? AND record_id = ?${cust} ORDER BY at, id`, [type, recordId]) as CommentRow[]
  }

  /* ---------- spec bağları (K-2 dünyası, §20.2) ---------- */

  async specByRef(scope: Scope, ref: string): Promise<SpecInfo | null> {
    const w = scope.where({ project: 's.project_id', visibility: 's.visibility' })
    const col = isUlid(ref) ? 's.id' : 's.key'
    const r = await this.db.get(`${SPEC_SELECT} WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as (Omit<SpecInfo, 'signed'> & { signed: number }) | undefined
    return r ? { ...r, signed: r.signed === 1 } : null
  }

  /** Kapsamsız (kural girdisi): verilen spec'lerin imza durumu. */
  async rawSpecs(ids: readonly string[]): Promise<SpecInfo[]> {
    if (!ids.length) return []
    return (await this.db.all(`${SPEC_SELECT} WHERE s.id IN (${placeholders(ids.length)})`, ids) as Array<Omit<SpecInfo, 'signed'> & { signed: number }>).map((r) => ({ ...r, signed: r.signed === 1 }))
  }

  /** Müşteri görünümü için: spec'in görünürlüğü (kapsamlı). */
  async visibleSpecIds(scope: Scope, ids: readonly string[]): Promise<Set<string>> {
    if (!ids.length) return new Set()
    const w = scope.where({ project: 's.project_id', visibility: 's.visibility' })
    return new Set((await this.db.all(`SELECT s.id FROM spec s WHERE s.id IN (${placeholders(ids.length)}) AND ${w.sql}`, [...ids, ...w.params]) as Array<{ id: string }>).map((r) => r.id))
  }

  /** `implements` bağıyla işe bağlı spec kimlikleri (iş başına). */
  async implementedBy(issueIds: readonly string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>()
    if (!issueIds.length) return out
    for (const r of await this.db.all(`SELECT to_id, from_id FROM record_link WHERE kind = 'implements' AND to_type = 'issue' AND from_type = 'spec' AND to_id IN (${placeholders(issueIds.length)}) ORDER BY from_id`, issueIds) as Array<{ to_id: string; from_id: string }>) {
      const a = out.get(r.to_id) ?? []
      a.push(r.from_id)
      out.set(r.to_id, a)
    }
    return out
  }

  async insertLink2(id: string, fromType: string, fromId: string, toType: string, toId: string, kind: string, by: string, at: string): Promise<void> {
    await this.db.run('INSERT INTO record_link (id, from_type, from_id, to_type, to_id, kind, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [id, fromType, fromId, toType, toId, kind, by, at])
  }

  async deleteLink2(fromType: string, fromId: string, toType: string, toId: string, kind: string): Promise<void> {
    await this.db.run('DELETE FROM record_link WHERE from_type = ? AND from_id = ? AND to_type = ? AND to_id = ? AND kind = ?', [fromType, fromId, toType, toId, kind])
  }

  /** Ebeveyn zinciri (başlangıç dahil değil; en çok `depth` ata), sıra: yakından uzağa. */
  async ancestorsOf(startParentId: string | null, depth: number): Promise<Array<{ id: string; parent_id: string | null; spec_ref: string | null; project_id: string; key: string }>> {
    return this.db.readTx(async () => {
      const out: Array<{ id: string; parent_id: string | null; spec_ref: string | null; project_id: string; key: string }> = []
      const seen = new Set<string>()
      let cur = startParentId
      while (cur && out.length < depth && !seen.has(cur)) {
        const r = (await this.db.get('SELECT id, parent_id, spec_ref, project_id, key FROM issue WHERE id = ?', [cur])) as (typeof out)[number] | undefined
        if (!r) break
        seen.add(cur)
        out.push(r)
        cur = r.parent_id
      }
      return out
    })
  }

  /** Alt ağaç yüksekliği (alt işi yoksa 0, en çok `depth`); süzgeçsiz: kapsam, arşiv ve durum alt işi dışarıda bırakmaz. */
  async subtreeHeight(issueId: string, depth: number): Promise<number> {
    const r = (await this.db.get('WITH RECURSIVE t(id, d) AS (SELECT id, 0 FROM issue WHERE id = ? UNION ALL SELECT i.id, t.d + 1 FROM issue i JOIN t ON i.parent_id = t.id WHERE t.d < ?) SELECT MAX(d) AS h FROM t', [issueId, depth])) as { h: number | null }
    return r.h ?? 0
  }

  /** Alt işler (ebeveyn değişikliğinde döngü ve derinlik için değil, yalnız sayım). */
  async childCount(issueId: string): Promise<number> {
    return (await this.db.get('SELECT COUNT(*) AS c FROM issue WHERE parent_id = ?', [issueId]) as { c: number }).c
  }
}

const SPEC_SELECT = `SELECT s.id, s.key, s.project_id, s.status, s.visibility,
  (SELECT p.spec_signature_source FROM project p WHERE p.id = s.project_id) AS signature_source,
  CASE WHEN s.status <> 'rejected' AND EXISTS (SELECT 1 FROM signature sg JOIN spec_version sv ON sv.spec_id = s.id AND sv.n = s.current_version
          WHERE sg.spec_id = s.id AND sg.version_n = s.current_version AND sg.body_hash = sv.body_hash AND sg.revoked_at IS NULL) THEN 1 ELSE 0 END AS signed
  FROM spec s`
