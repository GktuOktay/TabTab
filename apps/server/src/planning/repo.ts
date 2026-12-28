import { isUlid } from '@tabtab/api-contract'
import type { Visibility } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { asyncOf, type AsyncDb } from '../db/async.js'
import { runPageAsync, type OrderKey, type Page } from '../core/paging.js'
import { likeEsc } from '../core/listfilter.js'
import { bumpRowAsync, placeholders } from '../core/rowops.js'
import { notArchivedSql, type Scope } from '../core/scope.js'
import type { PhaseRow } from '../work/rows.js'
import { insertOrder } from '../db/dialect.js'

// Planlama kayıtları SQL'i (WP-3): faz, iş paketi, amaç, ister, risk, teslim, rapor. Okumalar `Scope` ile (§20.7);
// tablo adları sabit beyaz liste, sütun adları satır nesnesinin anahtarlarıdır (kullanıcı girdisi değil).


export const KINDS = ['phases', 'work-packages', 'goals', 'requirements', 'risks', 'deliveries', 'reports'] as const
export type Kind = (typeof KINDS)[number]
const TABLE: Record<Kind, string> = { phases: 'phase', 'work-packages': 'work_package', goals: 'goal', requirements: 'requirement', risks: 'risk', deliveries: 'delivery', reports: 'report' }

interface Base {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
}
export interface WorkPackageRow extends Base {
  status: 'planned' | 'active' | 'done'
  description: string
  paused: number
}
export interface GoalRow extends Base {
  status: 'active'
  purpose: string
  objectives: string
  principles: string
  success_criteria: string
}
export interface RequirementRow extends Base {
  status: 'new' | 'planned' | 'in_progress' | 'delivered' | 'rejected'
  goal_id: string | null
  objective_index: number | null
  delivery_id: string | null
  acceptance: string
  requested_by: string
}
export interface RiskRow extends Base {
  status: 'open' | 'mitigating' | 'accepted' | 'closed'
  probability: number
  impact: number
  mitigation: string
  owner_id: string | null
}
export interface DeliveryRow extends Base {
  status: 'planned' | 'in_review' | 'delivered' | 'failed'
  repo: string
  pr: string | null
  ci: 'passed' | 'failed' | 'running' | 'none'
  release_version: string
  release_notes: string
}
export interface ReportRow extends Base {
  status: 'unread' | 'read'
  author_id: string
  body: string
  attachments: string
  read_at: string | null
  /** Haftalık özet alanları (2900); eski satırlarda varsayılan. */
  kind?: 'rapor' | 'haftalik_ozet'
  period_key?: string | null
  data_json?: string | null
}
export interface RowByKind {
  phases: PhaseRow
  'work-packages': WorkPackageRow
  goals: GoalRow
  requirements: RequirementRow
  risks: RiskRow
  deliveries: DeliveryRow
  reports: ReportRow
}

const SORTS: Record<string, string> = {
  updated: 't.updated_at',
  created: 't.created_at',
  title: 'lower(t.title)',
  key: 't.key',
  priority: '(t.probability * t.impact)',
  start: 't.start',
}

export interface ListFilter {
  projects?: string[] | undefined
  status?: string[] | undefined
  from?: string | undefined
  to?: string | undefined
  sort?: Array<{ key: string; dir: 'asc' | 'desc' }> | undefined
  orphan?: boolean | undefined
  ci?: string[] | undefined
  author?: string[] | undefined
  kind?: string[] | undefined
  q?: string | undefined
  level?: string[] | undefined
  cursor?: string | undefined
  limit?: number | undefined
}

export class PlanningRepo {
  constructor(private readonly conn: Db) {}

  private get db(): AsyncDb {
    return asyncOf(this.conn)
  }

  private cols(scope: Scope, kind?: Kind) {
    // Haftalık özet hiçbir projeye ait değildir (kayıt yalnız en eski canlı projede barınır): CEO için arşiv süzgeci onu eleyemez;
    // içeriği zaten arşivli projeleri dışarıda bırakır. Düz rapor arşivli projede gizli kalır.
    if (kind === 'reports' && scope.principal.kind === 'ceo' && scope.archived === 'hide') {
      const o = scope.withArchived().where({ project: 't.project_id', visibility: 't.visibility' })
      return { sql: `${o.sql} AND (t.kind = 'haftalik_ozet' OR ${notArchivedSql('t.project_id')})`, params: o.params }
    }
    const w = scope.where({ project: 't.project_id', visibility: 't.visibility' })
    // Haftalık özet çok projelidir ve dahilidir: ajana görünmez (ajan yalnız düz raporları görür).
    if (kind === 'reports' && scope.principal.kind === 'agent') return { sql: `${w.sql} AND t.kind = 'rapor'`, params: w.params }
    return w
  }

  async byRef<K extends Kind>(kind: K, scope: Scope, ref: string): Promise<RowByKind[K] | null> {
    const w = this.cols(scope, kind)
    const col = isUlid(ref) ? 't.id' : 't.key'
    return (await this.db.get(`SELECT t.* FROM ${TABLE[kind]} t WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as RowByKind[K] | undefined) ?? null
  }

  /** Kapsamsız okuma: yalnız yazma işlemi içinde (kayıt zaten kapsamlı çözüldü). */
  async raw<K extends Kind>(kind: K, id: string): Promise<RowByKind[K] | null> {
    return (await this.db.get(`SELECT * FROM ${TABLE[kind]} WHERE id = ?`, [id]) as RowByKind[K] | undefined) ?? null
  }

  async list<K extends Kind>(kind: K, scope: Scope, f: ListFilter): Promise<Page<RowByKind[K]>> {
    const w = this.cols(scope, kind)
    const sql = [w.sql]
    const params: unknown[] = [...w.params]
    if (f.projects) {
      // Haftalık özet tüm projeleri kapsar: proje süzgeci onu elemez (CEO; ajana zaten görünmez).
      const keep = kind === 'reports' ? " OR t.kind = 'haftalik_ozet'" : ''
      sql.push(f.projects.length ? `(t.project_id IN (${placeholders(f.projects.length)})${keep})` : keep ? "(0 = 1 OR t.kind = 'haftalik_ozet')" : '0 = 1')
      params.push(...f.projects)
    }
    if (f.kind?.length && kind === 'reports') {
      sql.push(`t.kind IN (${placeholders(f.kind.length)})`)
      params.push(...f.kind)
    }
    if (f.status?.length) {
      sql.push(`t.status IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    if (f.from) {
      sql.push('substr(t.created_at, 1, 10) >= ?')
      params.push(f.from)
    }
    if (f.to) {
      sql.push('substr(t.created_at, 1, 10) <= ?')
      params.push(f.to)
    }
    if (f.q) {
      // Metin araması: anahtar + başlık; türe özgü gövde sütunu da aranır.
      const cols = ['t.key', 't.title', ...(kind === 'risks' ? ['t.mitigation'] : kind === 'reports' ? ['t.body'] : kind === 'deliveries' ? ['t.release_version', 't.pr'] : [])]
      const like = `%${likeEsc(f.q)}%`
      sql.push(`(${cols.map((c) => `lower(${c}) LIKE lower(?) ESCAPE '\\'`).join(' OR ')})`)
      for (let i = 0; i < cols.length; i++) params.push(like)
    }
    if (f.level?.length && kind === 'risks') {
      const part = { high: 't.probability * t.impact >= 15', medium: '(t.probability * t.impact >= 8 AND t.probability * t.impact < 15)', low: 't.probability * t.impact < 8' } as const
      sql.push(`(${f.level.map((l) => part[l as keyof typeof part]).filter(Boolean).join(' OR ') || '0 = 1'})`)
    }
    if (f.orphan !== undefined && kind === 'requirements') sql.push(f.orphan ? "t.goal_id IS NULL AND t.status <> 'rejected'" : '(t.goal_id IS NOT NULL OR t.status = \'rejected\')')
    if (f.ci?.length && kind === 'deliveries') {
      sql.push(`t.ci IN (${placeholders(f.ci.length)})`)
      params.push(...f.ci)
    }
    if (f.author?.length && kind === 'reports') {
      sql.push(`t.author_id IN (${placeholders(f.author.length)})`)
      params.push(...f.author)
    }
    // `priority` yalnız riskte, `start` yalnız fazda sütundur; başka türde güncelleme tarihine düşer.
    const exprOf = (key: string): string => (key === 'priority' && kind !== 'risks') || (key === 'start' && kind !== 'phases') ? 't.updated_at' : (SORTS[key] ?? 't.updated_at')
    const keys: OrderKey[] = (f.sort?.length ? f.sort : [{ key: 'updated', dir: 'desc' as const }]).map((s) => ({ expr: exprOf(s.key), dir: s.dir }))
    return await runPageAsync<RowByKind[K]>({ db: this.db, select: `SELECT t.* FROM ${TABLE[kind]} t`, idExpr: 't.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys, cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as Array<RowByKind[K]> })
  }

  async insert(kind: Kind, row: object): Promise<void> {
    const cols = Object.keys(row)
    if (cols.some((c) => !/^[a-z_]+$/.test(c))) throw new Error('bad column name')
    await this.db.run(`INSERT INTO ${TABLE[kind]} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`, row as Record<string, unknown>)
  }

  /** `expected` yalnız haftalık özet yenilemesinde atlanır: satır aynı yazma işleminde okunur. */
  async update(kind: Kind, id: string, fields: Record<string, string | number | null>, nowIso: string, expected: number | null = null): Promise<void> {
    await bumpRowAsync(this.db, TABLE[kind], id, fields, nowIso, expected)
  }

  /* ---------- amaç ve ister ---------- */

  async goalOfProject(projectId: string): Promise<GoalRow | null> {
    return (await this.db.get('SELECT * FROM goal WHERE project_id = ?', [projectId]) as GoalRow | undefined) ?? null
  }

  /** Kapsamlı hedef çözümü (görünür amaç, aynı proje). */
  async goalInProject(scope: Scope, ref: string, projectId: string): Promise<GoalRow | null> {
    const g = await this.byRef('goals', scope, ref)
    return g && g.project_id === projectId ? g : null
  }

  async deliveryInProject(scope: Scope, ref: string, projectId: string): Promise<DeliveryRow | null> {
    const d = await this.byRef('deliveries', scope, ref)
    return d && d.project_id === projectId ? d : null
  }

  async maxObjectiveIndex(goalId: string): Promise<number> {
    const r = await this.db.get('SELECT MAX(objective_index) AS m FROM requirement WHERE goal_id = ?', [goalId]) as { m: number | null }
    return r.m ?? -1
  }

  /** Amaç değişince bağlı isterlerin hedef bağı: amaç silinmez; hedef sırası geçersizse null'lanmaz (servis reddeder). */
  async requirementsByDelivery(deliveryId: string): Promise<RequirementRow[]> {
    return await this.db.all('SELECT * FROM requirement WHERE delivery_id = ?', [deliveryId]) as RequirementRow[]
  }

  /* ---------- teslim ve bağlı işler ---------- */

  async issueIdsOf(scope: Scope, deliveryIds: readonly string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>()
    if (!deliveryIds.length) return out
    const w = scope.where({ project: 'i.project_id', visibility: 'i.visibility' })
    const rows = await this.db.all(`SELECT di.delivery_id AS d, di.issue_id AS i FROM delivery_issue di JOIN issue i ON i.id = di.issue_id WHERE di.delivery_id IN (${placeholders(deliveryIds.length)}) AND ${w.sql} ORDER BY ${insertOrder('di')}`, [...deliveryIds, ...w.params]) as Array<{ d: string; i: string }>
    for (const r of rows) out.set(r.d, [...(out.get(r.d) ?? []), r.i])
    return out
  }

  /** İş aynı projede ve görünür mü: çözülen kimlikleri döner. */
  async issuesInProject(scope: Scope, ids: readonly string[], projectId: string): Promise<string[]> {
    if (!ids.length) return []
    const w = scope.where({ project: 'i.project_id', visibility: 'i.visibility' })
    return (await this.db.all(`SELECT i.id FROM issue i WHERE i.id IN (${placeholders(ids.length)}) AND i.project_id = ? AND ${w.sql}`, [...ids, projectId, ...w.params]) as Array<{ id: string }>).map((r) => r.id)
  }

  async setDeliveryIssues(deliveryId: string, issueIds: readonly string[]): Promise<void> {
    await this.db.run('DELETE FROM delivery_issue WHERE delivery_id = ?', [deliveryId])
    for (const id of issueIds) await this.db.run('INSERT INTO delivery_issue (delivery_id, issue_id) VALUES (?, ?)', [deliveryId, id])
  }

  async linkedIssueCount(deliveryId: string): Promise<number> {
    return (await this.db.get('SELECT COUNT(*) AS c FROM delivery_issue WHERE delivery_id = ?', [deliveryId]) as { c: number }).c
  }

  /* ---------- faz ---------- */

  async activePhases(projectId: string): Promise<PhaseRow[]> {
    return await this.db.all("SELECT * FROM phase WHERE project_id = ? AND status = 'active'", [projectId]) as PhaseRow[]
  }

  async phaseInProject(scope: Scope, id: string, projectId: string): Promise<PhaseRow | null> {
    const p = await this.byRef('phases', scope, id)
    return p && p.project_id === projectId ? p : null
  }
}
