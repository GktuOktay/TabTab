import { z, Ulid, IsoDateTime, RowVersion, Visibility, Title, Actor, LIMITS } from './common.js'
import { PageQuery, ProjectFilter, CsvList, pageOf } from './pagination.js'
import { BodyHash } from './specs.js'

// B3 belge sürümleri (spec-0003 §4-§7). Gövde sürümde durur; süzme sunucuda yazarken yapılır (§6).

export const DocKind = z.enum(['belge', 'mimari', 'adr', 'plan', 'rapor', 'diger', 'musteri_plani', 'teknik_plan'])
export const DocStatus = z.enum(['draft', 'published'])
export const DocFormat = z.enum(['markdown', 'tiptap'])
export const SyncState = z.enum(['none', 'clean', 'conflict'])
export const VersionSource = z.enum(['ui', 'agent', 'repo', 'import', 'proposal'])

/** Belge gövdesi üst sınırı: spec gövdesi ile aynı (karakter). */
export const DOC_BODY_MAX = LIMITS.specBody
const DocBody = z.string().max(DOC_BODY_MAX)
const Summary = z.string().trim().max(300)
const SourcePath = z.string().trim().min(1).max(500)
const SourceSha = z.string().regex(/^[0-9a-f]{40,64}$/)

export const DocumentSummary = z
  .strictObject({
    id: Ulid,
    key: z.string(),
    title: z.string(),
    projectId: Ulid,
    visibility: Visibility,
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
    rowVersion: RowVersion,
    status: DocStatus,
    kind: DocKind,
    book: z.string(),
    parentId: Ulid.nullable(),
    format: DocFormat,
    versionN: z.number().int().min(1),
    sourcePath: z.string().nullable(),
    syncState: SyncState,
    pendingProposals: z.number().int().min(0),
  })
  .openapi('DocumentSummary')

export const Document = DocumentSummary.extend({
  body: z.string(),
  bodyHash: BodyHash,
  /** Giriş süzmeden geçerken değişti mi (yalnız yazma yanıtlarında true olabilir). */
  sanitized: z.boolean().optional(),
}).openapi('Document')

export const CreateDocumentInput = z
  .strictObject({
    projectId: z.string().min(1).max(64),
    title: Title,
    body: DocBody.default(''),
    kind: DocKind.default('belge'),
    status: DocStatus.optional(),
    book: z.string().trim().max(120).default(''),
    parentId: Ulid.nullable().optional(),
    format: DocFormat.default('markdown'),
    visibility: Visibility.optional(),
    summary: Summary.optional(),
  })
  .openapi('CreateDocumentInput')

export const DocumentPatch = z
  .strictObject({
    title: Title.optional(),
    kind: DocKind.optional(),
    status: DocStatus.optional(),
    book: z.string().trim().max(120).optional(),
    visibility: Visibility.optional(),
    parentId: Ulid.nullable().optional(),
    body: DocBody.optional(),
    summary: Summary.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('DocumentPatch')

export const ListDocumentsQuery = PageQuery.extend({
  project: ProjectFilter.optional(),
  'f.kind': CsvList.pipe(z.array(DocKind)).optional(),
  'f.status': CsvList.pipe(z.array(DocStatus)).optional(),
}).openapi('ListDocumentsQuery')
export const DocumentPage = pageOf(DocumentSummary).openapi('DocumentPage')

export const DocumentVersionSummary = z
  .strictObject({ n: z.number().int().min(1), format: DocFormat, bodyHash: BodyHash, summary: z.string(), author: Actor, source: VersionSource, createdAt: IsoDateTime })
  .openapi('DocumentVersionSummary')
export const DocumentVersion = DocumentVersionSummary.extend({ body: z.string() }).openapi('DocumentVersion')
export const DocumentVersionList = z.array(DocumentVersionSummary).openapi('DocumentVersionList')

export const DiffLine = z.strictObject({ op: z.enum(['eq', 'add', 'del']), text: z.string() })
export const DocumentDiff = z.strictObject({ from: z.number().int().nullable(), to: z.number().int(), lines: z.array(DiffLine), added: z.number().int(), removed: z.number().int() }).openapi('DocumentDiff')
export const DiffQuery = z.strictObject({ from: z.coerce.number().int().min(1).optional(), to: z.coerce.number().int().min(1).optional() })

/* ---------- öneri (ajan) ve repo çakışması ---------- */

export const ProposalStatus = z.enum(['pending', 'accepted', 'rejected'])
export const Proposal = z
  .strictObject({
    id: Ulid,
    recordType: z.enum(['document', 'diagram']),
    recordId: Ulid,
    baseVersion: z.number().int().min(1),
    summary: z.string(),
    status: ProposalStatus,
    source: z.enum(['agent', 'repo']),
    by: Actor,
    at: IsoDateTime,
    decidedAt: IsoDateTime.nullable(),
    decidedVersion: z.number().int().nullable(),
    /** Ajanın yazdığı metin istemcide veri olarak gösterilir. */
    body: z.string().optional(),
    /** Önerinin dayandığı sürüm artık güncel değil. */
    stale: z.boolean(),
  })
  .openapi('Proposal')
export const ProposalList = z.array(Proposal).openapi('ProposalList')
export const CreateProposalInput = z.strictObject({ body: z.string().min(1).max(DOC_BODY_MAX), summary: Summary.default('') }).openapi('CreateProposalInput')
export const DecideProposalInput = z.strictObject({ note: z.string().trim().max(500).optional() }).openapi('DecideProposalInput')

export const SyncItem = z.strictObject({
  sourcePath: SourcePath,
  sourceSha: SourceSha,
  title: Title,
  body: DocBody,
  kind: DocKind.optional(),
  book: z.string().trim().max(120).optional(),
})
export const SyncDocumentsInput = z.strictObject({ projectId: z.string().min(1).max(64), items: z.array(SyncItem).min(1).max(500) }).openapi('SyncDocumentsInput')
export const SyncOutcome = z.enum(['created', 'updated', 'unchanged', 'conflict'])
export const SyncDocumentsResponse = z
  .strictObject({
    results: z.array(z.strictObject({ sourcePath: z.string(), outcome: SyncOutcome, documentId: Ulid, proposalId: Ulid.nullable() })),
    counts: z.strictObject({ created: z.number().int(), updated: z.number().int(), unchanged: z.number().int(), conflict: z.number().int() }),
  })
  .openapi('SyncDocumentsResponse')

export const DocumentComment = z.strictObject({ id: Ulid, documentId: Ulid, author: z.string(), text: z.string(), at: IsoDateTime, visibility: Visibility }).openapi('DocumentComment')
export const DocumentCommentList = z.array(DocumentComment).openapi('DocumentCommentList')
export const CreateDocumentCommentInput = z.strictObject({ text: z.string().trim().min(1).max(LIMITS.text.max) }).openapi('CreateDocumentCommentInput')
