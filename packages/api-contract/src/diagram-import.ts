import { z, Title, Visibility } from './common.js'

// WP-19 (F-59): draw.io (.drawio / mxfile) içe aktarma. Yalnız gönderilen metin işlenir; DTD/varlık (entity) yok; sıkıştırılmış
// (`<diagram>` içinde deflate+base64) gövde de açılır. Sınırlar: metin 900 KB, açılmış XML 4 MB.
export const DRAWIO_LIMITS = { xml: 900_000, inflated: 4_000_000 } as const

export const DrawioImportInput = z
  .strictObject({ projectId: z.string().min(1).max(64), xml: z.string().min(1).max(DRAWIO_LIMITS.xml), title: Title.optional(), visibility: Visibility.optional() })
  .openapi('DrawioImportInput')
