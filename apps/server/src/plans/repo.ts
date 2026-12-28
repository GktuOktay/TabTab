import type { Visibility } from '@tabtab/domain'
import { asyncOf, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { bumpRowAsync } from '../core/rowops.js'
import type { Scope } from '../core/scope.js'
import { insertOrder } from '../db/dialect.js'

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

  private get adb(): AsyncDb {
    return asyncOf(this.db)
  }

  /* ---------- kalemler ---------- */

  async items(projectId: string): Promise<ItemRow[]> {
    return (await this.adb.all('SELECT * FROM plan_item WHERE project_id = ? ORDER BY position, created_at, id', [projectId])) as ItemRow[]
  }

  async item(id: string): Promise<ItemRow | null> {
    return ((await this.adb.get('SELECT * FROM plan_item WHERE id = ?', [id])) as ItemRow | undefined) ?? null
  }

  async nextPosition(projectId: string): Promise<number> {
    return ((await this.adb.get('SELECT COALESCE(MAX(position) + 1, 0) AS n FROM plan_item WHERE project_id = ?', [projectId])) as { n: number }).n
  }

  async insertItem(r: ItemRow): Promise<void> {
    await this.adb.run('INSERT INTO plan_item (id, project_id, position, title, detail, created_at, updated_at, version, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [r.id, r.project_id, r.position, r.title, r.detail, r.created_at, r.updated_at, r.version, r.created_by])
  }

  /** Satır sürümü de tutmalıdır (spec-0031 Y2). */
  async updateItem(id: string, f: { title?: string; detail?: string; position?: number }, nowIso: string, expected: number): Promise<void> {
    const fields = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as Record<string, string | number>
    await bumpRowAsync(this.adb, 'plan_item', id, fields, nowIso, expected)
  }

  async deleteItem(id: string): Promise<void> {
    await this.adb.run('DELETE FROM plan_item_link WHERE item_id = ?', [id])
    await this.adb.run('DELETE FROM plan_item WHERE id = ?', [id])
  }

  async linksOf(itemIds: string[]): Promise<Array<{ item_id: string; target_type: LinkType; target_id: string }>> {
    if (itemIds.length === 0) return []
    return (await this.adb.all(`SELECT item_id, target_type, target_id FROM plan_item_link WHERE item_id IN (${itemIds.map(() => '?').join(',')}) ORDER BY ${insertOrder('plan_item_link')}`, itemIds)) as Array<{ item_id: string; target_type: LinkType; target_id: string }>
  }

  async replaceLinks(itemId: string, links: ReadonlyArray<{ type: LinkType; id: string }>): Promise<void> {
    await this.adb.run('DELETE FROM plan_item_link WHERE item_id = ?', [itemId])
    for (const l of links) await this.adb.run('INSERT INTO plan_item_link (item_id, target_type, target_id) VALUES (?, ?, ?) ON CONFLICT (item_id, target_type, target_id) DO NOTHING', [itemId, l.type, l.id])
  }

  /** Hedef kaydı (aynı proje): bağ çözümü ve doğrulaması. `scope` hedefin görünürlüğünü süzer. */
  async target(scope: Scope, type: LinkType, id: string, projectId: string): Promise<TargetRow | null> {
    const t = LINK_TABLES[type]
    const w = scope.where(COLS('t'))
    return ((await this.adb.get(`SELECT t.id, t.key, t.title, t.visibility FROM ${t} t WHERE t.id = ? AND t.project_id = ? AND t.archived_at IS NULL AND ${w.sql}`, [id, projectId, ...w.params])) as TargetRow | undefined) ?? null
  }

  /* ---------- müşteri özeti okumaları (scope = müşteri) ---------- */

  async rows<T>(table: 'phase' | 'requirement' | 'delivery' | 'risk' | 'goal' | 'decision', scope: Scope, projectId: string, order: string): Promise<T[]> {
    const w = scope.where(COLS('t'))
    return (await this.adb.all(`SELECT t.* FROM ${table} t WHERE t.project_id = ? AND t.archived_at IS NULL AND ${w.sql} ORDER BY ${order}`, [projectId, ...w.params])) as T[]
  }

  async optionLabel(decisionId: string, optionId: string | null): Promise<string | null> {
    if (!optionId) return null
    return ((await this.adb.get('SELECT label FROM decision_option WHERE decision_id = ? AND id = ?', [decisionId, optionId])) as { label: string } | undefined)?.label ?? null
  }

  async planDocument(scope: Scope, projectId: string, kind: 'musteri_plani' | 'teknik_plan'): Promise<{ id: string; key: string; visibility: Visibility; current_version: number } | null> {
    const w = scope.where(COLS('d'))
    return ((await this.adb.get(`SELECT d.id, d.key, d.visibility, d.current_version FROM document d WHERE d.project_id = ? AND d.kind = ? AND d.archived_at IS NULL AND ${w.sql}`, [projectId, kind, ...w.params])) as { id: string; key: string; visibility: Visibility; current_version: number } | undefined) ?? null
  }

  async documentBody(documentId: string, n: number): Promise<string | null> {
    return ((await this.adb.get('SELECT body FROM document_version WHERE document_id = ? AND n = ?', [documentId, n])) as { body: string } | undefined)?.body ?? null
  }
}
