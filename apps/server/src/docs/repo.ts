import { isUlid } from '@tabtab/api-contract'
import { AppError } from '../http/problem.js'
import type { Visibility } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { runPage, type Page } from '../core/paging.js'
import { placeholders } from '../core/rowops.js'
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
  constructor(private readonly db: Db) {}

  /* ===================== belge ===================== */

  documentByRef(scope: Scope, ref: string): DocumentRow | null {
    const w = scope.where(DCOLS)
    const col = isUlid(ref) ? 'd.id' : 'd.key'
    return (this.db.prepare(`SELECT d.* FROM document d WHERE ${col} = ? AND d.archived_at IS NULL AND ${w.sql}`).get(ref, ...w.params) as DocumentRow | undefined) ?? null
  }

  /** Projenin arşivlenmemiş plan belgesi (müşteri planı ya da teknik plan). */
  planDocument(projectId: string, kind: 'musteri_plani' | 'teknik_plan'): DocumentRow | null {
    return (this.db.prepare('SELECT * FROM document WHERE project_id = ? AND kind = ? AND archived_at IS NULL').get(projectId, kind) as DocumentRow | undefined) ?? null
  }

  rawDocument(id: string): DocumentRow | null {
    return (this.db.prepare('SELECT * FROM document WHERE id = ?').get(id) as DocumentRow | undefined) ?? null
  }

  documentBySource(projectId: string, sourcePath: string): DocumentRow | null {
    return (this.db.prepare('SELECT * FROM document WHERE project_id = ? AND source_path = ?').get(projectId, sourcePath) as DocumentRow | undefined) ?? null
  }

  listDocuments(scope: Scope, f: { projects?: string[] | undefined; kind?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Page<DocumentRow> {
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
    return runPage<DocumentRow>({ db: this.db, select: 'SELECT d.* FROM document d', idExpr: 'd.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys: [{ expr: 'd.updated_at', dir: 'desc' }], cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as DocumentRow[] })
  }

  insertDocument(r: DocumentRow): void {
    this.db
      .prepare(
        `INSERT INTO document (id, key, project_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, kind, book, parent_id, format, current_version, source_path, source_sha, synced_version, sync_state, pending_source_sha)
         VALUES (@id, @key, @project_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @kind, @book, @parent_id, @format, @current_version, @source_path, @source_sha, @synced_version, @sync_state, @pending_source_sha)`,
      )
      .run(r)
  }

  /** Satır güncellemesi: sütun adları sabit listeden, `version` artar. */
  updateRow(table: Kind, id: string, fields: Record<string, Val>, nowIso: string, expected: number | null = null): void {
    const cols = Object.keys(fields)
    if (cols.some((c) => !/^[a-z_]+$/.test(c))) throw new Error('bad column name')
    const set = [...cols.map((c) => `"${c}" = @${c}`), 'version = version + 1', 'updated_at = @_now'].join(', ')
    const where = expected === null ? 'id = @_id' : 'id = @_id AND version = @_expected'
    const { changes } = this.db.prepare(`UPDATE ${table} SET ${set} WHERE ${where}`).run({ ...fields, _id: id, _now: nowIso, ...(expected === null ? {} : { _expected: expected }) })
    // Aynı satır ve aynı yanıt `bumpRow` ile (spec-0031 Y2); o liste bu iki tabloyu taşımaz.
    if (expected !== null && changes === 0) throw new AppError(409, 'version_conflict', 'Version conflict', 'The record was changed by another write; reload and retry.')
  }

  /* ===================== diyagram ===================== */

  diagramByRef(scope: Scope, ref: string): DiagramRow | null {
    const w = scope.where(GCOLS)
    const col = isUlid(ref) ? 'g.id' : 'g.key'
    return (this.db.prepare(`SELECT g.* FROM diagram g WHERE ${col} = ? AND g.archived_at IS NULL AND ${w.sql}`).get(ref, ...w.params) as DiagramRow | undefined) ?? null
  }

  rawDiagram(id: string): DiagramRow | null {
    return (this.db.prepare('SELECT * FROM diagram WHERE id = ?').get(id) as DiagramRow | undefined) ?? null
  }

  listDiagrams(scope: Scope, f: { projects?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Page<DiagramRow> {
    const w = scope.where(GCOLS)
    const sql = [w.sql, 'g.archived_at IS NULL']
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `g.project_id IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    return runPage<DiagramRow>({ db: this.db, select: 'SELECT g.* FROM diagram g', idExpr: 'g.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys: [{ expr: 'g.updated_at', dir: 'desc' }], cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as DiagramRow[] })
  }

  insertDiagram(r: DiagramRow): void {
    this.db
      .prepare(
        'INSERT INTO diagram (id, key, project_id, title, visibility, created_at, updated_at, version, archived_at, created_by, current_version) VALUES (@id, @key, @project_id, @title, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @current_version)',
      )
      .run(r)
  }

  /* ===================== sürüm ===================== */

  insertVersion(kind: Kind, recordId: string, v: VersionRow): void {
    if (kind === 'document') {
      this.db
        .prepare('INSERT INTO document_version (document_id, n, format, body, body_hash, search_text, summary, author, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(recordId, v.n, v.format ?? 'markdown', v.body, v.body_hash, v.search_text, v.summary, v.author, v.source, v.created_at)
      this.replaceLinks(recordId, (v.format ?? 'markdown') === 'markdown' ? v.body : '')
    } else {
      this.db.prepare('INSERT INTO diagram_version (diagram_id, n, body, body_hash, search_text, summary, author, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(recordId, v.n, v.body, v.body_hash, v.search_text, v.summary, v.author, v.source, v.created_at)
    }
  }

  /** CB-7: anahtarla bağ hedefi. `code` proje kodu (`project_code_uq`), `(project_id,key)` indeksi; `spec` anahtarı küreseldir (`spec_key_uq`). */
  linkKeyTarget(scope: Scope, table: 'document' | 'issue' | 'spec', code: string | null, key: string): LinkTarget | null {
    const a = table[0]!
    const w = scope.where({ project: `${a}.project_id`, visibility: `${a}.visibility` })
    const r = this.db.prepare(KEY_LOOKUP_SQL(table, w.sql)).get(...(code === null ? [key] : [code, key]), ...w.params) as { id: string; key: string; title: string } | undefined
    return r ? { kind: LINK_KIND[table], id: r.id, key: r.key, title: r.title } : null
  }

  /** CB-7: bir projenin görünür (arşivsiz) belge, iş ve spec başlıkları; yalnız id, anahtar, başlık, sıra için updated_at. Sıra: belge, iş, spec, yeni, id. */
  linkTitleCandidates(scope: Scope, projectId: string): Array<LinkTarget & { updated_at: string }> {
    const out: Array<LinkTarget & { updated_at: string }> = []
    for (const table of ['document', 'issue', 'spec'] as const) {
      const a = table[0]!
      const w = scope.where({ project: `${a}.project_id`, visibility: `${a}.visibility` })
      const rows = this.db.prepare(`SELECT ${a}.id, ${a}.key, ${a}.title, ${a}.updated_at FROM ${table} ${a} WHERE ${a}.project_id = ? AND ${a}.archived_at IS NULL AND ${w.sql}`).all(projectId, ...w.params) as Array<{ id: string; key: string; title: string; updated_at: string }>
      for (const r of rows) out.push({ kind: LINK_KIND[table], ...r })
    }
    return out
  }

  /** Güncel sürümün `[[bağ]]` satırlarını yeniler (WP-5). */
  replaceLinks(documentId: string, markdown: string): void {
    this.db.prepare('DELETE FROM document_link WHERE document_id = ?').run(documentId)
    const ins = this.db.prepare('INSERT INTO document_link (document_id, target, label) VALUES (?, ?, ?)')
    for (const l of extractWikiLinks(markdown)) ins.run(documentId, l.target, l.label)
  }

  /** Verilen normalleştirilmiş hedeflerden herhangi birine bağlanan belgelerin kimlikleri (kendisi hariç). */
  linkSources(targets: string[], exceptId: string): Array<{ document_id: string; label: string }> {
    if (!targets.length) return []
    return this.db.prepare(`SELECT document_id, label FROM document_link WHERE target IN (${placeholders(targets.length)}) AND document_id <> ?`).all(...targets, exceptId) as Array<{ document_id: string; label: string }>
  }

  versionOf(kind: Kind, recordId: string, n: number): VersionRow | null {
    return (this.db.prepare(`SELECT * FROM ${kind}_version WHERE ${FK[kind]} = ? AND n = ?`).get(recordId, n) as VersionRow | undefined) ?? null
  }

  versionsOf(kind: Kind, recordId: string): VersionRow[] {
    return this.db.prepare(`SELECT * FROM ${kind}_version WHERE ${FK[kind]} = ? ORDER BY n`).all(recordId) as VersionRow[]
  }

  /* ===================== öneri ===================== */

  insertProposal(p: ProposalRow): void {
    this.db
      .prepare(
        'INSERT INTO proposal (id, record_type, record_id, base_version, body, summary, status, source, source_sha, "by", at, decided_at, decided_version) VALUES (@id, @record_type, @record_id, @base_version, @body, @summary, @status, @source, @source_sha, @by, @at, @decided_at, @decided_version)',
      )
      .run(p)
  }

  proposalsOf(kind: Kind, recordId: string): ProposalRow[] {
    return this.db.prepare('SELECT * FROM proposal WHERE record_type = ? AND record_id = ? ORDER BY at DESC, id DESC').all(kind, recordId) as ProposalRow[]
  }

  proposal(kind: Kind, recordId: string, id: string): ProposalRow | null {
    return (this.db.prepare('SELECT * FROM proposal WHERE record_type = ? AND record_id = ? AND id = ?').get(kind, recordId, id) as ProposalRow | undefined) ?? null
  }

  pendingProposals(kind: Kind, recordId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS c FROM proposal WHERE record_type = ? AND record_id = ? AND status = 'pending'").get(kind, recordId) as { c: number }).c
  }

  pendingByAgent(kind: Kind, recordId: string, by: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS c FROM proposal WHERE record_type = ? AND record_id = ? AND status = 'pending' AND \"by\" = ?").get(kind, recordId, by) as { c: number }).c
  }

  pendingRepoProposal(recordId: string, sha: string): ProposalRow | null {
    return (this.db.prepare("SELECT * FROM proposal WHERE record_type = 'document' AND record_id = ? AND source = 'repo' AND source_sha = ? ORDER BY at DESC LIMIT 1").get(recordId, sha) as ProposalRow | undefined) ?? null
  }

  decideProposal(id: string, status: 'accepted' | 'rejected', at: string, version: number | null): void {
    this.db.prepare("UPDATE proposal SET status = ?, decided_at = ?, decided_version = ? WHERE id = ? AND status = 'pending'").run(status, at, version, id)
  }

  /* ===================== yorum, iğne ===================== */

  commentsOf(scope: Scope, documentId: string): CommentRow[] {
    const cust = scope.customer ? " AND c.visibility = 'customer'" : ''
    return this.db.prepare(`SELECT c.* FROM document_comment c WHERE c.document_id = ?${cust} ORDER BY c.at, c.id`).all(documentId) as CommentRow[]
  }

  insertComment(c: CommentRow): void {
    this.db.prepare('INSERT INTO document_comment (id, document_id, author, text, at, visibility, import_ref) VALUES (@id, @document_id, @author, @text, @at, @visibility, @import_ref)').run(c)
  }

  pinsOf(diagramId: string): PinRow[] {
    return this.db.prepare('SELECT * FROM diagram_pin WHERE diagram_id = ? ORDER BY at, id').all(diagramId) as PinRow[]
  }

  insertPin(p: PinRow): void {
    this.db.prepare('INSERT INTO diagram_pin (id, diagram_id, node_id, edge_id, question_id, "by", at) VALUES (@id, @diagram_id, @node_id, @edge_id, @question_id, @by, @at)').run(p)
  }
}
