import { z, Ulid } from './common.js'
import { DocKind } from './documents.js'

// WP-5: belge şablonları, geri bağlantılar ve sunucuda dot çizimi (belge editörü). Ana belge sözleşmesine dokunmaz.

export const DocTemplate = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    kind: DocKind,
    description: z.string(),
    title: z.string(),
    body: z.string(),
  })
  .openapi('DocTemplate')
export const DocTemplateList = z.array(DocTemplate).openapi('DocTemplateList')

export const Backlink = z
  .strictObject({
    id: Ulid,
    key: z.string(),
    title: z.string(),
    kind: DocKind,
    projectId: Ulid,
    /** Kaynak belgedeki bağ metni (`[[hedef|etiket]]`). */
    label: z.string(),
    /** Kaynak belge arşivli bir projedeyse true (yalnız CEO yanıtında; ajan ve müşteri için bağ hiç dönmez). */
    archived: z.boolean().optional(),
  })
  .openapi('Backlink')
export const BacklinkList = z.array(Backlink).openapi('BacklinkList')

/** CB-7: `GET /documents/{id}/links`. `target` = `normLink` ile normalleştirilmiş hedef (web aynı normLink ile eşler). */
export const DocLink = z
  .strictObject({
    target: z.string(),
    kind: z.enum(['doc', 'issue', 'spec']),
    id: z.string(),
    key: z.string(),
    title: z.string(),
  })
  .openapi('DocLink')
export const DocLinkList = z.strictObject({ items: z.array(DocLink) }).openapi('DocLinkList')

export const DOT_SRC_MAX = 8000
export const RenderDotInput = z.strictObject({ source: z.string().min(1).max(DOT_SRC_MAX) }).openapi('RenderDotInput')
/** `svg`: sunucuda süzülmüş SVG metni (betik yok). İstemci onu `<img>` ile gösterir. */
export const RenderDotResponse = z.strictObject({ svg: z.string() }).openapi('RenderDotResponse')
