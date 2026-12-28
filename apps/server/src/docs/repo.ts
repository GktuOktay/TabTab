import { isUlid } from '@tabtab/api-contract'
import type { Visibility } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { asyncOf, type AsyncDb } from '../db/async.js'
import { runPageAsync, type Page } from '../core/paging.js'
import { bumpRowAsync, placeholders } from '../core/rowops.js'
import type { Scope } from '../core/scope.js'
import { extractWikiLinks } from './links.js'

// Belge, diyagram, sürüm, öneri, yorum SQL'i (spec-0003 §4). Okumalar `Scope` ile (§20.7). Sürümler değişmezdir (tetikleyici).

type Val = string | number | null
const DCOLS = { project: 'd.project_id', visibility: 'd.visibility' }
const GCOLS = { project: 'g.project_id', visibility: 'g.visibility' }

export type DocKindDb = 'belge' | 'mimari' | 'adr' | 'plan' | 'rapor' | 'diger' | 'musteri_plani' | 'teknik_plan'

export interface DocumentRow {
  id: string
  key: string
  project_id: string
  title: string
  status: 'draft' | 'published'
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  kind: DocKindDb
  book: string
  parent_id: string | null
  format: 'markdown' | 'tiptap'
  current_version: number
  source_path: string | null
  source_sha: string | null
  synced_version: number | null
  sync_state: 'none' | 'clean' | 'conflict'
  pending_source_sha: string | null
}

export interface DiagramRow {
  id: string
  key: string
  project_id: string
  title: string
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  current_version: number
}

export interface VersionRow {
  n: number
  format?: 'markdown' | 'tiptap'
  body: string
  body_hash: string
  search_text: string
  summary: string
  author: string
  source: 'ui' | 'agent' | 'repo' | 'import' | 'proposal'
  created_at: string
}

export interface ProposalRow {
  id: string
  record_type: 'document' | 'diagram'
  record_id: string
  base_version: number
  body: string
  summary: string
  status: 'pending' | 'accepted' | 'rejected'
  source: 'agent' | 'repo'
  source_sha: string | null
  by: string
  at: string
  decided_at: string | null
  decided_version: number | null
}

export interface CommentRow {
  id: string
  document_id: string
  author: string
  text: string
  at: string
  visibility: Visibility
  import_ref: string | null
}

export interface PinRow {
  id: string
  diagram_id: string
  node_id: string | null
  edge_id: string | null
  question_id: string
  by: string
  at: string
}

export type Kind = 'document' | 'diagram'
const FK = { document: 'document_id', diagram: 'diagram_id' } as const

export interface LinkTarget {
  kind: 'doc' | 'issue' | 'spec'
  id: string
  key: string
  title: string
}
const LINK_KIND = { document: 'doc', issue: 'issue', spec: 'spec' } as const

/** Anahtar sorgusu: proje kodu + anahtar (document/issue) ya da yalnız anahtar (spec). `where` = `Scope.where` SQL'i. */
export const KEY_LOOKUP_SQL = (table: 'document' | 'issue' | 'spec', where: string): string => {
  const a = table[0]!
  const by = table === 'spec' ? `${a}.key = ?` : `${a}.project_id = (SELECT id FROM project WHERE code = ?) AND ${a}.key = ?`
  return `SELECT ${a}.id, ${a}.key, ${a}.title FROM ${table} ${a} WHERE ${by} AND ${a}.archived_at IS NULL AND ${where}`
}

export class DocsRepo {
  constructor(private readonly conn: Db) {}

  private get db(): AsyncDb {
    return asyncOf(this.conn)
  }

  /* ===================== belge ===================== */

  async documentByRef(scope: Scope, ref: string): Promise<DocumentRow | null> {
    const w = scope.where(DCOLS)
    const col = isUlid(ref) ? 'd.id' : 'd.key'
    return (await this.db.get(`SELECT d.* FROM document d WHERE ${col} = ? AND d.archived_at IS NULL AND ${w.sql}`, [ref, ...w.params]) as DocumentRow | undefined) ?? null
  }

  /** Projenin arşivlenmemiş plan belgesi (müşteri planı ya da teknik plan). */
  async planDocument(projectId: string, kind: 'musteri_plani' | 'teknik_plan'): Promise<DocumentRow | null> {
    return (await this.db.get('SELECT * FROM document WHERE project_id = ? AND kind = ? AND archived_at IS NULL', [projectId, kind]) as DocumentRow | undefined) ?? null
  }

  async rawDocument(id: string): Promise<DocumentRow | null> {
    return (await this.db.get('SELECT * FROM document WHERE id = ?', [id]) as DocumentRow | undefined) ?? null
  }

  async documentBySource(projectId: string, sourcePath: string): Promise<DocumentRow | null> {
    return (await this.db.get('SELECT * FROM document WHERE project_id = ? AND source_path = ?', [projectId, sourcePath]) as DocumentRow | undefined) ?? null
  }

  async listDocuments(scope: Scope, f: { projects?: string[] | undefined; kind?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<DocumentRow>> {
    const w = scope.where(DCOLS)
    const sql = [w.sql, 'd.archived_at IS NULL']
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `d.project_id IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.kind?.length) {
      sql.push(`d.kind IN (${placeholders(f.kind.length)})`)
      params.push(...f.kind)
    }
    if (f.status?.length) {
      sql.push(`d.status IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    return await runPageAsync<DocumentRow>({ db: this.db, select: 'SELECT d.* FROM document d', idExpr: 'd.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys: [{ expr: 'd.updated_at', dir: 'desc' }], cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as DocumentRow[] })
  }

  async insertDocument(r: DocumentRow): Promise<void> {
    await this.db.run(`INSERT INTO document (id, key, project_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, kind, book, parent_id, format, current_version, source_path, source_sha, synced_version, sync_state, pending_source_sha)
         VALUES (@id, @key, @project_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @kind, @book, @parent_id, @format, @current_version, @source_path, @source_sha, @synced_version, @sync_state, @pending_source_sha)`, { ...r })
  }

  /** Satır güncellemesi; `expected` atlanırsa satır aynı yazma işleminde okunmuş olmalıdır. */
  async updateRow(table: Kind, id: string, fields: Record<string, Val>, nowIso: string, expected: number | null = null): Promise<void> {
    await bumpRowAsync(this.db, table, id, fields, nowIso, expected)
  }

  /* ===================== diyagram ===================== */

  async diagramByRef(scope: Scope, ref: string): Promise<DiagramRow | null> {
    const w = scope.where(GCOLS)
    const col = isUlid(ref) ? 'g.id' : 'g.key'
    return (await this.db.get(`SELECT g.* FROM diagram g WHERE ${col} = ? AND g.archived_at IS NULL AND ${w.sql}`, [ref, ...w.params]) as DiagramRow | undefined) ?? null
  }

  async rawDiagram(id: string): Promise<DiagramRow | null> {
    return (await this.db.get('SELECT * FROM diagram WHERE id = ?', [id]) as DiagramRow | undefined) ?? null
  }

  async listDiagrams(scope: Scope, f: { projects?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<DiagramRow>> {
    const w = scope.where(GCOLS)
    const sql = [w.sql, 'g.archived_at IS NULL']
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `g.project_id IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    return await runPageAsync<DiagramRow>({ db: this.db, select: 'SELECT g.* FROM diagram g', idExpr: 'g.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys: [{ expr: 'g.updated_at', dir: 'desc' }], cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as DiagramRow[] })
  }

  async insertDiagram(r: DiagramRow): Promise<void> {
    await this.db.run('INSERT INTO diagram (id, key, project_id, title, visibility, created_at, updated_at, version, archived_at, created_by, current_version) VALUES (@id, @key, @project_id, @title, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @current_version)', { ...r })
  }

  /* ===================== sürüm ===================== */

  async insertVersion(kind: Kind, recordId: string, v: VersionRow): Promise<void> {
    if (kind === 'document') {
      await this.db.run('INSERT INTO document_version (document_id, n, format, body, body_hash, search_text, summary, author, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [recordId, v.n, v.format ?? 'markdown', v.body, v.body_hash, v.search_text, v.summary, v.author, v.source, v.created_at])
      await this.replaceLinks(recordId, (v.format ?? 'markdown') === 'markdown' ? v.body : '')
    } else {
      await this.db.run('INSERT INTO diagram_version (diagram_id, n, body, body_hash, search_text, summary, author, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [recordId, v.n, v.body, v.body_hash, v.search_text, v.summary, v.author, v.source, v.created_at])
    }
  }

  /** CB-7: anahtarla bağ hedefi. `code` proje kodu (`project_code_uq`), `(project_id,key)` indeksi; `spec` anahtarı küreseldir (`spec_key_uq`). */
  async linkKeyTarget(scope: Scope, table: 'document' | 'issue' | 'spec', code: string | null, key: string): Promise<LinkTarget | null> {
    const a = table[0]!
    const w = scope.where({ project: `${a}.project_id`, visibility: `${a}.visibility` })
    const r = await this.db.get(KEY_LOOKUP_SQL(table, w.sql), [...(code === null ? [key] : [code, key]), ...w.params]) as { id: string; key: string; title: string } | undefined
    return r ? { kind: LINK_KIND[table], id: r.id, key: r.key, title: r.title } : null
  }

  /** CB-7: bir projenin görünür (arşivsiz) belge, iş ve spec başlıkları; yalnız id, anahtar, başlık, sıra için updated_at. Sıra: belge, iş, spec, yeni, id. */
  async linkTitleCandidates(scope: Scope, projectId: string): Promise<Array<LinkTarget & { updated_at: string }>> {
    const out: Array<LinkTarget & { updated_at: string }> = []
    for (const table of ['document', 'issue', 'spec'] as const) {
      const a = table[0]!
      const w = scope.where({ project: `${a}.project_id`, visibility: `${a}.visibility` })
      const rows = await this.db.all(`SELECT ${a}.id, ${a}.key, ${a}.title, ${a}.updated_at FROM ${table} ${a} WHERE ${a}.project_id = ? AND ${a}.archived_at IS NULL AND ${w.sql}`, [projectId, ...w.params]) as Array<{ id: string; key: string; title: string; updated_at: string }>
      for (const r of rows) out.push({ kind: LINK_KIND[table], ...r })
    }
    return out
  }

  /** Güncel sürümün `[[bağ]]` satırlarını yeniler (WP-5). */
  async replaceLinks(documentId: string, markdown: string): Promise<void> {
    await this.db.run('DELETE FROM document_link WHERE document_id = ?', [documentId])
    for (const l of extractWikiLinks(markdown)) await this.db.run('INSERT INTO document_link (document_id, target, label) VALUES (?, ?, ?)', [documentId, l.target, l.label])
  }

  /** Verilen normalleştirilmiş hedeflerden herhangi birine bağlanan belgelerin kimlikleri (kendisi hariç). */
  async linkSources(targets: string[], exceptId: string): Promise<Array<{ document_id: string; label: string }>> {
    if (!targets.length) return []
    return await this.db.all(`SELECT document_id, label FROM document_link WHERE target IN (${placeholders(targets.length)}) AND document_id <> ?`, [...targets, exceptId]) as Array<{ document_id: string; label: string }>
  }

  async versionOf(kind: Kind, recordId: string, n: number): Promise<VersionRow | null> {
    return (await this.db.get(`SELECT * FROM ${kind}_version WHERE ${FK[kind]} = ? AND n = ?`, [recordId, n]) as VersionRow | undefined) ?? null
  }

  async versionsOf(kind: Kind, recordId: string): Promise<VersionRow[]> {
    return await this.db.all(`SELECT * FROM ${kind}_version WHERE ${FK[kind]} = ? ORDER BY n`, [recordId]) as VersionRow[]
  }

  /* ===================== öneri ===================== */

  async insertProposal(p: ProposalRow): Promise<void> {
    await this.db.run('INSERT INTO proposal (id, record_type, record_id, base_version, body, summary, status, source, source_sha, "by", at, decided_at, decided_version) VALUES (@id, @record_type, @record_id, @base_version, @body, @summary, @status, @source, @source_sha, @by, @at, @decided_at, @decided_version)', { ...p })
  }

  async proposalsOf(kind: Kind, recordId: string): Promise<ProposalRow[]> {
    return await this.db.all('SELECT * FROM proposal WHERE record_type = ? AND record_id = ? ORDER BY at DESC, id DESC', [kind, recordId]) as ProposalRow[]
  }

  async proposal(kind: Kind, recordId: string, id: string): Promise<ProposalRow | null> {
    return (await this.db.get('SELECT * FROM proposal WHERE record_type = ? AND record_id = ? AND id = ?', [kind, recordId, id]) as ProposalRow | undefined) ?? null
  }

  async pendingProposals(kind: Kind, recordId: string): Promise<number> {
    return (await this.db.get("SELECT COUNT(*) AS c FROM proposal WHERE record_type = ? AND record_id = ? AND status = 'pending'", [kind, recordId]) as { c: number }).c
  }

  async pendingByAgent(kind: Kind, recordId: string, by: string): Promise<number> {
    return (await this.db.get("SELECT COUNT(*) AS c FROM proposal WHERE record_type = ? AND record_id = ? AND status = 'pending' AND \"by\" = ?", [kind, recordId, by]) as { c: number }).c
  }

  async pendingRepoProposal(recordId: string, sha: string): Promise<ProposalRow | null> {
    return (await this.db.get("SELECT * FROM proposal WHERE record_type = 'document' AND record_id = ? AND source = 'repo' AND source_sha = ? ORDER BY at DESC LIMIT 1", [recordId, sha]) as ProposalRow | undefined) ?? null
  }

  async decideProposal(id: string, status: 'accepted' | 'rejected', at: string, version: number | null): Promise<void> {
    await this.db.run("UPDATE proposal SET status = ?, decided_at = ?, decided_version = ? WHERE id = ? AND status = 'pending'", [status, at, version, id])
  }

  /* ===================== yorum, iğne ===================== */

  async commentsOf(scope: Scope, documentId: string): Promise<CommentRow[]> {
    const cust = scope.customer ? " AND c.visibility = 'customer'" : ''
    return await this.db.all(`SELECT c.* FROM document_comment c WHERE c.document_id = ?${cust} ORDER BY c.at, c.id`, [documentId]) as CommentRow[]
  }

  async insertComment(c: CommentRow): Promise<void> {
    await this.db.run('INSERT INTO document_comment (id, document_id, author, text, at, visibility, import_ref) VALUES (@id, @document_id, @author, @text, @at, @visibility, @import_ref)', { ...c })
  }

  async pinsOf(diagramId: string): Promise<PinRow[]> {
    return await this.db.all('SELECT * FROM diagram_pin WHERE diagram_id = ? ORDER BY at, id', [diagramId]) as PinRow[]
  }

  async insertPin(p: PinRow): Promise<void> {
    await this.db.run('INSERT INTO diagram_pin (id, diagram_id, node_id, edge_id, question_id, "by", at) VALUES (@id, @diagram_id, @node_id, @edge_id, @question_id, @by, @at)', { ...p })
  }
}
