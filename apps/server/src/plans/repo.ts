import type { Visibility } from '@tabtab/domain'
import { asyncOf } from '../db/async.js'
import type { Db } from '../db/connection.js'
import type { Scope } from '../core/scope.js'
import { insertOrder } from '../db/dialect.js'
import { AppError } from '../http/problem.js'

// WP-8 plan SQL'i: müşteri planı kalemleri (`plan_item`, `plan_item_link`) ve müşteri özeti için kapsamlı okumalar.
// Okumalar `Scope` ile; özet için çağıran `scope.asCustomer()` verir (varsayılan-red: müşteriye açık olmayan satır sorguya girmez).
// Tablo adları sabit beyaz listedir (kullanıcı girdisi değil).

export const LINK_TABLES = { phase: 'phase', requirement: 'requirement', issue: 'issue', document: 'document' } as const
export type LinkType = keyof typeof LINK_TABLES

export interface ItemRow {
  id: string
  project_id: string
  position: number
  title: string
  detail: string
  created_at: string
  updated_at: string
  version: number
  created_by: string
}
export interface TargetRow {
  id: string
  key: string
  title: string
  visibility: Visibility
}

const COLS = (a: string) => ({ project: `${a}.project_id`, visibility: `${a}.visibility` })

export class PlansRepo {
  constructor(private readonly db: Db) {}

  /* ---------- kalemler ---------- */

  items(projectId: string): ItemRow[] {
    return this.db.prepare('SELECT * FROM plan_item WHERE project_id = ? ORDER BY position, created_at, id').all(projectId) as ItemRow[]
  }

  item(id: string): ItemRow | null {
    return (this.db.prepare('SELECT * FROM plan_item WHERE id = ?').get(id) as ItemRow | undefined) ?? null
  }

  nextPosition(projectId: string): number {
    return (this.db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS n FROM plan_item WHERE project_id = ?').get(projectId) as { n: number }).n
  }

  insertItem(r: ItemRow): void {
    this.db
      .prepare('INSERT INTO plan_item (id, project_id, position, title, detail, created_at, updated_at, version, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(r.id, r.project_id, r.position, r.title, r.detail, r.created_at, r.updated_at, r.version, r.created_by)
  }

  /** Satır sürümü de tutmalıdır (spec-0031 Y2). */
  async updateItem(id: string, f: { title?: string; detail?: string; position?: number }, nowIso: string, expected: number): Promise<void> {
    const r = await asyncOf(this.db).run('UPDATE plan_item SET title = COALESCE(?, title), detail = COALESCE(?, detail), position = COALESCE(?, position), updated_at = ?, version = version + 1 WHERE id = ? AND version = ?', [f.title ?? null, f.detail ?? null, f.position ?? null, nowIso, id, expected])
    if (r.changes === 0) throw new AppError(409, 'version_conflict', 'Version conflict', 'The record was changed by another write; reload and retry.')
  }

  deleteItem(id: string): void {
    this.db.prepare('DELETE FROM plan_item_link WHERE item_id = ?').run(id)
    this.db.prepare('DELETE FROM plan_item WHERE id = ?').run(id)
  }

  linksOf(itemIds: string[]): Array<{ item_id: string; target_type: LinkType; target_id: string }> {
    if (itemIds.length === 0) return []
    return this.db.prepare(`SELECT item_id, target_type, target_id FROM plan_item_link WHERE item_id IN (${itemIds.map(() => '?').join(',')}) ORDER BY ${insertOrder('plan_item_link')}`).all(...itemIds) as Array<{ item_id: string; target_type: LinkType; target_id: string }>
  }

  replaceLinks(itemId: string, links: ReadonlyArray<{ type: LinkType; id: string }>): void {
    this.db.prepare('DELETE FROM plan_item_link WHERE item_id = ?').run(itemId)
    const ins = this.db.prepare('INSERT INTO plan_item_link (item_id, target_type, target_id) VALUES (?, ?, ?) ON CONFLICT (item_id, target_type, target_id) DO NOTHING')
    for (const l of links) ins.run(itemId, l.type, l.id)
  }

  /** Hedef kaydı (aynı proje): bağ çözümü ve doğrulaması. `scope` hedefin görünürlüğünü süzer. */
  target(scope: Scope, type: LinkType, id: string, projectId: string): TargetRow | null {
    const t = LINK_TABLES[type]
    const w = scope.where(COLS('t'))
    return (this.db.prepare(`SELECT t.id, t.key, t.title, t.visibility FROM ${t} t WHERE t.id = ? AND t.project_id = ? AND t.archived_at IS NULL AND ${w.sql}`).get(id, projectId, ...w.params) as TargetRow | undefined) ?? null
  }

  /* ---------- müşteri özeti okumaları (scope = müşteri) ---------- */

  rows<T>(table: 'phase' | 'requirement' | 'delivery' | 'risk' | 'goal' | 'decision', scope: Scope, projectId: string, order: string): T[] {
    const w = scope.where(COLS('t'))
    return this.db.prepare(`SELECT t.* FROM ${table} t WHERE t.project_id = ? AND t.archived_at IS NULL AND ${w.sql} ORDER BY ${order}`).all(projectId, ...w.params) as T[]
  }

  optionLabel(decisionId: string, optionId: string | null): string | null {
    if (!optionId) return null
    return (this.db.prepare('SELECT label FROM decision_option WHERE decision_id = ? AND id = ?').get(decisionId, optionId) as { label: string } | undefined)?.label ?? null
  }

  planDocument(scope: Scope, projectId: string, kind: 'musteri_plani' | 'teknik_plan'): { id: string; key: string; visibility: Visibility; current_version: number } | null {
    const w = scope.where(COLS('d'))
    return (this.db.prepare(`SELECT d.id, d.key, d.visibility, d.current_version FROM document d WHERE d.project_id = ? AND d.kind = ? AND d.archived_at IS NULL AND ${w.sql}`).get(projectId, kind, ...w.params) as { id: string; key: string; visibility: Visibility; current_version: number } | undefined) ?? null
  }

  documentBody(documentId: string, n: number): string | null {
    return (this.db.prepare('SELECT body FROM document_version WHERE document_id = ? AND n = ?').get(documentId, n) as { body: string } | undefined)?.body ?? null
  }
}
