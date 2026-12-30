import { createHash } from 'node:crypto'
import { AUDIT_SEARCH_WINDOW, decodeCursor, encodeCursor, isUlid } from '@tabtab/api-contract'
import { AppError } from '../http/problem.js'
import type { Visibility } from '@tabtab/domain'
import { type AsyncDb } from '../db/async.js'
import { jsonField } from '../db/dialect.js'
import { bumpRowAsync, placeholders } from '../core/rowops.js'
import { addExtras, orderOf, type ListExtras } from '../core/listfilter.js'
import { runPageAsync, type Page } from '../core/paging.js'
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
  /** spec-0044: yükteki `queuedAtClaimed`; yükün kalanı okunmaz. */
  queued_at: string | null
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
  constructor(private readonly db: AsyncDb) {}

  /* ---------- beklenen ---------- */

  async expectationByRef(scope: Scope, ref: string): Promise<ExpectationRow | null> {
    const w = scope.where(ECOLS)
    const col = isUlid(ref) ? 'e.id' : 'e.key'
    return (await this.db.get(`SELECT e.* FROM expectation e WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as ExpectationRow | undefined) ?? null
  }

  async rawExpectation(id: string): Promise<ExpectationRow | null> {
    return (await this.db.get('SELECT * FROM expectation WHERE id = ?', [id]) as ExpectationRow | undefined) ?? null
  }

  async listExpectations(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<ExpectationRow>> {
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
    return await runPageAsync<ExpectationRow>({ db: this.db, select: 'SELECT e.* FROM expectation e', idExpr: 'e.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys: orderOf(f.sort, ESORT, [{ expr: 'e.updated_at', dir: 'desc' }]), cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as ExpectationRow[] })
  }

  async insertExpectation(r: ExpectationRow): Promise<void> {
    await this.db.run(`INSERT INTO expectation (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, description, how, source, issue_id, note, done_at)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @description, @how, @source, @issue_id, @note, @done_at)`, { ...r })
  }

  async updateExpectation(id: string, fields: Record<string, string | number | null>, nowIso: string, expected: number | null): Promise<void> {
    await bumpRowAsync(this.db, 'expectation', id, fields, nowIso, expected)
  }

  async openExpectationCount(scope: Scope): Promise<number> {
    const w = scope.where(ECOLS)
    return (await this.db.get(`SELECT COUNT(*) AS c FROM expectation e WHERE e.status = 'open' AND e.archived_at IS NULL AND ${w.sql}`, w.params) as { c: number }).c
  }

  /** Beklenen bir işe bağlıysa o iş görünür ve aynı projede mi (kapsamlı). */
  async issueInProject(scope: Scope, ref: string, projectId: string): Promise<{ id: string } | null> {
    const w = scope.where({ project: 'i.project_id', visibility: 'i.visibility' })
    const col = isUlid(ref) ? 'i.id' : 'i.key'
    return (await this.db.get(`SELECT i.id FROM issue i WHERE ${col} = ? AND i.project_id = ? AND ${w.sql}`, [ref, projectId, ...w.params]) as { id: string } | undefined) ?? null
  }

  /* ---------- denetim ---------- */

  private async auditMax(): Promise<number> {
    return (await this.db.get('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event') as { m: number }).m
  }

  /** Denetim satırı sayısı (doğrulama koşusu öncesi beklenen alt sınır). */
  async auditCount(): Promise<number> {
    return (await this.db.get('SELECT COUNT(*) AS c FROM audit_event') as { c: number }).c
  }

  /**
   * `actor`/`action`: tekil ya da virgüllü liste (en çok 20, `IN`). `q`: kaçışlı parametreli LIKE, yalnız `seq > floor`
   * (`floor` = MAX(seq) - pencere; sayfalar arasında imleçle sabitlenir). Sıra: `seq` azalan; `sort=at:asc` ile artan.
   * İmleç süzgeç+sıra parmak izine bağlıdır: değer dizisi `[anahtar, parmakİzi, taban]`.
   */
  async listAudit(f: {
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
  }): Promise<Page<AuditRow>> {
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
      const lowest = Math.max(await this.auditMax() - (f.window ?? AUDIT_SEARCH_WINDOW), 0)
      floor = floor === null ? lowest : Math.max(floor, lowest)
      sql.push('a.seq > ?')
      params.push(floor)
      const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      sql.push("(lower(a.summary) LIKE lower(?) ESCAPE '\\' OR lower(a.action) LIKE lower(?) ESCAPE '\\' OR lower(a.record_id) LIKE lower(?) ESCAPE '\\' OR lower(a.actor_id) LIKE lower(?) ESCAPE '\\')")
      params.push(like, like, like, like)
    }
    // Kayıt yalnız eklenir: zaman sırası zincir sırasıdır (`seq`). `at` indeksi yok, `at` ile sıralamak bütün tabloyu sıralardı.
    const keys = [{ expr: 'a.seq', dir: f.sort === 'at:asc' ? ('asc' as const) : ('desc' as const) }]
    const page = await runPageAsync<AuditRow>({ db: this.db, select: `SELECT a.seq, a.id, a.at, a.actor_id, a.action, a.record_type, a.record_id, a.result, a.reason, a.summary, ${jsonField('a.payload_json', '$.queuedAtClaimed')} AS queued_at FROM audit_event a`, idExpr: 'a.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys, cursor, limit: f.limit, map: (r) => r as unknown as AuditRow[] })
    if (page.nextCursor !== null) {
      const d = decodeCursor(page.nextCursor)
      if (d.ok) page.nextCursor = encodeCursor([d.values[0]!, fp, floor ?? 0], d.id)
    }
    return page
  }

  /** Aktörler `(actor_id, at)` indeksinde gevşek tarama ile (O(aktör sayısı)). */
  async distinctActors(): Promise<string[]> {
    return (
      await this.db.all('WITH RECURSIVE a(x) AS (SELECT MIN(actor_id) FROM audit_event UNION ALL SELECT (SELECT MIN(actor_id) FROM audit_event WHERE actor_id > a.x) FROM a WHERE a.x IS NOT NULL) SELECT x FROM a WHERE x IS NOT NULL ORDER BY x') as Array<{ x: string }>
    ).map((r) => r.x)
  }

  async maxAuditSeq(): Promise<number> {
    return (await this.db.get('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event') as { m: number }).m
  }

  async auditIdAt(seq: number): Promise<string | null> {
    return (await this.db.get('SELECT id FROM audit_event WHERE seq = ?', [seq]) as { id: string } | undefined)?.id ?? null
  }

  /** `seq > after` aralığındaki `(aktör, eylem)` çiftleri ve son satırın kimliği (artımlı önbellek için). */
  async auditPairsAfter(after: number): Promise<Array<{ actor_id: string; action: string }>> {
    return await this.db.all('SELECT actor_id, action FROM audit_event WHERE seq > ? GROUP BY actor_id, action', [after]) as Array<{ actor_id: string; action: string }>
  }

  async lastAnchor(): Promise<{ seq: number; at: string } | null> {
    return (await this.db.get('SELECT seq, at FROM audit_anchor ORDER BY seq DESC, at DESC LIMIT 1') as { seq: number; at: string } | undefined) ?? null
  }

  /* ---------- bağ zinciri (§8.2 `/records/{type}/{id}/chain`) ---------- */

  /** Düğüm (kapsamlı): görünmeyen/yok → null. */
  async node(scope: Scope, type: NodeType, ref: string): Promise<{ id: string; key: string; type: NodeType; title: string; status: string } | null> {
    const t = NODE_TABLES[type]
    const w = scope.where({ project: 'n.project_id', visibility: 'n.visibility' })
    const col = isUlid(ref) ? 'n.id' : 'n.key'
    const r = await this.db.get(`SELECT n.id, n.key, n.title, n.status FROM ${t} n WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as { id: string; key: string; title: string; status: string } | undefined
    return r ? { ...r, type } : null
  }

  /** Arşivli projedeki düğümün proje kimliği (canlı projede ya da yoksa null): zincirde aynı arşivli projenin komşularını açmak için. */
  async archivedProjectOf(type: NodeType, id: string): Promise<string | null> {
    const r = await this.db.get(`SELECT p.id FROM ${NODE_TABLES[type]} n JOIN project p ON p.id = n.project_id WHERE n.id = ? AND p.archived_at IS NOT NULL`, [id]) as { id: string } | undefined
    return r?.id ?? null
  }

  async linksOf(type: NodeType, id: string): Promise<Array<{ from_type: NodeType; from_id: string; to_type: NodeType; to_id: string; kind: 'answers' | 'derives' | 'implements' | 'supersedes' }>> {
    return await this.db.all('SELECT from_type, from_id, to_type, to_id, kind FROM record_link WHERE (from_type = ? AND from_id = ?) OR (to_type = ? AND to_id = ?)', [type, id, type, id]) as never
  }

  /* ---------- kayıtlı görünümler (WP-15) ---------- */

  async savedViews(list?: string): Promise<SavedViewRow[]> {
    return list
      ? (await this.db.all('SELECT * FROM saved_view WHERE list = ? ORDER BY created_at, id', [list]) as SavedViewRow[])
      : (await this.db.all('SELECT * FROM saved_view ORDER BY list, created_at, id') as SavedViewRow[])
  }

  async savedViewById(id: string): Promise<SavedViewRow | null> {
    return (await this.db.get('SELECT * FROM saved_view WHERE id = ?', [id]) as SavedViewRow | undefined) ?? null
  }

  async savedViewCount(list: string): Promise<number> {
    return (await this.db.get('SELECT COUNT(*) AS c FROM saved_view WHERE list = ?', [list]) as { c: number }).c
  }

  async savedViewInsert(row: SavedViewRow): Promise<void> {
    await this.db.run('INSERT INTO saved_view (id, list, label, query, created_at) VALUES (?, ?, ?, ?, ?)', [row.id, row.list, row.label, row.query, row.created_at])
  }

  async savedViewDelete(id: string): Promise<number> {
    return (await this.db.run('DELETE FROM saved_view WHERE id = ?', [id])).changes
  }

  /* ---------- arayüz tercihleri ---------- */

  async uiPrefs(): Promise<Record<string, string>> {
    return Object.fromEntries((await this.db.all('SELECT key, value FROM ui_pref') as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]))
  }

  async uiPrefSet(key: string, value: string, at: string): Promise<void> {
    await this.db.run('INSERT INTO ui_pref (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [key, value, at])
  }

  /* ---------- görünürlük ---------- */

  async visibilityTarget(scope: Scope, type: VisibilityType, ref: string): Promise<{ id: string; key: string; visibility: Visibility; version: number; projectId: string } | null> {
    const [table, keyCol] = VISIBILITY_TABLES[type]
    const w = type === 'projects' ? scope.where({ project: 'n.id', visibility: 'n.visibility', code: 'n.code' }, { isProject: true }) : scope.where({ project: 'n.project_id', visibility: 'n.visibility' })
    const col = isUlid(ref) ? 'n.id' : `n.${keyCol}`
    const proj = type === 'projects' ? 'n.id' : 'n.project_id'
    const r = await this.db.get(`SELECT n.id, n.${keyCol} AS key, n.visibility, n.version, ${proj} AS "projectId" FROM ${table} n WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as { id: string; key: string; visibility: Visibility; version: number; projectId: string } | undefined
    return r ?? null
  }

  async setVisibility(type: VisibilityType, id: string, visibility: Visibility, nowIso: string, expected: number | null): Promise<void> {
    const [table] = VISIBILITY_TABLES[type]
    await bumpRowAsync(this.db, table, id, { visibility }, nowIso, expected)
    if (visibility === 'internal') {
      // Türetilmiş görünürlük ebeveyn değişince güncellenir (§20.7); `customer`'a yükseltmede otomatik yükseltme yok (varsayılan-red).
      const rt = type === 'issues' ? 'issue' : type === 'questions' ? 'question' : type === 'decisions' ? 'decision' : type === 'specs' ? 'spec' : null
      if (rt) await this.db.run("UPDATE comment SET visibility = 'internal' WHERE record_type = ? AND record_id = ? AND visibility <> 'internal'", [rt, id])
      // `issue_activity` salt eklemelidir (TR-5); iç kayda düşen işin etkinliği zaten müşteriye ulaşmaz (iş 404).
    }
  }
}
