import { createHash } from 'node:crypto'
import { AUDIT_SEARCH_WINDOW, decodeCursor, encodeCursor, isUlid } from '@tabtab/api-contract'
import { AppError } from '../http/problem.js'
import type { Visibility } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { bumpRow, placeholders } from '../core/rowops.js'
import { addExtras, orderOf, type ListExtras } from '../core/listfilter.js'
import { runPage, type Page } from '../core/paging.js'
import type { Scope } from '../core/scope.js'

// Beklenenler, denetim listesi, bağ zinciri, görünürlük (T-21). Okumalar `Scope` ile (§20.7).

const badCursor = (): AppError => new AppError(400, 'bad_cursor', 'Bad cursor', 'The cursor is malformed.')
const ECOLS = { project: 'e.project_id', visibility: 'e.visibility' }

export interface ExpectationRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: 'open' | 'done'
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  description: string
  how: string | null
  source: string | null
  issue_id: string | null
  note: string | null
  done_at: string | null
}

export interface AuditRow {
  seq: number
  id: string
  at: string
  actor_id: string
  action: string
  record_type: string
  record_id: string
  result: 'ok' | 'denied'
  reason: string | null
  summary: string
}

/** Görünürlük ucunun hedef tabloları (§20.7): URL türü -> tablo ve anahtar sütunu. */
export const VISIBILITY_TABLES = { issues: ['issue', 'key'], questions: ['question', 'key'], decisions: ['decision', 'key'], specs: ['spec', 'key'], expectations: ['expectation', 'key'], phases: ['phase', 'key'], projects: ['project', 'code'], requirements: ['requirement', 'key'], risks: ['risk', 'key'], deliveries: ['delivery', 'key'], reports: ['report', 'key'], goals: ['goal', 'key'], 'work-packages': ['work_package', 'key'] } as const
export type VisibilityType = keyof typeof VISIBILITY_TABLES

/** Bağ zinciri düğüm türleri: tablo ve başlık/durum sütunları. */
const NODE_TABLES = { question: 'question', decision: 'decision', spec: 'spec', issue: 'issue' } as const
export type NodeType = keyof typeof NODE_TABLES

/** WP-15: kayıtlı görünüm satırı (yalnız CEO; `query` liste sayfasının query string'i). */
export interface SavedViewRow {
  id: string
  list: string
  label: string
  query: string
  created_at: string
}
export const ESORT = { updated: 'e.updated_at', created: 'e.created_at', name: 'lower(e.title)', key: 'substr(CAST(1000 + length(e.key) AS TEXT), 2) || e.key' } as const

export class MiscRepo {
  constructor(private readonly db: Db) {}

  /* ---------- beklenen ---------- */

  expectationByRef(scope: Scope, ref: string): ExpectationRow | null {
    const w = scope.where(ECOLS)
    const col = isUlid(ref) ? 'e.id' : 'e.key'
    return (this.db.prepare(`SELECT e.* FROM expectation e WHERE ${col} = ? AND ${w.sql}`).get(ref, ...w.params) as ExpectationRow | undefined) ?? null
  }

  rawExpectation(id: string): ExpectationRow | null {
    return (this.db.prepare('SELECT * FROM expectation WHERE id = ?').get(id) as ExpectationRow | undefined) ?? null
  }

  listExpectations(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Page<ExpectationRow> {
    const w = scope.where(ECOLS)
    const sql = [w.sql]
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `e.project_id IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.status?.length) {
      sql.push(`e.status IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    addExtras(sql, params, f, { search: ['e.title', 'e.description', 'e.key'], date: 'e.created_at' })
    return runPage<ExpectationRow>({ db: this.db, select: 'SELECT e.* FROM expectation e', idExpr: 'e.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys: orderOf(f.sort, ESORT, [{ expr: 'e.updated_at', dir: 'desc' }]), cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as ExpectationRow[] })
  }

  insertExpectation(r: ExpectationRow): void {
    this.db
      .prepare(
        `INSERT INTO expectation (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, description, how, source, issue_id, note, done_at)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @description, @how, @source, @issue_id, @note, @done_at)`,
      )
      .run(r)
  }

  updateExpectation(id: string, fields: Record<string, string | number | null>, nowIso: string, expected: number | null = null): void {
    bumpRow(this.db, 'expectation', id, fields, nowIso, expected)
  }

  openExpectationCount(scope: Scope): number {
    const w = scope.where(ECOLS)
    return (this.db.prepare(`SELECT COUNT(*) AS c FROM expectation e WHERE e.status = 'open' AND e.archived_at IS NULL AND ${w.sql}`).get(...w.params) as { c: number }).c
  }

  /** Beklenen bir işe bağlıysa o iş görünür ve aynı projede mi (kapsamlı). */
  issueInProject(scope: Scope, ref: string, projectId: string): { id: string } | null {
    const w = scope.where({ project: 'i.project_id', visibility: 'i.visibility' })
    const col = isUlid(ref) ? 'i.id' : 'i.key'
    return (this.db.prepare(`SELECT i.id FROM issue i WHERE ${col} = ? AND i.project_id = ? AND ${w.sql}`).get(ref, projectId, ...w.params) as { id: string } | undefined) ?? null
  }

  /* ---------- denetim ---------- */

  private auditMax(): number {
    return (this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
  }

  /** Denetim satırı sayısı (doğrulama koşusu öncesi beklenen alt sınır). */
  auditCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM audit_event').get() as { c: number }).c
  }

  /**
   * `actor`/`action`: tekil ya da virgüllü liste (en çok 20, `IN`). `q`: kaçışlı parametreli LIKE, yalnız `seq > floor`
   * (`floor` = MAX(seq) - pencere; sayfalar arasında imleçle sabitlenir). Sıra: `seq` azalan; `sort=at:asc` ile artan.
   * İmleç süzgeç+sıra parmak izine bağlıdır: değer dizisi `[anahtar, parmakİzi, taban]`.
   */
  listAudit(f: {
    record?: string | undefined
    actor?: string | string[] | undefined
    action?: string | string[] | undefined
    result?: string | undefined
    from?: string | undefined
    to?: string | undefined
    q?: string | undefined
    sort?: 'at:desc' | 'at:asc' | undefined
    window?: number | undefined
    cursor?: string | undefined
    limit?: number | undefined
  }): Page<AuditRow> {
    const sql: string[] = ['1 = 1']
    const params: unknown[] = []
    const list = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : v.split(','))
    if (f.record) {
      const [t, id] = f.record.includes(':') ? (f.record.split(':', 2) as [string, string]) : [null, f.record]
      sql.push(t ? 'a.record_type = ? AND a.record_id = ?' : 'a.record_id = ?')
      params.push(...(t ? [t, id] : [id]))
    }
    const actors = list(f.actor)
    if (actors.length) {
      sql.push(`a.actor_id IN (${actors.map(() => '?').join(', ')})`)
      params.push(...actors)
    }
    const actions = list(f.action)
    if (actions.length) {
      sql.push(`a.action IN (${actions.map(() => '?').join(', ')})`)
      params.push(...actions)
    }
    if (f.result) {
      sql.push('a.result = ?')
      params.push(f.result)
    }
    if (f.from) {
      sql.push('a.at >= ?')
      params.push(f.from)
    }
    if (f.to) {
      sql.push('a.at <= ?')
      params.push(f.to)
    }
    const fp = createHash('sha256').update(JSON.stringify([f.record ?? null, actors, actions, f.result ?? null, f.from ?? null, f.to ?? null, f.q ?? null, f.sort ?? null])).digest('hex').slice(0, 16)
    let cursor = f.cursor
    let floor: number | null = null
    if (cursor !== undefined) {
      const d = decodeCursor(cursor)
      if (!d.ok || d.values.length !== 3 || d.values[1] !== fp || typeof d.values[2] !== 'number') throw badCursor()
      floor = d.values[2]
      cursor = encodeCursor([d.values[0]!], d.id)
    }
    if (f.q !== undefined) {
      // Etkin taban = max(imleçteki taban, MAX(seq) - pencere): imleç istemci denetimindedir, sahte düşük taban taramayı genişletemez.
      // Sayfalarken pencerenin dışına kayan eski satırlar artık dönmez (kayıt eklendikçe taban ilerler); sayfalama yine kararlıdır
      // (taban yalnız yükselir, imleç anahtarı aynı kalır).
      const lowest = Math.max(this.auditMax() - (f.window ?? AUDIT_SEARCH_WINDOW), 0)
      floor = floor === null ? lowest : Math.max(floor, lowest)
      sql.push('a.seq > ?')
      params.push(floor)
      const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      sql.push("(lower(a.summary) LIKE lower(?) ESCAPE '\\' OR lower(a.action) LIKE lower(?) ESCAPE '\\' OR lower(a.record_id) LIKE lower(?) ESCAPE '\\' OR lower(a.actor_id) LIKE lower(?) ESCAPE '\\')")
      params.push(like, like, like, like)
    }
    // Kayıt yalnız eklenir: zaman sırası zincir sırasıdır (`seq`). `at` indeksi yok, `at` ile sıralamak bütün tabloyu sıralardı.
    const keys = [{ expr: 'a.seq', dir: f.sort === 'at:asc' ? ('asc' as const) : ('desc' as const) }]
    const page = runPage<AuditRow>({ db: this.db, select: 'SELECT a.seq, a.id, a.at, a.actor_id, a.action, a.record_type, a.record_id, a.result, a.reason, a.summary FROM audit_event a', idExpr: 'a.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys, cursor, limit: f.limit, map: (r) => r as unknown as AuditRow[] })
    if (page.nextCursor !== null) {
      const d = decodeCursor(page.nextCursor)
      if (d.ok) page.nextCursor = encodeCursor([d.values[0]!, fp, floor ?? 0], d.id)
    }
    return page
  }

  /** Aktörler `(actor_id, at)` indeksinde gevşek tarama ile (O(aktör sayısı)). */
  distinctActors(): string[] {
    return (
      this.db
        .prepare('WITH RECURSIVE a(x) AS (SELECT MIN(actor_id) FROM audit_event UNION ALL SELECT (SELECT MIN(actor_id) FROM audit_event WHERE actor_id > a.x) FROM a WHERE a.x IS NOT NULL) SELECT x FROM a WHERE x IS NOT NULL ORDER BY x')
        .all() as Array<{ x: string }>
    ).map((r) => r.x)
  }

  maxAuditSeq(): number {
    return (this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
  }

  auditIdAt(seq: number): string | null {
    return (this.db.prepare('SELECT id FROM audit_event WHERE seq = ?').get(seq) as { id: string } | undefined)?.id ?? null
  }

  /** `seq > after` aralığındaki `(aktör, eylem)` çiftleri ve son satırın kimliği (artımlı önbellek için). */
  auditPairsAfter(after: number): Array<{ actor_id: string; action: string }> {
    return this.db.prepare('SELECT actor_id, action FROM audit_event WHERE seq > ? GROUP BY actor_id, action').all(after) as Array<{ actor_id: string; action: string }>
  }

  lastAnchor(): { seq: number; at: string } | null {
    return (this.db.prepare('SELECT seq, at FROM audit_anchor ORDER BY seq DESC, at DESC LIMIT 1').get() as { seq: number; at: string } | undefined) ?? null
  }

  /* ---------- bağ zinciri (§8.2 `/records/{type}/{id}/chain`) ---------- */

  /** Düğüm (kapsamlı): görünmeyen/yok → null. */
  node(scope: Scope, type: NodeType, ref: string): { id: string; key: string; type: NodeType; title: string; status: string } | null {
    const t = NODE_TABLES[type]
    const w = scope.where({ project: 'n.project_id', visibility: 'n.visibility' })
    const col = isUlid(ref) ? 'n.id' : 'n.key'
    const r = this.db.prepare(`SELECT n.id, n.key, n.title, n.status FROM ${t} n WHERE ${col} = ? AND ${w.sql}`).get(ref, ...w.params) as { id: string; key: string; title: string; status: string } | undefined
    return r ? { ...r, type } : null
  }

  /** Arşivli projedeki düğümün proje kimliği (canlı projede ya da yoksa null): zincirde aynı arşivli projenin komşularını açmak için. */
  archivedProjectOf(type: NodeType, id: string): string | null {
    const r = this.db.prepare(`SELECT p.id FROM ${NODE_TABLES[type]} n JOIN project p ON p.id = n.project_id WHERE n.id = ? AND p.archived_at IS NOT NULL`).get(id) as { id: string } | undefined
    return r?.id ?? null
  }

  linksOf(type: NodeType, id: string): Array<{ from_type: NodeType; from_id: string; to_type: NodeType; to_id: string; kind: 'answers' | 'derives' | 'implements' | 'supersedes' }> {
    return this.db.prepare('SELECT from_type, from_id, to_type, to_id, kind FROM record_link WHERE (from_type = ? AND from_id = ?) OR (to_type = ? AND to_id = ?)').all(type, id, type, id) as never
  }

  /* ---------- kayıtlı görünümler (WP-15) ---------- */

  savedViews(list?: string): SavedViewRow[] {
    return list
      ? (this.db.prepare('SELECT * FROM saved_view WHERE list = ? ORDER BY created_at, id').all(list) as SavedViewRow[])
      : (this.db.prepare('SELECT * FROM saved_view ORDER BY list, created_at, id').all() as SavedViewRow[])
  }

  savedViewById(id: string): SavedViewRow | null {
    return (this.db.prepare('SELECT * FROM saved_view WHERE id = ?').get(id) as SavedViewRow | undefined) ?? null
  }

  savedViewCount(list: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM saved_view WHERE list = ?').get(list) as { c: number }).c
  }

  savedViewInsert(row: SavedViewRow): void {
    this.db.prepare('INSERT INTO saved_view (id, list, label, query, created_at) VALUES (?, ?, ?, ?, ?)').run(row.id, row.list, row.label, row.query, row.created_at)
  }

  savedViewDelete(id: string): number {
    return this.db.prepare('DELETE FROM saved_view WHERE id = ?').run(id).changes
  }

  /* ---------- arayüz tercihleri ---------- */

  uiPrefs(): Record<string, string> {
    return Object.fromEntries((this.db.prepare('SELECT key, value FROM ui_pref').all() as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]))
  }

  uiPrefSet(key: string, value: string, at: string): void {
    this.db.prepare('INSERT INTO ui_pref (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, value, at)
  }

  /* ---------- görünürlük ---------- */

  visibilityTarget(scope: Scope, type: VisibilityType, ref: string): { id: string; key: string; visibility: Visibility; version: number; projectId: string } | null {
    const [table, keyCol] = VISIBILITY_TABLES[type]
    const w = type === 'projects' ? scope.where({ project: 'n.id', visibility: 'n.visibility', code: 'n.code' }, { isProject: true }) : scope.where({ project: 'n.project_id', visibility: 'n.visibility' })
    const col = isUlid(ref) ? 'n.id' : `n.${keyCol}`
    const proj = type === 'projects' ? 'n.id' : 'n.project_id'
    const r = this.db.prepare(`SELECT n.id, n.${keyCol} AS key, n.visibility, n.version, ${proj} AS "projectId" FROM ${table} n WHERE ${col} = ? AND ${w.sql}`).get(ref, ...w.params) as { id: string; key: string; visibility: Visibility; version: number; projectId: string } | undefined
    return r ?? null
  }

  setVisibility(type: VisibilityType, id: string, visibility: Visibility, nowIso: string, expected: number | null = null): void {
    const [table] = VISIBILITY_TABLES[type]
    bumpRow(this.db, table, id, { visibility }, nowIso, expected)
    if (visibility === 'internal') {
      // Türetilmiş görünürlük ebeveyn değişince güncellenir (§20.7); `customer`'a yükseltmede otomatik yükseltme yok (varsayılan-red).
      const rt = type === 'issues' ? 'issue' : type === 'questions' ? 'question' : type === 'decisions' ? 'decision' : type === 'specs' ? 'spec' : null
      if (rt) this.db.prepare("UPDATE comment SET visibility = 'internal' WHERE record_type = ? AND record_id = ? AND visibility <> 'internal'").run(rt, id)
      // `issue_activity` salt eklemelidir (TR-5); iç kayda düşen işin etkinliği zaten müşteriye ulaşmaz (iş 404).
    }
  }
}
