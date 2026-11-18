import { z, Ulid } from './common.js'
import { ProjectFilter, CsvList } from './pagination.js'

// B3 arama (spec-0003 §5): FTS5; görünürlük ve proje kapsamı sorgu anında uygulanır.

export const SearchType = z.enum(['issue', 'question', 'decision', 'spec', 'document', 'diagram'])
export const SEARCH_QUERY_MAX = 200

export const SearchQuery = z
  .strictObject({
    q: z.string().trim().min(1).max(SEARCH_QUERY_MAX),
    project: ProjectFilter.optional(),
    type: CsvList.pipe(z.array(SearchType)).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .openapi('SearchQuery')

export const SearchHit = z
  .strictObject({
    type: SearchType,
    id: Ulid,
    key: z.string(),
    projectId: Ulid,
    title: z.string(),
    /** Düz metin; eşleşen sözcükler `[[` `]]` ile işaretli (HTML değildir, metin olarak gösterilir). */
    snippet: z.string(),
    rank: z.number(),
  })
  .openapi('SearchHit')
export const SearchResponse = z.strictObject({ items: z.array(SearchHit), total: z.number().int().min(0) }).openapi('SearchResponse')
