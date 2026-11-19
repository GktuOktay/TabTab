import type { Principal } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { placeholders } from '../core/rowops.js'
import { Scope } from '../core/scope.js'
import type { WorkRepo } from '../work/repo.js'
import { makeSnippet, markText, queryTerms } from './highlight.js'

// FTS5 arama (spec-0003 S-7). Dizin yalnız (başlık, gövde) tutar; görünürlük ve proje kapsamı HER sorguda kaynak tablodan
// `Scope` ile uygulanır (varsayılan-red): müşteri görünümü iç kaydı hiç görmez, ajan yalnız token projelerini görür.
// Kullanıcı sorgusu FTS operatörü olarak yorumlanmaz: yalnız harf/rakam sözcükleri, tırnaklı, son sözcük önek.
// Genel arama (0900): sohbet mesajı (müşteri görünümü ve system hiç görmez; ajan yalnız token projeleri ve kendi DM'i) ve
// diyagram iğnesi (diyagramın VE iğnelenen sorunun görünürlüğü). Sıra: bm25 (0,1 duyarlıkla), eşitlikte en yeni önce.
// Vurgu özgün metinde yapılır (highlight.ts): dizin ı/İ katlıdır, gösterilen parça katlı olmaz.

export type SearchType = 'issue' | 'question' | 'decision' | 'spec' | 'document' | 'diagram' | 'chat' | 'pin'
export const SEARCH_TYPES: readonly SearchType[] = ['issue', 'question', 'decision', 'spec', 'document', 'diagram', 'chat', 'pin']

export interface SearchHit {
  type: SearchType
  id: string
  key: string
  projectId: string | null
  title: string
  titleMarked: string
  snippet: string
  rank: number
  status: string | null
  date: string
  parentId: string | null
}

export interface SearchInput {
  q: string
  project?: string[] | undefined
  type?: SearchType[] | undefined
  status?: string[] | undefined
  from?: string | undefined
  to?: string | undefined
  sort?: 'relevance' | 'recent' | undefined
  limit?: number | undefined
  offset?: number | undefined
}

export interface SearchResult {
  items: SearchHit[]
  total: number
  counts: Record<string, number>
}

/** Türkçe noktasız/noktalı i: dizin ve sorgu aynı biçime indirilir (tetikleyiciler SQL'de aynısını yapar). */
export const foldTr = (s: string): string => s.replace(/ı/g, 'i').replace(/İ/g, 'I')

/** `Merhaba, "dünya" OR x*` -> `"merhaba" "dünya" "or" "x"*` (AND, son sözcük önek). */
export function toMatchQuery(q: string): string | null {
  const tokens = foldTr(q.normalize('NFC')).match(/[\p{L}\p{N}]+/gu)?.slice(0, 8)
  if (!tokens?.length) return null
  return tokens.map((t, i) => `"${t}"${i === tokens.length - 1 ? '*' : ''}`).join(' ')
}

/** Tür tanımı: `from` birincil tablo `t` (+ birleşimler); sütun ifadeleri bu takma adlarla yazılır. */
interface Def {
  from: string
  key: string
  project: string
  visibility?: string
  title: string
  body: string
  status: string | null
  date: string
  /** FTS başlık sütunu görünen başlıkla aynı mı (vurgu başlığa uygulanır). */
  ftsTitle: boolean
  parent: string | null
  archived?: string
  /** Müşteri görünümünde ek koşul (iğne: soru da müşteriye açık olmalı). */
  customerExtra?: string
}

const vBody = (table: string, id: string, ver: string, col: string): string => `(SELECT ${col} FROM ${table} WHERE ${id} = t.id AND n = t.${ver})`
const REC = (table: string, body: string, status: string | null = 'status'): Def => ({
  from: `${table} t`,
  key: 't.key',
  project: 't.project_id',
  visibility: 't.visibility',
  title: 't.title',
  body,
  status: status ? `t.${status}` : null,
  date: 't.updated_at',
  ftsTitle: true,
  parent: null,
  archived: 't.archived_at IS NULL',
})

const DEFS: Record<SearchType, Def> = {
  issue: REC('issue', 't.body'),
  question: REC('question', 't.body'),
  decision: REC('decision', 't.context'),
  spec: REC('spec', vBody('spec_version', 'spec_id', 'current_version', 'body')),
  document: REC('document', vBody('document_version', 'document_id', 'current_version', 'search_text')),
  diagram: REC('diagram', vBody('diagram_version', 'diagram_id', 'current_version', 'search_text'), null),
  chat: {
    from: 'chat_message t JOIN chat_channel c ON c.id = t.channel_id',
    key: "CASE WHEN c.kind IN ('project', 'record') THEN (SELECT code FROM project WHERE id = c.project_id) ELSE 'DM' END",
    project: 'c.project_id',
    title: "t.author || ' · ' || CASE WHEN c.kind IN ('project', 'record') THEN (SELECT code FROM project WHERE id = c.project_id) ELSE 'DM' END",
    body: 't.body',
    status: null,
    date: 't.created_at',
    ftsTitle: false,
    parent: 'c.id',
  },
  pin: {
    from: 'diagram_pin t JOIN diagram d ON d.id = t.diagram_id JOIN question qq ON qq.id = t.question_id',
    key: 'd.key',
    project: 'd.project_id',
    visibility: 'd.visibility',
    title: 'qq.title',
    body: 'qq.body',
    status: 'qq.status',
    date: 't.at',
    ftsTitle: true,
    parent: 'd.id',
    archived: 'd.archived_at IS NULL',
    customerExtra: "qq.visibility = 'customer'",
  },
}

interface Row {
  id: string
  key: string
  project_id: string | null
  title: string
  status: string | null
  date: string
  parent: string | null
  rank: number
}

export class SearchService {
  constructor(
    private readonly db: Db,
    private readonly repo: WorkRepo,
  ) {}

  /** Bu kimlik bu türü hiç görebilir mi (sohbet: yalnız CEO tam görünümü ve ajan). */
  private typeAllowed(p: Principal, type: SearchType): boolean {
    if (type !== 'chat') return true
    if (p.kind === 'ceo') return !p.customerView
    return p.kind === 'agent'
  }

  private where(p: Principal, scope: Scope, type: SearchType, d: Def, f: { match: string; projects: string[] | undefined; status: string[] | undefined; from: string | undefined; to: string | undefined }): { sql: string; params: unknown[] } | null {
    const w = scope.where({ project: d.project, ...(d.visibility ? { visibility: d.visibility } : {}) })
    const parts = [w.sql, 'search_fts MATCH ?']
    const params: unknown[] = [...w.params, f.match]
    if (d.archived) parts.push(d.archived)
    if (type === 'chat' && p.kind === 'agent') {
      // ajan: token projelerinin kanalları (kapsam) YA DA yalnız kendi DM'i; başkasının DM'i asla
      parts[0] = `((c.kind = 'project' AND ${w.sql}) OR (c.kind = 'dm' AND c.agent_id = ?))`
      params.splice(w.params.length, 0, p.agentId)
    }
    if (scope.customer && d.customerExtra) parts.push(d.customerExtra)
    if (f.projects) {
      parts.push(f.projects.length ? `${d.project} IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.status?.length) {
      if (!d.status) return null // durumu olmayan tür bu süzgeçle elenir
      parts.push(`${d.status} IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    if (f.from) {
      parts.push(`substr(${d.date}, 1, 10) >= ?`)
      params.push(f.from)
    }
    if (f.to) {
      parts.push(`substr(${d.date}, 1, 10) <= ?`)
      params.push(f.to)
    }
    return { sql: parts.join(' AND '), params }
  }

  search(p: Principal, q: SearchInput): SearchResult {
    const match = toMatchQuery(q.q)
    const counts: Record<string, number> = Object.fromEntries(SEARCH_TYPES.map((t) => [t, 0]))
    if (!match) return { items: [], total: 0, counts }
    const scope = Scope.of(p)
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 50)
    const offset = Math.min(Math.max(q.offset ?? 0, 0), 500)
    const projects = q.project ? this.repo.projectIdsByRefs(scope, q.project) : undefined
    const selected = new Set(q.type?.length ? q.type : SEARCH_TYPES)
    const recent = q.sort === 'recent'
    const filters = { match, projects, status: q.status, from: q.from, to: q.to }
    const rows: Array<Row & { type: SearchType }> = []
    for (const type of SEARCH_TYPES) {
      if (!this.typeAllowed(p, type)) continue
      const d = DEFS[type]
      const w = this.where(p, scope, type, d, filters)
      if (!w) continue
      const from = `FROM search_fts JOIN search_doc sd ON sd.id = search_fts.rowid AND sd.type = '${type}' JOIN ${d.from.replace(/^(\w+) t/, '$1 t ON t.id = sd.record_id')} WHERE ${w.sql}`
      counts[type] = (this.db.prepare(`SELECT COUNT(*) AS c ${from}`).get(...w.params) as { c: number }).c
      if (!selected.has(type) || counts[type] === 0) continue
      const order = recent ? `${d.date} DESC, rank` : `ROUND(rank, 1), ${d.date} DESC`
      const got = this.db
        .prepare(`SELECT t.id AS id, ${d.key} AS key, ${d.project} AS project_id, ${d.title} AS title, ${d.status ?? 'NULL'} AS status, ${d.date} AS date, ${d.parent ?? 'NULL'} AS parent, bm25(search_fts, 4.0, 1.0) AS rank ${from} ORDER BY ${order} LIMIT ?`)
        .all(...w.params, offset + limit) as Row[]
      for (const r of got) rows.push({ ...r, type })
    }
    const total = SEARCH_TYPES.filter((t) => selected.has(t)).reduce((n, t) => n + (counts[t] ?? 0), 0)
    rows.sort(recent ? (a, b) => b.date.localeCompare(a.date) || a.rank - b.rank : (a, b) => Math.round(a.rank * 10) - Math.round(b.rank * 10) || b.date.localeCompare(a.date))
    const terms = queryTerms(q.q)
    const items = rows.slice(offset, offset + limit).map((r): SearchHit => {
      const d = DEFS[r.type]
      const body = (this.db.prepare(`SELECT ${d.body} AS b FROM ${d.from} WHERE t.id = ?`).get(r.id) as { b: string | null } | undefined)?.b ?? ''
      return {
        type: r.type,
        id: r.id,
        key: r.key,
        projectId: r.project_id,
        title: r.title,
        titleMarked: d.ftsTitle ? markText(r.title, terms) : r.title,
        snippet: makeSnippet(body, terms),
        rank: r.rank,
        status: r.status,
        date: r.date,
        parentId: r.parent,
      }
    })
    return { items, total, counts }
  }
}
