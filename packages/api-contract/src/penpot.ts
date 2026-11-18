import { z, Ulid, IsoDateTime } from './common.js'

// Penpot bağlantı türü (WP-9; F-8, F-36, F-57, F-60, F-67, F-81). Bir kayda (iş, belge, diyagram düğümü, sohbet mesajı, soru/seçenek)
// Penpot dosya/ekran adresi bağlanır; sunucu adresi yapılandırılmış Penpot ile doğrular, üst veriyi ve küçük resmi kendi origin'inden sunar.

export const PenpotRecordType = z.enum(['issue', 'document', 'diagram', 'chat_message', 'question'])

/** `node:<id>` (diyagram düğümü) ya da `option:<id>` (soru seçeneği); kaydın kendisine bağlanırsa yok. */
export const PenpotAnchor = z.string().regex(/^(node|option):[A-Za-z0-9_-]{1,64}$/)

export const PenpotLinkMeta = z
  .strictObject({
    /** `ok`: üst veri alındı; `unavailable`: Penpot'a ulaşılamadı/izin yok (bağlantı yine de çalışır). */
    status: z.enum(['ok', 'unavailable']),
    fileName: z.string().nullable(),
    pageName: z.string().nullable(),
    boardName: z.string().nullable(),
    hasThumbnail: z.boolean(),
    fetchedAt: IsoDateTime.nullable(),
    /** Önbellek eski ve yenilenemedi. */
    stale: z.boolean(),
  })
  .openapi('PenpotLinkMeta')

export const PenpotLink = z
  .strictObject({
    id: Ulid,
    recordType: PenpotRecordType,
    recordId: z.string().min(1).max(64),
    anchor: PenpotAnchor.nullable(),
    projectId: Ulid.nullable(),
    /** Sunucunun normalleştirdiği adres (yalnız yapılandırılmış Penpot origin'i). */
    url: z.string().max(1000),
    fileId: z.string(),
    pageId: z.string().nullable(),
    boardId: z.string().nullable(),
    createdBy: z.string(),
    createdAt: IsoDateTime,
    meta: PenpotLinkMeta,
    /** Küçük resim yolu (aynı origin); küçük resim yoksa `null`. */
    thumbnailUrl: z.string().nullable(),
  })
  .openapi('PenpotLink')

export const PenpotLinkList = z.strictObject({ items: z.array(PenpotLink) }).openapi('PenpotLinkList')

export const AddPenpotLinkInput = z
  .strictObject({
    recordType: PenpotRecordType,
    recordId: z.string().min(1).max(64),
    anchor: PenpotAnchor.optional(),
    url: z.string().trim().min(10).max(1000),
  })
  .openapi('AddPenpotLinkInput')

export const ListPenpotLinksQuery = z.strictObject({
  recordType: PenpotRecordType.optional(),
  recordId: z.string().min(1).max(64).optional(),
  project: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
})

/** Yapılandırma durumu (belirteç ASLA dönmez). */
export const PenpotConfig = z
  .strictObject({
    configured: z.boolean(),
    baseUrl: z.string().nullable(),
    /** Sunucu tarafı erişim belirteci tanımlı mı (değer asla dönmez). */
    tokenConfigured: z.boolean(),
  })
  .openapi('PenpotConfig')
