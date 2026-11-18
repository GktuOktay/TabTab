import type { Principal } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { placeholders } from '../core/rowops.js'
import { Scope } from '../core/scope.js'
import type { WorkRepo } from '../work/repo.js'

// FTS5 arama (spec-0003 S-7). Dizin yalnız (başlık, gövde) tutar; görünürlük ve proje kapsamı HER sorguda kaynak tablodan
// `Scope` ile uygulanır (varsayılan-red): müşteri görünümü iç kaydı hiç görmez, ajan yalnız token projelerini görür.
// Kullanıcı sorgusu FTS operatörü olarak yorumlanmaz: yalnız harf/rakam sözcükleri, tırnaklı, son sözcük önek.

export type SearchType = 'issue' | 'question' | 'decision' | 'spec' | 'document' | 'diagram'
export const SEARCH_TYPES: readonly SearchType[] = ['issue', 'question', 'decision', 'spec', 'document', 'diagram']
const TABLE: Record<SearchType, string> = { issue: 'issue', question: 'question', decision: 'decision', spec: 'spec', document: 'document', diagram: 'diagram' }

export interface SearchHit {
  type: SearchType
  id: string
  key: string
  projectId: string
  title: string
  snippet: string
  rank: number
}

/** Türkçe noktasız/noktalı i: dizin ve sorgu aynı biçime indirilir (tetikleyiciler SQL'de aynısını yapar). */
export const foldTr = (s: string): string => s.replace(/ı/g, 'i').replace(/İ/g, 'I')

/** `Merhaba, "dünya" OR x*` -> `"merhaba" "dünya" "or" "x"*` (AND, son sözcük önek). */
export function toMatchQuery(q: string): string | null {
  const tokens = foldTr(q.normalize('NFC')).match(/[\p{L}\p{N}]+/gu)?.slice(0, 8)
  if (!tokens?.length) return null
  return tokens.map((t, i) => `"${t}"${i === tokens.length - 1 ? '*' : ''}`).join(' ')
}

export class SearchService {
  constructor(
    private readonly db: Db,
    private readonly repo: WorkRepo,
  ) {}

  search(p: Principal, q: { q: string; project?: string[] | undefined; type?: SearchType[] | undefined; limit?: number | undefined }): { items: SearchHit[]; total: number } {
    const match = toMatchQuery(q.q)
    if (!match) return { items: [], total: 0 }
    const scope = Scope.of(p)
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 50)
    const projects = q.project ? this.repo.projectIdsByRefs(scope, q.project) : undefined
    const types = q.type?.length ? q.type : SEARCH_TYPES
    const hits: SearchHit[] = []
    let total = 0
    for (const type of types) {
      const w = scope.where({ project: 't.project_id', visibility: 't.visibility' })
      const where = [w.sql, 't.archived_at IS NULL', 'search_fts MATCH ?']
      const params: unknown[] = [...w.params, match]
      if (projects) {
        where.push(projects.length ? `t.project_id IN (${placeholders(projects.length)})` : '0 = 1')
        params.push(...projects)
      }
      const from = `FROM search_fts JOIN search_doc sd ON sd.id = search_fts.rowid AND sd.type = '${type}' JOIN ${TABLE[type]} t ON t.id = sd.record_id WHERE ${where.join(' AND ')}`
      const rows = this.db
        .prepare(`SELECT t.id, t.key, t.project_id, t.title, snippet(search_fts, -1, '[[', ']]', '…', 12) AS snip, bm25(search_fts, 4.0, 1.0) AS rank ${from} ORDER BY rank LIMIT ?`)
        .all(...params, limit) as Array<{ id: string; key: string; project_id: string; title: string; snip: string; rank: number }>
      total += (this.db.prepare(`SELECT COUNT(*) AS c ${from}`).get(...params) as { c: number }).c
      for (const r of rows) hits.push({ type, id: r.id, key: r.key, projectId: r.project_id, title: r.title, snippet: r.snip, rank: r.rank })
    }
    hits.sort((a, b) => a.rank - b.rank)
    return { items: hits.slice(0, limit), total }
  }
}
