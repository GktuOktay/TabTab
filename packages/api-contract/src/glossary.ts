import { z, Ulid, IsoDateTime } from './common.js'

// WP-19 (F-85): proje sözlüğü. Terim, tanım, takma adlar ve bağlantılar; belgelerde terimler vurgulanır (ipucu). Metinler düz metindir.

export const GLOSSARY_LIMITS = { term: 80, definition: 1000, aliases: 10, links: 5, linkLabel: 80, href: 300 } as const

/** Bağlantı: uygulama içi yol (`/belgeler/...`) ya da http(s) adresi. `javascript:` vb. kabul edilmez. */
const Href = z
  .string()
  .max(GLOSSARY_LIMITS.href)
  .regex(/^(\/(?!\/)[^\s]*|https?:\/\/[^\s]+)$/)

const Term = z.string().trim().min(1).max(GLOSSARY_LIMITS.term)
export const GlossaryLink = z.strictObject({ label: z.string().trim().min(1).max(GLOSSARY_LIMITS.linkLabel), href: Href }).openapi('GlossaryLink')

export const GlossaryTerm = z
  .strictObject({
    id: Ulid,
    projectId: Ulid,
    term: z.string(),
    definition: z.string(),
    aliases: z.array(z.string()),
    links: z.array(GlossaryLink),
    createdBy: z.string(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .openapi('GlossaryTerm')

export const GlossaryTermList = z.strictObject({ items: z.array(GlossaryTerm) }).openapi('GlossaryTermList')

export const CreateGlossaryTermInput = z
  .strictObject({
    projectId: z.string().min(1).max(64),
    term: Term,
    definition: z.string().trim().min(1).max(GLOSSARY_LIMITS.definition),
    aliases: z.array(Term).max(GLOSSARY_LIMITS.aliases).default([]),
    links: z.array(GlossaryLink).max(GLOSSARY_LIMITS.links).default([]),
  })
  .openapi('CreateGlossaryTermInput')

export const GlossaryTermPatch = z
  .strictObject({
    term: Term.optional(),
    definition: z.string().trim().min(1).max(GLOSSARY_LIMITS.definition).optional(),
    aliases: z.array(Term).max(GLOSSARY_LIMITS.aliases).optional(),
    links: z.array(GlossaryLink).max(GLOSSARY_LIMITS.links).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('GlossaryTermPatch')

export const ListGlossaryQuery = z.strictObject({
  project: z.string().min(1).max(64).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(300),
})
