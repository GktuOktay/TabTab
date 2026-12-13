import { z, Ulid } from './common.js'
import { ProjectFilter, CsvList } from './pagination.js'

// B3 arama (spec-0003 §5): FTS5; görünürlük ve proje kapsamı sorgu anında uygulanır.
// Genel arama (0900): sohbet mesajı (`chat`) ve diyagram iğnesi (`pin`) eklendi; süzgeçler (status, from, to), sıralama ve sayfalama
// katkısaldır: yeni alanların hepsi isteğe bağlıdır, eski istemciler değişmeden çalışır.

export const SearchType = z.enum(['issue', 'question', 'decision', 'spec', 'document', 'diagram', 'chat', 'pin'])
export const SEARCH_QUERY_MAX = 200
const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const SearchQuery = z
  .strictObject({
    q: z.string().trim().min(1).max(SEARCH_QUERY_MAX),
    project: ProjectFilter.optional(),
    type: CsvList.pipe(z.array(SearchType)).optional(),
    /** Durum süzgeci (virgüllü); durumu olmayan türler (diyagram, sohbet) bu süzgeçle elenir. */
    status: CsvList.pipe(z.array(z.string().regex(/^[a-z_]{1,30}$/))).optional(),
    /** Tarih aralığı (YYYY-MM-DD, uçlar dahil): kaydın son değişiklik (sohbette gönderim) günü. */
    from: IsoDay.optional(),
    to: IsoDay.optional(),
    sort: z.enum(['relevance', 'recent']).default('relevance'),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).max(500).default(0),
  })
  .openapi('SearchQuery')

export const SearchHit = z
  .strictObject({
    type: SearchType,
    id: Ulid,
    key: z.string(),
    /** Sohbet doğrudan (DM) kanalındaysa proje yoktur. */
    projectId: Ulid.nullable(),
    title: z.string(),
    /** Başlığın aynısı; eşleşen sözcükler `[[` `]]` ile işaretli (özgün metin üzerinde, ı/İ korunur). */
    titleMarked: z.string(),
    /** Düz metin; eşleşen sözcükler `[[` `]]` ile işaretli (HTML değildir, metin olarak gösterilir). */
    snippet: z.string(),
    rank: z.number(),
    status: z.string().nullable(),
    /** Son değişiklik (sohbette gönderim) zamanı. */
    date: z.string(),
    /** Sohbette kanal, iğnede diyagram kimliği; sayfaya gitmek için. */
    parentId: z.string().nullable(),
  })
  .openapi('SearchHit')
export const SearchResponse = z
  .strictObject({
    items: z.array(SearchHit),
    /** Seçili türlerdeki toplam eşleşme; `capped` ise aday sayısıdır (alt sınır). */
    total: z.number().int().min(0),
    /** Tür süzgeci hariç diğer süzgeçlerle her türün eşleşme sayısı (sekme sayıları); tür başına en çok 2000'de durur. */
    counts: z.record(z.string(), z.number().int().min(0)),
    /** SEÇİLİ türlerden en az biri sınırı aştı: o türde yalnız en yeni eşleşmeler sıralandı, sayısı sınırda durdu (spec-0018 K-5). */
    capped: z.boolean(),
    /** Eşleşmesi kesilen TÜM türler (seçili olsun olmasın): sekme sayısı bu türlerde alt sınırdır. */
    cappedTypes: z.array(SearchType),
  })
  .openapi('SearchResponse')
