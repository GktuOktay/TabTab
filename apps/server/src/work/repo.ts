import { isUlid } from '@tabtab/api-contract'
import type { Db } from '../db/connection.js'
import { addExtras } from '../core/listfilter.js'
import { runPage, type OrderKey, type Page } from '../core/paging.js'
import { nextCounter, raiseCounter } from '../core/rowops.js'
import { AppError } from '../http/problem.js'
import { assertProjectWritable, type Scope } from '../core/scope.js'
import { insertOrder } from '../db/dialect.js'
import type { AuditFeedRow, ActivityRow, CommentRow, IssueRow, LabelRow, LinkRow, PhaseRow, ProjectRow, SpecInfo, StateRow, WindowRow } from './rows.js'

// TEK SQL YERİ (T-15, §20.7): çekirdek kaynakların tüm sorguları burada ve `Scope` parametresiyle yazılır; servisler
// (`src/work/*.ts`, `repo.ts` hariç) `db.prepare` çağıramaz (eslint). Okumalar kapsamlıdır (`scope.where`); `raw*` ve
// yazma yöntemleri yalnız servis tarafından yetki + kapsam kontrolünden SONRA, bulunan kaydın kimliğiyle çağrılır.

type Val = string | number | null

const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(',')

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
  constructor(private readonly db: Db) {}

  /* ===================== sayaç, anahtar ===================== */

  /** Sayaçtan sıradaki numara (aynı işlemde; satır yoksa 1'den başlar). */
  nextCounter(projectId: string, kind: string): number {
    if (kind !== 'answer') return nextCounter(this.db, projectId, kind)
    // Yanıt ve netleştirme tek sırayı paylaşır; sayaç geride kalmışsa (eski aktarım) kullanılmış en büyük numaranın üstüne çekilir.
    const used = this.db.prepare('SELECT COALESCE((SELECT MAX(seq) FROM question_answer), 0) AS a, COALESCE((SELECT MAX(seq) FROM question_clarification), 0) AS c').get() as { a: number; c: number }
    return nextCounter(this.db, projectId, kind, Math.max(used.a, used.c) + 1)
  }

  initCounters(projectId: string, kinds: readonly string[]): void {
    for (const k of kinds) raiseCounter(this.db, projectId, k)
  }

  agentExists(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM agent WHERE id = ?').get(id) !== undefined
  }

  /* ===================== proje ===================== */

  /** Kod ya da id (`ULID`) ya da eski kod (alias); kapsam dışı ya da yok → null. */
  projectByRef(scope: Scope, ref: string): ProjectRow | null {
    const w = scope.where(PROJECT_COLS, { isProject: true })
    let row: ProjectRow | undefined
    if (isUlid(ref)) row = this.db.prepare(`SELECT p.* FROM project p WHERE p.id = ? AND ${w.sql}`).get(ref, ...w.params) as ProjectRow | undefined
    else {
      row = this.db.prepare(`SELECT p.* FROM project p WHERE p.code = ? AND ${w.sql}`).get(ref, ...w.params) as ProjectRow | undefined
      row ??= this.db.prepare(`SELECT p.* FROM project p WHERE p.id = (SELECT project_id FROM project_key_alias WHERE old_code = ?) AND ${w.sql}`).get(ref, ...w.params) as ProjectRow | undefined
    }
    return row ?? null
  }

  /** Alias dahil tüm kodlar (K-27 benzersizlik); yalnız oluşturma doğrulaması için. */
  takenProjectCodes(): string[] {
    return [...(this.db.prepare('SELECT code FROM project').all() as Array<{ code: string }>).map((r) => r.code), ...(this.db.prepare('SELECT old_code AS code FROM project_key_alias').all() as Array<{ code: string }>).map((r) => r.code)]
  }

  /**
   * Proje kodları/id'leri → kapsam içindeki proje id'leri (liste süzgeci; TÜM listelerin ortak çözüm noktası). Salt okunur: `scope`
   * değişmez. Adlandırılmış arşivli projeyi açmak isteyen liste `namedScope` (`work/named-scope.ts`) kullanır.
   */
  projectIdsByRefs(scope: Scope, refs: readonly string[]): string[] {
    if (!refs.length) return []
    const w = scope.where(PROJECT_COLS, { isProject: true })
    return (this.db.prepare(`SELECT p.id FROM project p WHERE (p.id IN (${placeholders(refs.length)}) OR p.code IN (${placeholders(refs.length)})) AND ${w.sql}`).all(...refs, ...refs, ...w.params) as Array<{ id: string }>).map((r) => r.id)
  }

  listProjects(scope: Scope, q: { cursor?: string | undefined; limit?: number | undefined }): Page<ProjectRow> {
    return runPage<ProjectRow>({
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
  guardProjectWrite(projectId: string | null): void {
    assertProjectWritable(this.db, projectId)
  }

  /**
   * Arşiv önizleme/sonuç sayıları (REQ-9): açık soru, bekleyen onay, imza bekleyen spec (`awaiting_signature`), etkin kira
   * (`released_at IS NULL`). Mevcut pano sayaçlarıyla aynı tanımlar (`dashboard`, `summary`); kayıt arşivli (`archived_at`) olanlar sayılmaz.
   */
  archiveCounts(projectId: string): { openQuestions: number; pendingApprovals: number; pendingSignatures: number; activeClaims: number } {
    const one = (sql: string): number => (this.db.prepare(sql).get(projectId) as { c: number }).c
    return {
      openQuestions: one("SELECT COUNT(*) AS c FROM question WHERE project_id = ? AND status = 'open' AND archived_at IS NULL"),
      pendingApprovals: one("SELECT COUNT(*) AS c FROM approval WHERE project_id = ? AND status = 'pending' AND archived_at IS NULL"),
      pendingSignatures: one("SELECT COUNT(*) AS c FROM spec WHERE project_id = ? AND status = 'awaiting_signature' AND archived_at IS NULL"),
      activeClaims: one('SELECT COUNT(*) AS c FROM issue_claim WHERE released_at IS NULL AND issue_id IN (SELECT id FROM issue WHERE project_id = ?)'),
    }
  }

  /** Projenin etkin kiralarını serbest bırakır (`forced`/`project_archived`); iş satırlarına dokunmaz. Dönüş: bırakılan sayısı. Arşivleme `tx`'inde çağrılır. */
  releaseProjectClaims(projectId: string, nowIso: string): number {
    return this.db
      .prepare("UPDATE issue_claim SET released_at = ?, release_reason = 'forced', release_note = 'project_archived' WHERE released_at IS NULL AND issue_id IN (SELECT id FROM issue WHERE project_id = ?)")
      .run(nowIso, projectId).changes
  }

  insertProject(r: ProjectRow & { created_by: string }): void {
    this.db
      .prepare(
        `INSERT INTO project (id, code, title, description, status, start_date, target_date, active_phase_id, visibility, customer_name, color, repo, tags, created_at, updated_at, version, archived_at, created_by)
         VALUES (@id, @code, @title, @description, @status, @start_date, @target_date, @active_phase_id, @visibility, @customer_name, @color, @repo, @tags, @created_at, @updated_at, @version, @archived_at, @created_by)`,
      )
      .run(r)
  }

  /** Whitelist'li alan güncellemesi; `version` bir artar. `expected` verilmişse satır sürümü de tutmalıdır (spec-0031 Y2). */
  update(table: 'project' | 'issue' | 'cycle' | 'module', id: string, fields: Record<string, Val>, nowIso: string, expected: number | null = null): void {
    const cols = Object.keys(fields)
    if (cols.some((c) => !/^[a-z_]+$/.test(c))) throw new Error('bad column name')
    const set = [...cols.map((c) => `"${c}" = @${c}`), 'version = version + 1', 'updated_at = @_now'].join(', ')
    const where = expected === null ? '' : ' AND version = @_expected'
    const r = this.db.prepare(`UPDATE ${table} SET ${set} WHERE id = @_id${where}`).run({ ...fields, _id: id, _now: nowIso, ...(expected === null ? {} : { _expected: expected }) })
    if (expected !== null && r.changes === 0) throw new AppError(409, 'version_conflict', 'Version conflict', 'The record was changed by another write; reload and retry.')
  }

  projectLinks(projectId: string): LinkRow[] {
    return this.db.prepare('SELECT * FROM project_link WHERE project_id = ? ORDER BY id').all(projectId) as LinkRow[]
  }

  insertLink(l: LinkRow): void {
    this.db.prepare('INSERT INTO project_link (id, project_id, label, url) VALUES (@id, @project_id, @label, @url)').run(l)
  }

  deleteLink(projectId: string, linkId: string): number {
    return this.db.prepare('DELETE FROM project_link WHERE project_id = ? AND id = ?').run(projectId, linkId).changes
  }

  deleteAllLinks(projectId: string): void {
    this.db.prepare('DELETE FROM project_link WHERE project_id = ?').run(projectId)
  }

  /* ===================== faz, durum, etiket ===================== */

  insertPhase(p: Omit<PhaseRow, 'version'> & { created_by: string }): void {
    this.db
      .prepare(
        `INSERT INTO phase (id, key, project_id, title, status, visibility, created_at, updated_at, version, created_by, start, "end", progress, customer_summary)
         VALUES (@id, @key, @project_id, @title, @status, @visibility, @created_at, @updated_at, 1, @created_by, @start, @end, @progress, @customer_summary)`,
      )
      .run(p)
  }

  setActivePhase(projectId: string, phaseId: string): void {
    this.db.prepare('UPDATE project SET active_phase_id = ? WHERE id = ?').run(phaseId, projectId)
  }

  listPhases(scope: Scope, projectId: string): PhaseRow[] {
    const w = scope.where({ project: 'f.project_id', visibility: 'f.visibility' })
    return this.db.prepare(`SELECT f.* FROM phase f WHERE f.project_id = ? AND ${w.sql} ORDER BY f.start, f.id`).all(projectId, ...w.params) as PhaseRow[]
  }

  insertState(s: Omit<StateRow, 'wip_limit'>): void {
    this.db.prepare('INSERT INTO issue_state (id, project_id, slug, name, color, position) VALUES (@id, @project_id, @slug, @name, @color, @position)').run(s)
  }

  listStates(scope: Scope, projectId: string): StateRow[] {
    const w = scope.where({ project: 's.project_id' })
    return this.db.prepare(`SELECT s.* FROM issue_state s WHERE s.project_id = ? AND ${w.sql} ORDER BY s.position`).all(projectId, ...w.params) as StateRow[]
  }

  setStateWip(id: string, wip: number | null): void {
    this.db.prepare('UPDATE issue_state SET wip_limit = ? WHERE id = ?').run(wip, id)
  }

  stateBySlug(projectId: string, slug: string): StateRow | null {
    return (this.db.prepare('SELECT * FROM issue_state WHERE project_id = ? AND slug = ?').get(projectId, slug) as StateRow | undefined) ?? null
  }

  stateById(projectId: string, id: string): StateRow | null {
    return (this.db.prepare('SELECT * FROM issue_state WHERE project_id = ? AND id = ?').get(projectId, id) as StateRow | undefined) ?? null
  }

  insertLabel(l: LabelRow): void {
    this.db.prepare('INSERT INTO label (id, project_id, name, color) VALUES (@id, @project_id, @name, @color)').run(l)
  }

  listLabels(scope: Scope, projectId: string): LabelRow[] {
    const w = scope.where({ project: 'l.project_id' })
    return this.db.prepare(`SELECT l.* FROM label l WHERE l.project_id = ? AND ${w.sql} ORDER BY l.name`).all(projectId, ...w.params) as LabelRow[]
  }

  labelNameTaken(projectId: string, name: string): boolean {
    return this.db.prepare('SELECT 1 FROM label WHERE project_id = ? AND name = ?').get(projectId, name) !== undefined
  }

  labelsInProject(projectId: string, ids: readonly string[]): string[] {
    if (!ids.length) return []
    return (this.db.prepare(`SELECT id FROM label WHERE project_id = ? AND id IN (${placeholders(ids.length)})`).all(projectId, ...ids) as Array<{ id: string }>).map((r) => r.id)
  }

  /* ===================== cycle, modül ===================== */

  insertWindow(table: 'cycle' | 'module', r: WindowRow & { created_by: string }): void {
    const lead = table === 'module' ? ', lead' : ''
    const leadV = table === 'module' ? ', @lead' : ''
    this.db
      .prepare(
        `INSERT INTO ${table} (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, created_by, start, "end", description${lead})
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, 1, @created_by, @start, @end, @description${leadV})`,
      )
      .run({ ...r, lead: r.lead ?? null })
  }

  windowByRef(table: 'cycle' | 'module', scope: Scope, ref: string): WindowRow | null {
    const w = scope.where({ project: 'c.project_id', visibility: 'c.visibility' })
    const col = isUlid(ref) ? 'c.id' : 'c.key'
    return (this.db.prepare(`SELECT c.* FROM ${table} c WHERE ${col} = ? AND ${w.sql}`).get(ref, ...w.params) as WindowRow | undefined) ?? null
  }

  listWindows(table: 'cycle' | 'module', scope: Scope, projectId: string): WindowRow[] {
    const w = scope.where({ project: 'c.project_id', visibility: 'c.visibility' })
    return this.db.prepare(`SELECT c.* FROM ${table} c WHERE c.project_id = ? AND c.archived_at IS NULL AND ${w.sql} ORDER BY c.start, c.id`).all(projectId, ...w.params) as WindowRow[]
  }

  deleteWindow(table: 'cycle' | 'module', id: string): void {
    if (table === 'module') this.db.prepare('DELETE FROM issue_module WHERE module_id = ?').run(id)
    this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id)
  }

  /** `cycle` silinince `issue.cycle_id` FK ile boşa düşer; kaç iş etkilendi (denetim ayrıntısı). */
  issuesInCycle(cycleId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM issue WHERE cycle_id = ?').get(cycleId) as { c: number }).c
  }

  windowIdsInProject(table: 'cycle' | 'module', projectId: string, ids: readonly string[]): string[] {
    if (!ids.length) return []
    return (this.db.prepare(`SELECT id FROM ${table} WHERE project_id = ? AND id IN (${placeholders(ids.length)})`).all(projectId, ...ids) as Array<{ id: string }>).map((r) => r.id)
  }

  /* ===================== iş ===================== */

  issueByRef(scope: Scope, ref: string): IssueRow | null {
    const w = scope.where(issueCols)
    const col = isUlid(ref) ? 'i.id' : 'i.key'
    return (this.db.prepare(`SELECT i.* FROM issue i WHERE ${col} = ? AND ${w.sql}`).get(ref, ...w.params) as IssueRow | undefined) ?? null
  }

  /** Kaydın kimliğiyle ham okuma (yetki + kapsam kontrolü yapılmış kayıtlar için; örn. üst zincir). */
  rawIssue(id: string): IssueRow | null {
    return (this.db.prepare('SELECT * FROM issue WHERE id = ?').get(id) as IssueRow | undefined) ?? null
  }

  listIssues(scope: Scope, f: IssueFilter): Page<IssueRow> {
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
    return runPage<IssueRow>({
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
  maxSortKey(projectId: string, stateId: string): string {
    const r = this.db.prepare('SELECT MAX(sort_key) AS k FROM issue WHERE project_id = ? AND state_id = ? AND archived_at IS NULL').get(projectId, stateId) as { k: string | null }
    return r.k ?? ''
  }

  insertIssue(r: IssueRow): void {
    this.db
      .prepare(
        `INSERT INTO issue (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, sequence, body, state_id, priority, assignee, cycle_id, parent_id, spec_ref, start_date, due, estimate, paused, blocked_by_spec_id, blocked_prev_status, sort_key)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @sequence, @body, @state_id, @priority, @assignee, @cycle_id, @parent_id, @spec_ref, @start_date, @due, @estimate, @paused, @blocked_by_spec_id, @blocked_prev_status, @sort_key)`,
      )
      .run(r)
  }

  /** İş başına etiket kimlikleri (sıralı). */
  labelIdsOf(issueIds: readonly string[]): Map<string, string[]> {
    const out = new Map<string, string[]>()
    if (!issueIds.length) return out
    for (const r of this.db.prepare(`SELECT issue_id, label_id FROM issue_label WHERE issue_id IN (${placeholders(issueIds.length)}) ORDER BY label_id`).all(...issueIds) as Array<{ issue_id: string; label_id: string }>) {
      const a = out.get(r.issue_id) ?? []
      a.push(r.label_id)
      out.set(r.issue_id, a)
    }
    return out
  }

  moduleIdsOf(issueIds: readonly string[]): Map<string, string[]> {
    const out = new Map<string, string[]>()
    if (!issueIds.length) return out
    for (const r of this.db.prepare(`SELECT issue_id, module_id FROM issue_module WHERE issue_id IN (${placeholders(issueIds.length)}) ORDER BY ${insertOrder('issue_module')}`).all(...issueIds) as Array<{ issue_id: string; module_id: string }>) {
      const a = out.get(r.issue_id) ?? []
      a.push(r.module_id)
      out.set(r.issue_id, a)
    }
    return out
  }

  setIssueLabels(issueId: string, ids: readonly string[]): void {
    this.db.prepare('DELETE FROM issue_label WHERE issue_id = ?').run(issueId)
    const st = this.db.prepare('INSERT INTO issue_label (issue_id, label_id) VALUES (?, ?)')
    for (const id of ids) st.run(issueId, id)
  }

  setIssueModules(issueId: string, ids: readonly string[]): void {
    this.db.prepare('DELETE FROM issue_module WHERE issue_id = ?').run(issueId)
    const st = this.db.prepare('INSERT INTO issue_module (issue_id, module_id) VALUES (?, ?)')
    for (const id of ids) st.run(issueId, id)
  }

  /** Görünür iş kimlikleri (müşteri görünümünde referans süzmesi, §20.7). */
  visibleIssueIds(scope: Scope, ids: readonly string[]): Set<string> {
    if (!ids.length) return new Set()
    const w = scope.where(issueCols)
    return new Set((this.db.prepare(`SELECT i.id FROM issue i WHERE i.id IN (${placeholders(ids.length)}) AND ${w.sql}`).all(...ids, ...w.params) as Array<{ id: string }>).map((r) => r.id))
  }

  /* ---------- ilişki, etkinlik, yorum ---------- */

  relationsOf(scope: Scope, issueId: string): Array<{ type: string; issueId: string }> {
    const w = scope.where({ project: 't.project_id', visibility: 't.visibility' })
    return (this.db.prepare(`SELECT r.type AS type, r.to_id AS "issueId" FROM issue_relation r JOIN issue t ON t.id = r.to_id WHERE r.from_id = ? AND ${w.sql} ORDER BY r.id`).all(issueId, ...w.params) as Array<{ type: string; issueId: string }>)
  }

  /** Ham ilişki (yetki kontrolü yapılmış kayıt için; kural girdisi). */
  rawRelationsOf(issueId: string): Array<{ type: string; issueId: string }> {
    return this.db.prepare('SELECT type, to_id AS "issueId" FROM issue_relation WHERE from_id = ?').all(issueId) as Array<{ type: string; issueId: string }>
  }

  insertRelation(id: string, fromId: string, toId: string, type: string): void {
    this.db.prepare('INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, ?)').run(id, fromId, toId, type)
  }

  deleteRelationPair(a: string, b: string): number {
    return this.db.prepare('DELETE FROM issue_relation WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)').run(a, b, b, a).changes
  }

  insertActivity(a: ActivityRow): void {
    this.db.prepare('INSERT INTO issue_activity (id, issue_id, at, actor, kind, field, "from", "to", text, visibility) VALUES (@id, @issue_id, @at, @actor, @kind, @field, @from, @to, @text, @visibility)').run(a)
  }

  activityOf(scope: Scope, issueId: string): ActivityRow[] {
    const cust = scope.customer ? " AND visibility = 'customer'" : ''
    return this.db.prepare(`SELECT * FROM issue_activity WHERE issue_id = ?${cust} ORDER BY at, id`).all(issueId) as ActivityRow[]
  }

  /** Yorum sayıları (tek SQL, N+1 yok): kapsamda görünen yorumlar. */
  commentCounts(scope: Scope, issueIds: readonly string[]): Map<string, number> {
    const out = new Map<string, number>()
    if (!issueIds.length) return out
    const cust = scope.customer ? " AND visibility = 'customer'" : ''
    for (const r of this.db.prepare(`SELECT record_id, COUNT(*) AS c FROM comment WHERE record_type = 'issue' AND record_id IN (${placeholders(issueIds.length)})${cust} GROUP BY record_id`).all(...issueIds) as Array<{ record_id: string; c: number }>) out.set(r.record_id, r.c)
    return out
  }

  /** Birleşik akış kaynağı: bir işe ait başarılı denetim satırları (yazma eylemleri; okuma satırı yok). */
  auditOfIssue(issueId: string): AuditFeedRow[] {
    return this.db
      .prepare(
        `SELECT a.id, a.at, a.actor_kind, a.actor_id, a.via, a.action, a.before, a.after, a.summary, g.display_name AS actor_name
         FROM audit_event a LEFT JOIN agent g ON a.actor_kind = 'agent' AND g.id = a.actor_id
         WHERE a.record_type = 'issue' AND a.record_id = ? AND a.result = 'ok' ORDER BY a.seq DESC`,
      )
      .all(issueId) as AuditFeedRow[]
  }

  agentNames(): Map<string, string> {
    return new Map((this.db.prepare('SELECT id, display_name FROM agent').all() as Array<{ id: string; display_name: string }>).map((r) => [r.id, r.display_name]))
  }

  insertComment(c: CommentRow): void {
    this.db.prepare('INSERT INTO comment (id, record_type, record_id, author, text, at, visibility) VALUES (@id, @record_type, @record_id, @author, @text, @at, @visibility)').run(c)
  }

  commentsOf(scope: Scope, type: string, recordId: string): CommentRow[] {
    const cust = scope.customer ? " AND visibility = 'customer'" : ''
    return this.db.prepare(`SELECT * FROM comment WHERE record_type = ? AND record_id = ?${cust} ORDER BY at, id`).all(type, recordId) as CommentRow[]
  }

  /* ---------- spec bağları (K-2 dünyası, §20.2) ---------- */

  specByRef(scope: Scope, ref: string): SpecInfo | null {
    const w = scope.where({ project: 's.project_id', visibility: 's.visibility' })
    const col = isUlid(ref) ? 's.id' : 's.key'
    const r = this.db.prepare(`${SPEC_SELECT} WHERE ${col} = ? AND ${w.sql}`).get(ref, ...w.params) as (Omit<SpecInfo, 'signed'> & { signed: number }) | undefined
    return r ? { ...r, signed: r.signed === 1 } : null
  }

  /** Kapsamsız (kural girdisi): verilen spec'lerin imza durumu. */
  rawSpecs(ids: readonly string[]): SpecInfo[] {
    if (!ids.length) return []
    return (this.db.prepare(`${SPEC_SELECT} WHERE s.id IN (${placeholders(ids.length)})`).all(...ids) as Array<Omit<SpecInfo, 'signed'> & { signed: number }>).map((r) => ({ ...r, signed: r.signed === 1 }))
  }

  /** Müşteri görünümü için: spec'in görünürlüğü (kapsamlı). */
  visibleSpecIds(scope: Scope, ids: readonly string[]): Set<string> {
    if (!ids.length) return new Set()
    const w = scope.where({ project: 's.project_id', visibility: 's.visibility' })
    return new Set((this.db.prepare(`SELECT s.id FROM spec s WHERE s.id IN (${placeholders(ids.length)}) AND ${w.sql}`).all(...ids, ...w.params) as Array<{ id: string }>).map((r) => r.id))
  }

  /** `implements` bağıyla işe bağlı spec kimlikleri (iş başına). */
  implementedBy(issueIds: readonly string[]): Map<string, string[]> {
    const out = new Map<string, string[]>()
    if (!issueIds.length) return out
    for (const r of this.db.prepare(`SELECT to_id, from_id FROM record_link WHERE kind = 'implements' AND to_type = 'issue' AND from_type = 'spec' AND to_id IN (${placeholders(issueIds.length)}) ORDER BY from_id`).all(...issueIds) as Array<{ to_id: string; from_id: string }>) {
      const a = out.get(r.to_id) ?? []
      a.push(r.from_id)
      out.set(r.to_id, a)
    }
    return out
  }

  insertLink2(id: string, fromType: string, fromId: string, toType: string, toId: string, kind: string, by: string, at: string): void {
    this.db.prepare('INSERT INTO record_link (id, from_type, from_id, to_type, to_id, kind, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').run(id, fromType, fromId, toType, toId, kind, by, at)
  }

  deleteLink2(fromType: string, fromId: string, toType: string, toId: string, kind: string): void {
    this.db.prepare('DELETE FROM record_link WHERE from_type = ? AND from_id = ? AND to_type = ? AND to_id = ? AND kind = ?').run(fromType, fromId, toType, toId, kind)
  }

  /** Ebeveyn zinciri (başlangıç dahil değil; en çok `depth` ata), sıra: yakından uzağa. */
  ancestorsOf(startParentId: string | null, depth: number): Array<{ id: string; parent_id: string | null; spec_ref: string | null; project_id: string; key: string }> {
    const out: Array<{ id: string; parent_id: string | null; spec_ref: string | null; project_id: string; key: string }> = []
    const seen = new Set<string>()
    let cur = startParentId
    const st = this.db.prepare('SELECT id, parent_id, spec_ref, project_id, key FROM issue WHERE id = ?')
    while (cur && out.length < depth && !seen.has(cur)) {
      const r = st.get(cur) as (typeof out)[number] | undefined
      if (!r) break
      seen.add(cur)
      out.push(r)
      cur = r.parent_id
    }
    return out
  }

  /** Alt işler (ebeveyn değişikliğinde döngü ve derinlik için değil, yalnız sayım). */
  childCount(issueId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM issue WHERE parent_id = ?').get(issueId) as { c: number }).c
  }
}

const SPEC_SELECT = `SELECT s.id, s.key, s.project_id, s.status, s.visibility,
  CASE WHEN EXISTS (SELECT 1 FROM signature sg JOIN spec_version sv ON sv.spec_id = s.id AND sv.n = s.current_version
          WHERE sg.spec_id = s.id AND sg.version_n = s.current_version AND sg.body_hash = sv.body_hash AND sg.revoked_at IS NULL) THEN 1 ELSE 0 END AS signed
  FROM spec s`
