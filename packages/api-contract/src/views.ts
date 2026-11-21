import { z, Ulid } from './common.js'

// WP-15: sunucuda kayıtlı görünümler (yalnız CEO). `GET /views`, `POST /views`, `DELETE /views/{id}`.
// `query`: liste sayfasının query string'i (süzgeç, sıralama, gruplama); liste yolu `list` ile ayrıca tutulur.

export const SAVED_VIEW_LISTS = ['isler', 'sorular', 'kararlar', 'isterler', 'teslimler', 'riskler'] as const
export const SavedViewList = z.enum(SAVED_VIEW_LISTS).openapi('SavedViewList')

/** Yalnız query string biçimi (baştaki `?` isteğe bağlı; `#` ve boşluk yok). */
const QueryString = z
  .string()
  .max(2000)
  .regex(/^\??[^\s#]*$/, 'Geçersiz süzgeç')

export const SavedViewInput = z
  .strictObject({
    list: SavedViewList,
    label: z.string().trim().min(1).max(60),
    query: QueryString,
  })
  .openapi('SavedViewInput')

export const SavedView = z
  .strictObject({
    id: Ulid,
    list: SavedViewList,
    label: z.string(),
    query: z.string(),
    createdAt: z.string(),
  })
  .openapi('SavedView')

export const ListSavedViewsQuery = z.strictObject({ list: SavedViewList.optional() }).openapi('ListSavedViewsQuery')

export const SavedViewPage = z.strictObject({ items: z.array(SavedView) }).openapi('SavedViewPage')

/** Liste başına en çok kayıtlı görünüm sayısı (sunucu sınırı). */
export const SAVED_VIEW_LIMIT_PER_LIST = 50

/** CEO'nun arayüz tercihleri (sunucuda; tarayıcı depolaması yedek). Şimdilik tek anahtar: İşler'de son seçilen görünüm. */
export const UI_PREF_KEYS = ['issues_view'] as const
export const UiPrefKey = z.enum(UI_PREF_KEYS).openapi('UiPrefKey')
export const UiPrefInput = z.strictObject({ value: z.string().max(4000) }).openapi('UiPrefInput')
export const UiPrefs = z.strictObject({ issues_view: z.string().nullable() }).openapi('UiPrefs')
