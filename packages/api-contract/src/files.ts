import { z, Ulid, IsoDateTime, Visibility } from './common.js'

// B3 dosya deposu (spec-0003 §5). İçerik adresli: `sha256`. Tür sunucuda içerikten (sihirli bayt) belirlenir.

export const FILE_LIMITS = { logo: 1024 * 1024, attachment: 10 * 1024 * 1024 } as const
export const FileKind = z.enum(['logo', 'attachment'])
export const ALLOWED_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'image/svg+xml'] as const
export const LOGO_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const

export const FileMeta = z
  .strictObject({
    id: Ulid,
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    name: z.string(),
    mime: z.enum(ALLOWED_MIME),
    size: z.number().int().min(1),
    kind: FileKind,
    projectId: Ulid.nullable(),
    visibility: Visibility,
    createdAt: IsoDateTime,
    /** `/api/v1/files/<sha256>` */
    url: z.string(),
    /** SVG süzmesi içeriği değiştirdi mi. */
    sanitized: z.boolean(),
  })
  .openapi('FileMeta')

/** multipart alanları (OpenAPI belgesi için): `file` ikili, diğerleri metin. */
export const UploadFileForm = z
  .object({ file: z.string().openapi({ type: 'string', format: 'binary' }), projectId: z.string().optional(), kind: FileKind.optional(), visibility: Visibility.optional() })
  .openapi('UploadFileForm')
export const LogoForm = z.object({ file: z.string().openapi({ type: 'string', format: 'binary' }) }).openapi('LogoForm')
export const LogoResponse = z.strictObject({ logo: z.string(), file: FileMeta }).openapi('LogoResponse')
