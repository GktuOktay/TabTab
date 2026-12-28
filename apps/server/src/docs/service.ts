import { namedScopeAsync } from '../work/named-scope.js'
import type { z } from 'zod'
import type { ComposeImportInput, CreateDiagramFromTemplateInput, CreateDiagramInput, CreateDocumentInput, DiagramBody, DiagramPatch, DocumentPatch, SyncDocumentsInput } from '@tabtab/api-contract'
import { canonicalJson, findHidden, hashBody, type Principal, type Visibility } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { notFound, ruleViolation, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { isProjectArchivedAsync, Scope } from '../core/scope.js'
import type { AsyncTx, Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { ContentError, markdownPlainText, sanitizeMarkdown, sanitizeTiptap } from '../content/sanitize.js'
import { diffLines } from '../specs/diff.js'
import { actorLabel, auditDiff, mustProjectAsync } from '../work/common.js'
import type { ProjectRow } from '../work/rows.js'
import { extractWikiLinkRefs, normLink } from './links.js'
import { DOC_TEMPLATES } from './templates.js'
import { composeToTopology } from './compose-import.js'
import { DIAGRAM_TEMPLATES } from './topology-templates.js'
import { drawioToDiagram } from './drawio-import.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
import type { WorkRepo } from '../work/repo.js'
import type { QuestionRepo } from '../questions/repo.js'
import { DocsRepo, type CommentRow, type DiagramRow, type DocumentRow, type Kind, type PinRow, type ProposalRow, type VersionRow } from './repo.js'

// Belge ve diyagram servisi (spec-0003 S-1..S-4). Gövde sürümde durur ve değişmezdir; satır `version` (ETag) üst veriyle
// birlikte artar. Ajan var olan kaydı doğrudan yazamaz: öneri açar; kabul/ret yalnız CEO (route yetkisi `acceptProposal`).
// Süzme yazarken uygulanır (`content/sanitize.ts`). Hiçbir denetim satırı gövde taşımaz (yalnız özet, boyut, hash).

const MAX_PENDING_PER_AGENT = 10

type BodyFormat = 'markdown' | 'tiptap'
export type DocBodyIn = { body: string; searchText: string; changed: boolean }
type DiagramBodyT = z.infer<typeof DiagramBody>

export interface DocumentView {
  id: string
  key: string
  title: string
  projectId: string
  visibility: Visibility
  createdAt: string
  updatedAt: string
  rowVersion: number
  status: 'draft' | 'published'
  kind: DocumentRow['kind']
  book: string
  parentId: string | null
  format: BodyFormat
  versionN: number
  sourcePath: string | null
  syncState: 'none' | 'clean' | 'conflict'
  pendingProposals: number
}

export interface ProposalView {
  id: string
  recordType: Kind
  recordId: string
  baseVersion: number
  summary: string
  status: 'pending' | 'accepted' | 'rejected'
  source: 'agent' | 'repo'
  by: string
  at: string
  decidedAt: string | null
  decidedVersion: number | null
  body?: string
  stale: boolean
}

export interface SyncItemIn {
  sourcePath: string
  sourceSha: string
  title: string
  body: string
  kind?: DocumentRow['kind'] | undefined
  book?: string | undefined
  format?: BodyFormat | undefined
  /** İçe aktarma: eski sürümler (eskiden yeniye); yalnız belge ilk oluşurken yazılır, son sürüm `body`'dir. */
  history?: Array<{ body: string; author: string; at?: string | undefined; summary?: string | undefined }> | undefined
}

export type SyncOutcome = 'created' | 'updated' | 'unchanged' | 'conflict'
export interface SyncResult {
  sourcePath: string
  outcome: SyncOutcome
  documentId: string
  proposalId: string | null
}

const noHidden = (path: string, text: string): void => {
  const hit = findHidden(text).find((h) => h.kind !== 'html')
  if (hit) throw new AppError(422, 'hidden_characters', 'Hidden characters', 'Hidden or bidirectional control characters are not allowed.', { errors: [{ path, message: hit.kind }] })
}

/** Biçime göre süzer; FTS metnini üretir. */
export function prepareBody(format: BodyFormat, raw: string): DocBodyIn {
  try {
    if (format === 'tiptap') {
      const t = sanitizeTiptap(raw)
      return { body: t.text, searchText: t.plain, changed: t.changed }
    }
    const m = sanitizeMarkdown(raw)
    // eslint-disable-next-line no-control-regex
    const body = m.text.replace(/[\u202a-\u202e\u2066-\u2069\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    return { body, searchText: markdownPlainText(body), changed: m.changed || body !== m.text }
  } catch (e) {
    if (e instanceof ContentError) throw validation({ path: 'body', code: e.code })
    throw e
  }
}

const agentOnly = (p: Principal): boolean => p.kind === 'agent'

function diagramSearchText(b: DiagramBodyT): string {
  return [...b.nodes.map((n) => n.label), ...b.edges.map((e) => e.label ?? ''), ...b.steps.map((s) => s.text), b.mermaid ?? ''].filter(Boolean).join(' ')
}

function validateDiagramBody(b: DiagramBodyT): { json: string; searchText: string } {
  for (const n of b.nodes) noHidden('body.nodes', n.label)
  for (const e of b.edges) noHidden('body.edges', e.label ?? '')
  for (const s of b.steps) noHidden('body.steps', s.text)
  for (const n of b.nodes) for (const v of Object.values(n.topo?.props ?? {})) noHidden('body.nodes', v)
  for (const e of b.edges) noHidden('body.edges', e.topo?.protocol ?? '')
  noHidden('body.mermaid', b.mermaid ?? '')
  return { json: canonicalJson(b), searchText: diagramSearchText(b) }
}

function setDiff(a: Array<{ id: string }>, b: Array<{ id: string }>, same: (x: unknown, y: unknown) => boolean): { added: string[]; removed: string[]; changed: string[] } {
  const am = new Map(a.map((x) => [x.id, x]))
  const bm = new Map(b.map((x) => [x.id, x]))
  return {
    added: [...bm.keys()].filter((k) => !am.has(k)),
    removed: [...am.keys()].filter((k) => !bm.has(k)),
    changed: [...bm.keys()].filter((k) => am.has(k) && !same(am.get(k), bm.get(k))),
  }
}

type LinkTarget = { kind: 'doc' | 'issue' | 'spec'; id: string; key: string; title: string }
const KIND_RANK = { doc: 0, issue: 1, spec: 2 } as const
const asciiUpper = (s: string): string => s.replace(/[a-z]/g, (c) => c.toUpperCase())
const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase())

export class DocsService {
  constructor(
    private readonly d: CoreDeps,
    readonly docs: DocsRepo,
  ) {}

  /* ===================== ortak yardımcılar ===================== */

  private scope = (p: Principal): Scope => Scope.of(p)

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get store(): Async<DocsRepo> {
    return asAsync(this.docs)
  }

  private get repo(): Async<WorkRepo> {
    return asAsync(this.d.repo)
  }

  private get questions(): Async<QuestionRepo> {
    return asAsync(this.d.questions)
  }

  private async docView(s: Scope, r: DocumentRow): Promise<DocumentView> {
    return {
      id: r.id,
      key: r.key,
      title: r.title,
      projectId: r.project_id,
      visibility: r.visibility,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      rowVersion: r.version,
      status: r.status,
      kind: r.kind,
      book: r.book,
      parentId: r.parent_id,
      format: r.format,
      versionN: r.current_version,
      // Repo yolu ve eşitleme durumu iç bilgidir: müşteri görünümünde yok.
      sourcePath: s.customer ? null : r.source_path,
      syncState: s.customer ? 'none' : r.sync_state,
      pendingProposals: s.customer ? 0 : await this.store.pendingProposals('document', r.id),
    }
  }

  private async proposalView(r: ProposalRow, current: number, withBody: boolean): Promise<ProposalView> {
    return {
      id: r.id,
      recordType: r.record_type,
      recordId: r.record_id,
      baseVersion: r.base_version,
      summary: r.summary,
      status: r.status,
      source: r.source,
      by: r.by,
      at: r.at,
      decidedAt: r.decided_at,
      decidedVersion: r.decided_version,
      stale: r.status === 'pending' && r.base_version !== current,
      ...(withBody ? { body: r.body } : {}),
    }
  }

  private async mustDoc(p: Principal, ref: string): Promise<DocumentRow> {
    const row = await this.store.documentByRef(this.scope(p).withArchived(), ref)
    if (!row) throw notFound()
    return row
  }

  private async mustDiagram(p: Principal, ref: string): Promise<DiagramRow> {
    const row = await this.store.diagramByRef(this.scope(p).withArchived(), ref)
    if (!row) throw notFound()
    return row
  }

  private nowIso = (): string => this.d.clock.nowIso()

  private versionRow(n: number, body: string, searchText: string, summary: string, author: string, source: VersionRow['source'], format?: BodyFormat, at?: string): VersionRow {
    return { n, ...(format ? { format } : {}), body, body_hash: hashBody(body), search_text: searchText, summary, author, source, created_at: at ?? this.nowIso() }
  }

  /* ===================== belge: okuma ===================== */

  async listDocuments(p: Principal, q: { project?: string[] | undefined; kind?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<DocumentView>> {
    return this.db.readTx(async () => {
      assertCursorShape(q.cursor, 1)
      const { scope, ids } = await namedScopeAsync(this.repo, p, q.project)
      const page = await this.store.listDocuments(scope, { ...q, projects: ids })
      return { ...page, items: await Promise.all(page.items.map((r) => this.docView(scope, r))) }
    })
  }

  async getDocument(p: Principal, ref: string): Promise<{ row: DocumentRow; body: DocumentView & { body: string; bodyHash: string } }> {
    return this.db.readTx(async () => {
      const row = await this.mustDoc(p, ref)
      const v = (await this.store.versionOf('document', row.id, row.current_version))!
      return { row, body: { ...await this.docView(this.scope(p), row), body: v.body, bodyHash: v.body_hash } }
    })
  }

  async documentVersions(p: Principal, ref: string) {
    return this.db.readTx(async () => {
      const row = await this.mustDoc(p, ref)
      return (await this.store.versionsOf('document', row.id)).map((v) => ({ n: v.n, format: v.format!, bodyHash: v.body_hash, summary: v.summary, author: v.author, source: v.source, createdAt: v.created_at }))
    })
  }

  async documentVersion(p: Principal, ref: string, n: number) {
    return this.db.readTx(async () => {
      const row = await this.mustDoc(p, ref)
      const v = await this.store.versionOf('document', row.id, n)
      if (!v) throw notFound()
      return { n: v.n, format: v.format!, bodyHash: v.body_hash, summary: v.summary, author: v.author, source: v.source, createdAt: v.created_at, body: v.body }
    })
  }

  async documentDiff(p: Principal, ref: string, q: { from?: number | undefined; to?: number | undefined }) {
    return this.db.readTx(async () => {
      const row = await this.mustDoc(p, ref)
      const to = await this.store.versionOf('document', row.id, q.to ?? row.current_version)
      if (!to) throw notFound()
      const fromN = q.from ?? to.n - 1
      const from = fromN >= 1 ? await this.store.versionOf('document', row.id, fromN) : null
      if (q.from !== undefined && !from) throw notFound()
      const lines = diffLines(from?.body ?? '', to.body)
      return { from: from?.n ?? null, to: to.n, lines, added: lines.filter((l) => l.op === 'add').length, removed: lines.filter((l) => l.op === 'del').length }
    })
  }

  /** WP-5: bu belgeye `[[anahtar]]` ya da `[[başlık]]` ile bağlanan (görünür) belgeler. */
  async backlinks(p: Principal, ref: string) {
    return this.db.readTx(async () => {
      const row = await this.mustDoc(p, ref)
      const scope = this.scope(p).withArchived() // CEO: arşivli projedeki kaynak belge `archived:true` ile; ajan/müşteri: düşer
      const out: Array<{ id: string; key: string; title: string; kind: DocumentRow['kind']; projectId: string; label: string; archived?: true }> = []
      for (const s of await this.store.linkSources([...new Set([normLink(row.key), normLink(row.title)])], row.id)) {
        const src = await this.store.documentByRef(scope, s.document_id)
        if (src) out.push({ id: src.id, key: src.key, title: src.title, kind: src.kind, projectId: src.project_id, label: s.label, ...(await isProjectArchivedAsync(this.db, src.project_id) ? { archived: true as const } : {}) })
      }
      return out.sort((a, b) => a.key.localeCompare(b.key))
    })
  }

  /**
   * CB-7/CB-8: belgenin GÜNCEL gövdesindeki `[[bağ]]`'ların çözülenleri. Önce anahtar (tüm görünür, arşivsiz projeler), sonra başlık
   * (yalnız belgenin kendi projesi, yalnız çözülmeyen hedef kaldıysa). Görünürlük `Scope` ile; göremeyen için çözülmeyen ile aynı (yok).
   */
  async links(p: Principal, ref: string): Promise<{ items: Array<{ target: string; kind: 'doc' | 'issue' | 'spec'; id: string; key: string; title: string }> }> {
    return this.db.readTx(async () => {
      const row = await this.mustDoc(p, ref) // CEO arşivli projedeki belgeyi açar; hedefler aşağıda `hide` kapsamıyla çözülür
      if (row.format !== 'markdown') return { items: [] }
      const v = await this.store.versionOf('document', row.id, row.current_version)
      if (!v) return { items: [] }
      const scope = this.scope(p)
      const refs = extractWikiLinkRefs(v.body)
      const found = new Map<string, LinkTarget>()
      for (const r of refs) {
        const hit = await this.linkByKey(scope, r.raw, r.target)
        if (hit) found.set(r.target, hit)
      }
      if (found.size < refs.length) {
        const cand = (await this.store.linkTitleCandidates(scope, row.project_id)).sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : a.id < b.id ? -1 : 1))
        const byTitle = new Map<string, LinkTarget>()
        for (const c of cand) {
          const n = normLink(c.title)
          if (n && !byTitle.has(n)) byTitle.set(n, { kind: c.kind, id: c.id, key: c.key, title: c.title })
        }
        for (const r of refs) if (!found.has(r.target)) {
          const hit = byTitle.get(r.target)
          if (hit) found.set(r.target, hit)
        }
      }
      return { items: refs.flatMap((r) => (found.has(r.target) ? [{ target: r.target, ...found.get(r.target)! }] : [])) }
    })
  }

  /** Ham metin anahtarsa: ASCII büyük/küçük harfsiz eşleşir; web'in bugün kabul ettiği `normLink` eşitliği de (kım-1 → KIM-1). */
  private async linkByKey(scope: Scope, raw: string, target: string): Promise<LinkTarget | null> {
    if (/^spec-\d{4,}$/i.test(raw)) return await this.store.linkKeyTarget(scope, 'spec', null, asciiLower(raw))
    for (const c of new Set([asciiUpper(raw), raw.toLocaleUpperCase('tr')])) {
      const m = /^([A-Z]{2,5})-(\d+|DOK\d+)$/.exec(c)
      if (!m) continue
      const hit = await this.store.linkKeyTarget(scope, /^\d/.test(m[2]!) ? 'issue' : 'document', m[1]!, c)
      if (hit && (asciiLower(hit.key) === asciiLower(raw) || normLink(hit.key) === target)) return hit
    }
    return null
  }

  templates() {
    return DOC_TEMPLATES.map((t) => ({ ...t }))
  }

  diagramTemplates() {
    return DIAGRAM_TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description, title: t.title }))
  }

  /** Şablondan diyagram (ajan da açabilir: iç kayıt, yeni diyagram). */
  async createDiagramFromTemplate(ctx: WriteCtx, input: z.infer<typeof CreateDiagramFromTemplateInput>) {
    const t = DIAGRAM_TEMPLATES.find((x) => x.id === input.templateId)
    if (!t) throw validation({ path: 'templateId', code: 'unknown_template' })
    return this.createDiagram(ctx, { projectId: input.projectId, title: t.title, body: t.body(), ...(input.visibility ? { visibility: input.visibility } : {}), summary: `Şablon: ${t.name}` })
  }

  /** docker compose YAML metninden topoloji diyagramı (yalnız CEO; dosya sistemi erişimi yok). */
  async importCompose(ctx: WriteCtx, input: z.infer<typeof ComposeImportInput>) {
    const body = composeToTopology(input.yaml)
    return this.createDiagram(ctx, { projectId: input.projectId, title: input.title ?? 'Compose topolojisi', body, ...(input.visibility ? { visibility: input.visibility } : {}), summary: 'docker compose içe aktarma' })
  }

  /** draw.io (.drawio) XML metninden akış diyagramı (yalnız CEO; DTD/varlık yok, boyut sınırlı). */
  async importDrawio(ctx: WriteCtx, input: { projectId: string; xml: string; title?: string | undefined; visibility?: 'customer' | 'internal' | undefined }) {
    const body = drawioToDiagram(input.xml)
    return this.createDiagram(ctx, { projectId: input.projectId, title: input.title ?? 'draw.io içe aktarma', body, ...(input.visibility ? { visibility: input.visibility } : {}), summary: 'draw.io içe aktarma' })
  }

  /* ===================== belge: yazma ===================== */

  async createDocument(ctx: WriteCtx, input: z.infer<typeof CreateDocumentInput>): Promise<Written<{ row: DocumentRow; body: DocumentView & { body: string; bodyHash: string; sanitized: boolean } }>> {
    const p = ctx.principal
    const scope = this.scope(p)
    noHidden('title', input.title)
    if (agentOnly(p)) {
      if (input.visibility !== undefined || (input.status !== undefined && input.status !== 'draft') || input.format === 'tiptap') throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Agents create internal markdown drafts only.')
    }
    const prep = prepareBody(input.format, input.body)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const project = await mustProjectAsync(this.repo, scope, input.projectId)
      if (input.parentId) {
        const parent = await this.store.documentByRef(scope, input.parentId)
        if (!parent || parent.project_id !== project.id) throw validation({ path: 'parentId', code: 'not_found' })
      }
      await this.assertPlanKind(project.id, input.kind, input.visibility ?? 'internal', null)
      const row = await this.newDocRow(project, { title: input.title, kind: input.kind, book: input.book, parentId: input.parentId ?? null, format: input.format, status: input.status ?? 'draft', visibility: input.visibility ?? 'internal' }, actorLabel(p))
      await this.store.insertDocument(row)
      await this.store.insertVersion('document', row.id, this.versionRow(1, prep.body, prep.searchText, input.summary ?? '', actorLabel(p), agentOnly(p) ? 'agent' : 'ui', input.format))
      await tx.audit({ action: 'createDoc', recordType: 'document', recordId: row.id, ...auditDiff(null, { key: row.key, title: row.title, kind: row.kind, bytes: prep.body.length, sanitized: prep.changed }), summary: `Belge açıldı: ${row.key}` })
      const v = (await this.store.versionOf('document', row.id, 1))!
      return { row, body: { ...await this.docView(scope, row), body: v.body, bodyHash: v.body_hash, sanitized: prep.changed } }
    })
  }

  /** WP-8: teknik plan hiçbir zaman müşteriye açılmaz; projede en çok bir müşteri planı ve bir teknik plan olur. */
  private async assertPlanKind(projectId: string, kind: DocumentRow['kind'], visibility: Visibility, selfId: string | null): Promise<void> {
    if (kind !== 'musteri_plani' && kind !== 'teknik_plan') return
    if (kind === 'teknik_plan' && visibility === 'customer') throw validation({ path: 'visibility', code: 'technical_plan_internal' })
    const other = await this.store.planDocument(projectId, kind)
    if (other && other.id !== selfId) throw validation({ path: 'kind', code: 'plan_exists' })
  }

  private async newDocRow(project: ProjectRow, o: { title: string; kind: DocumentRow['kind']; book: string; parentId: string | null; format: BodyFormat; status: 'draft' | 'published'; visibility: Visibility }, by: string): Promise<DocumentRow> {
    const n = await this.repo.nextCounter(project.id, 'document')
    const now = this.nowIso()
    return {
      id: this.d.ids.next('dc'),
      key: `${project.code}-DOK${n}`,
      project_id: project.id,
      title: o.title,
      status: o.status,
      visibility: o.visibility,
      created_at: now,
      updated_at: now,
      version: 1,
      archived_at: null,
      created_by: by,
      kind: o.kind,
      book: o.book,
      parent_id: o.parentId,
      format: o.format,
      current_version: 1,
      source_path: null,
      source_sha: null,
      synced_version: null,
      sync_state: 'none',
      pending_source_sha: null,
    }
  }

  async patchDocument(ctx: WriteCtx, ref: string, patch: z.infer<typeof DocumentPatch>, match: IfMatch): Promise<Written<{ row: DocumentRow; body: DocumentView & { body: string; bodyHash: string; sanitized: boolean } }>> {
    const scope = this.scope(ctx.principal)
    if (patch.title !== undefined) noHidden('title', patch.title)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.documentByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await this.repo.guardProjectWrite(cur.project_id)
      assertMatch(match, cur)
      const fields: Record<string, string | number | null> = {}
      for (const k of ['title', 'kind', 'status', 'book', 'visibility'] as const) if (patch[k] !== undefined && patch[k] !== cur[k]) fields[k] = patch[k]!
      if (fields.kind !== undefined || fields.visibility !== undefined) await this.assertPlanKind(cur.project_id, (fields.kind as DocumentRow['kind'] | undefined) ?? cur.kind, (fields.visibility as Visibility | undefined) ?? cur.visibility, cur.id)
      if (patch.parentId !== undefined && patch.parentId !== cur.parent_id) {
        if (patch.parentId !== null) {
          const parent = await this.store.documentByRef(scope, patch.parentId)
          if (!parent || parent.project_id !== cur.project_id || parent.id === cur.id) throw validation({ path: 'parentId', code: 'not_found' })
        }
        fields.parent_id = patch.parentId
      }
      let sanitized = false
      let newVersion: number | null = null
      if (patch.body !== undefined) {
        const prep = prepareBody(cur.format, patch.body)
        sanitized = prep.changed
        const curV = (await this.store.versionOf('document', cur.id, cur.current_version))!
        if (hashBody(prep.body) !== curV.body_hash) {
          newVersion = cur.current_version + 1
          await this.store.insertVersion('document', cur.id, this.versionRow(newVersion, prep.body, prep.searchText, patch.summary ?? '', actorLabel(ctx.principal), 'ui', cur.format))
          fields.current_version = newVersion
        }
      }
      if (Object.keys(fields).length === 0) {
        const v = (await this.store.versionOf('document', cur.id, cur.current_version))!
        return { row: cur, body: { ...await this.docView(scope, cur), body: v.body, bodyHash: v.body_hash, sanitized } }
      }
      await this.store.updateRow('document', cur.id, fields, this.nowIso(), cur.version)
      const row = (await this.store.rawDocument(cur.id))!
      await tx.audit({
        action: 'updateDoc',
        recordType: 'document',
        recordId: cur.id,
        ...auditDiff({ title: cur.title, status: cur.status, kind: cur.kind, visibility: cur.visibility, versionN: cur.current_version }, { title: row.title, status: row.status, kind: row.kind, visibility: row.visibility, versionN: row.current_version, sanitized }),
        summary: `${cur.key} güncellendi${newVersion ? ` (v${newVersion})` : ''}`,
      })
      const v = (await this.store.versionOf('document', cur.id, row.current_version))!
      return { row, body: { ...await this.docView(scope, row), body: v.body, bodyHash: v.body_hash, sanitized } }
    })
  }

  /* ===================== belge: öneri ===================== */

  async proposals(p: Principal, kind: Kind, ref: string): Promise<ProposalView[]> {
    return this.db.readTx(async () => {
      const rec = kind === 'document' ? await this.mustDoc(p, ref) : await this.mustDiagram(p, ref)
      const cur = rec.current_version
      const id = rec.id
      // Müşteri görünümünde öneri yok (iç iş akışı).
      if (this.scope(p).customer) return []
      return Promise.all((await this.store.proposalsOf(kind, id)).map((r) => this.proposalView(r, cur, true)))
    })
  }

  async proposeDocument(ctx: WriteCtx, ref: string, input: { body: string; summary: string }): Promise<Written<ProposalView>> {
    const scope = this.scope(ctx.principal)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.documentByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await this.repo.guardProjectWrite(cur.project_id)
      const prep = prepareBody(cur.format, input.body)
      const curV = (await this.store.versionOf('document', cur.id, cur.current_version))!
      if (hashBody(prep.body) === curV.body_hash) throw ruleViolation('same_body', 'The proposal does not change the document.')
      const row = await this.insertProposal(tx, 'document', cur.id, cur.current_version, prep.body, input.summary, 'agent', null, cur.project_id, cur.key, cur.visibility)
      return await this.proposalView(row, cur.current_version, true)
    })
  }

  private async insertProposal(tx: AsyncTx, kind: Kind, recordId: string, base: number, body: string, summary: string, source: 'agent' | 'repo', sourceSha: string | null, projectId: string, key: string, visibility: Visibility): Promise<ProposalRow> {
    const by = actorLabel(tx.ctx.principal)
    if (source === 'agent' && await this.store.pendingByAgent(kind, recordId, by) >= MAX_PENDING_PER_AGENT) throw ruleViolation('too_many_pending', 'Too many pending proposals for this record.')
    const row: ProposalRow = { id: this.d.ids.next('pr'), record_type: kind, record_id: recordId, base_version: base, body, summary, status: 'pending', source, source_sha: sourceSha, by, at: this.nowIso(), decided_at: null, decided_version: null }
    await this.store.insertProposal(row)
    await tx.audit({ action: kind === 'document' ? 'proposeDocChange' : 'proposeDiagramChange', recordType: kind, recordId, ...auditDiff(null, { proposalId: row.id, baseVersion: base, bytes: body.length, source }), summary: `${key} için öneri (${source})` })
    this.d.notifications.notify({ event: 'info', title: `Değişiklik önerisi: ${key}`, meta: `${by} · ${source === 'repo' ? 'repo çakışması' : 'öneri'}`, projectId, record: { type: kind, id: recordId, visibility }, toPath: kind === 'document' ? `/belgeler/${recordId}` : '/mimari', internalTitle: true })
    return row
  }

  /** CEO kararı: kabul yeni sürümü üretir (taban sürüm güncel olmalı), ret yalnız durumu kapatır. */
  async decideProposal(ctx: WriteCtx, kind: Kind, ref: string, pid: string, decision: 'accept' | 'reject', match?: IfMatch): Promise<Written<{ row: DocumentRow | DiagramRow; proposal: ProposalView }>> {
    const scope = this.scope(ctx.principal)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const ws = scope.forWriteGuard()
      const cur = kind === 'document' ? await this.store.documentByRef(ws, ref) : await this.store.diagramByRef(ws, ref)
      if (!cur) throw notFound()
      await this.repo.guardProjectWrite(cur.project_id)
      if (match) assertMatch(match, cur)
      const pr = await this.store.proposal(kind, cur.id, pid)
      if (!pr) throw notFound()
      if (pr.status !== 'pending') throw ruleViolation('wrong_stage', 'The proposal is already decided.')
      const now = this.nowIso()
      const doc = kind === 'document' ? (cur as DocumentRow) : null
      if (decision === 'reject') {
        await this.store.decideProposal(pr.id, 'rejected', now, null)
        // Reddedilen repo sürümü bir daha çakışma üretmez (spec-0003 §7).
        if (doc && pr.source === 'repo') await this.store.updateRow('document', doc.id, { source_sha: pr.source_sha, pending_source_sha: null, sync_state: 'none' }, now, cur.version)
        await tx.audit({ action: 'rejectProposal', recordType: kind, recordId: cur.id, ...auditDiff({ proposalId: pr.id, status: 'pending' }, { status: 'rejected' }), summary: `${cur.key} önerisi reddedildi` })
        const row = (kind === 'document' ? await this.store.rawDocument(cur.id) : await this.store.rawDiagram(cur.id))!
        return { row, proposal: await this.proposalView({ ...pr, status: 'rejected', decided_at: now }, row.current_version, true) }
      }
      if (pr.base_version !== cur.current_version) throw new AppError(409, 'version_conflict', 'Version conflict', 'The proposal is based on an older version.')
      const n = cur.current_version + 1
      const fields: Record<string, string | number | null> = { current_version: n }
      if (doc) {
        const search = prepareBody(doc.format, pr.body).searchText
        await this.store.insertVersion('document', doc.id, this.versionRow(n, pr.body, search, pr.summary, pr.by, 'proposal', doc.format))
        if (pr.source === 'repo') Object.assign(fields, { source_sha: pr.source_sha, synced_version: n, pending_source_sha: null, sync_state: 'clean' })
      } else {
        const b = JSON.parse(pr.body) as DiagramBodyT
        await this.store.insertVersion('diagram', cur.id, this.versionRow(n, pr.body, diagramSearchText(b), pr.summary, pr.by, 'proposal'))
      }
      await this.store.updateRow(kind, cur.id, fields, now, cur.version)
      await this.store.decideProposal(pr.id, 'accepted', now, n)
      await tx.audit({ action: 'acceptProposal', recordType: kind, recordId: cur.id, ...auditDiff({ proposalId: pr.id, versionN: cur.current_version }, { status: 'accepted', versionN: n }), summary: `${cur.key} önerisi kabul edildi (v${n})` })
      const row = (kind === 'document' ? await this.store.rawDocument(cur.id) : await this.store.rawDiagram(cur.id))!
      return { row, proposal: await this.proposalView({ ...pr, status: 'accepted', decided_at: now, decided_version: n }, n, true) }
    })
  }

  /* ===================== repo senkronu ve içe aktarma ortak çekirdeği ===================== */

  /**
   * Tek öğe (spec-0003 §7). İşlem içinde çağrılır. `source`: sürüm kaynağı (`repo` | `import`). CEO düzeltmesi
   * (`current_version > synced_version`) ezilmez: öneri + `conflict`.
   */
  async syncInTx(tx: AsyncTx, project: ProjectRow, item: SyncItemIn, source: 'repo' | 'import'): Promise<SyncResult & { row: DocumentRow }> {
    const principal = tx.ctx.principal
    const format = item.format ?? 'markdown'
    noHidden('title', item.title)
    const prep = prepareBody(format, item.body)
    const bodyHash = hashBody(prep.body)
    const ex = await this.store.documentBySource(project.id, item.sourcePath)
    const now = this.nowIso()
    if (!ex) {
      const row = await this.newDocRow(project, { title: item.title, kind: item.kind ?? 'belge', book: item.book ?? '', parentId: null, format, status: 'published', visibility: 'internal' }, actorLabel(principal))
      row.source_path = item.sourcePath
      row.source_sha = item.sourceSha
      row.synced_version = 1
      row.sync_state = 'clean'
      // Geçmiş sürümler (içe aktarma): ardışık aynı gövde tekilleşir; son sürüm her zaman `body`.
      let n = 0
      let lastHash = ''
      const hist: Array<{ prep: DocBodyIn; h: NonNullable<SyncItemIn['history']>[number] }> = []
      for (const h of item.history ?? []) {
        const hp = prepareBody(format, h.body)
        const hh = hashBody(hp.body)
        if (hh === lastHash) continue
        lastHash = hh
        hist.push({ prep: hp, h })
      }
      if (hist.length > 0 && hashBody(hist[hist.length - 1]!.prep.body) === bodyHash) hist.pop()
      if (hist.length > 0) {
        row.current_version = hist.length + 1
        row.synced_version = hist.length + 1
      }
      await this.store.insertDocument(row)
      for (const { prep: hp, h } of hist) {
        n++
        await this.store.insertVersion('document', row.id, this.versionRow(n, hp.body, hp.searchText, h.summary ?? '', h.author, source, format, h.at))
      }
      await this.store.insertVersion('document', row.id, this.versionRow(n + 1, prep.body, prep.searchText, '', actorLabel(principal), source, format))
      return { sourcePath: item.sourcePath, outcome: 'created', documentId: row.id, proposalId: null, row }
    }
    const curV = (await this.store.versionOf('document', ex.id, ex.current_version))!
    const done = async (outcome: SyncOutcome, proposalId: string | null): Promise<SyncResult & { row: DocumentRow }> => ({ sourcePath: item.sourcePath, outcome, documentId: ex.id, proposalId, row: (await this.store.rawDocument(ex.id))! })
    if (ex.source_sha === item.sourceSha) return done('unchanged', null)
    // Aynı repo sürümü için çakışma zaten açık: yeni öneri yok.
    if (ex.sync_state === 'conflict' && ex.pending_source_sha === item.sourceSha) return done('conflict', (await this.store.pendingRepoProposal(ex.id, item.sourceSha))?.id ?? null)
    if (bodyHash === curV.body_hash) {
      // İçerik zaten aynı (ör. CEO aynısını yazmış): yalnız eşitleme izi güncellenir.
      await this.store.updateRow('document', ex.id, { source_sha: item.sourceSha, synced_version: ex.current_version, sync_state: 'clean', pending_source_sha: null }, now, ex.version)
      return done('unchanged', null)
    }
    if (ex.synced_version !== null && ex.current_version === ex.synced_version) {
      const n = ex.current_version + 1
      await this.store.insertVersion('document', ex.id, this.versionRow(n, prep.body, prep.searchText, '', actorLabel(principal), source, ex.format))
      await this.store.updateRow('document', ex.id, { title: item.title, current_version: n, source_sha: item.sourceSha, synced_version: n, sync_state: 'clean', pending_source_sha: null }, now, ex.version)
      return done('updated', null)
    }
    const pr = await this.insertProposal(tx, 'document', ex.id, ex.current_version, prep.body, source === 'import' ? 'BookStack içe aktarma' : 'Repo senkronu', 'repo', item.sourceSha, ex.project_id, ex.key, ex.visibility)
    await this.store.updateRow('document', ex.id, { sync_state: 'conflict', pending_source_sha: item.sourceSha }, now, ex.version)
    return done('conflict', pr.id)
  }

  async syncDocuments(ctx: WriteCtx, projectRef: string, items: z.infer<typeof SyncDocumentsInput>['items']): Promise<Written<{ results: SyncResult[]; counts: Record<SyncOutcome, number> }>> {
    const scope = this.scope(ctx.principal)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const project = await mustProjectAsync(this.repo, scope, projectRef)
      const results: SyncResult[] = []
      const counts: Record<SyncOutcome, number> = { created: 0, updated: 0, unchanged: 0, conflict: 0 }
      for (const it of items) {
        const { row: _row, ...r } = await this.syncInTx(tx, project, it, 'repo')
        void _row
        results.push(r)
        counts[r.outcome]++
      }
      if (counts.created + counts.updated + counts.conflict > 0) {
        await tx.audit({ ...(ctx.principal.kind === 'system' ? { via: 'cli' as const } : {}), action: 'syncDocs', recordType: 'project', recordId: project.id, ...auditDiff(null, { items: items.length, ...counts }), summary: `${project.code}: repo senkronu (${counts.created} yeni, ${counts.updated} güncel, ${counts.conflict} çakışma)` })
      }
      return { results, counts }
    })
  }

  /* ===================== yorum ===================== */

  async comments(p: Principal, ref: string) {
    return this.db.readTx(async () => {
      const row = await this.mustDoc(p, ref)
      return (await this.store.commentsOf(this.scope(p), row.id)).map((c) => ({ id: c.id, documentId: c.document_id, author: c.author, text: c.text, at: c.at, visibility: c.visibility }))
    })
  }

  async addComment(ctx: WriteCtx, ref: string, text: string): Promise<Written<ReturnType<DocsService['commentView']>>> {
    const scope = this.scope(ctx.principal)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.documentByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await this.repo.guardProjectWrite(cur.project_id)
      const row: CommentRow = { id: this.d.ids.next('dm'), document_id: cur.id, author: actorLabel(ctx.principal), text, at: this.nowIso(), visibility: 'internal', import_ref: null }
      await this.store.insertComment(row)
      await tx.audit({ action: 'addDocComment', recordType: 'document', recordId: cur.id, ...auditDiff(null, { chars: text.length }), summary: `${cur.key} yorum eklendi` })
      return this.commentView(row)
    })
  }

  private commentView(c: CommentRow) {
    return { id: c.id, documentId: c.document_id, author: c.author, text: c.text, at: c.at, visibility: c.visibility }
  }

  /* ===================== diyagram ===================== */

  private async diagramView(s: Scope, r: DiagramRow, v: VersionRow) {
    const b = JSON.parse(v.body) as DiagramBodyT
    return {
      id: r.id,
      key: r.key,
      title: r.title,
      projectId: r.project_id,
      visibility: r.visibility,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      rowVersion: r.version,
      versionN: r.current_version,
      nodeCount: b.nodes.length,
      pendingProposals: s.customer ? 0 : await this.store.pendingProposals('diagram', r.id),
      body: b,
      bodyHash: v.body_hash,
    }
  }

  async listDiagrams(p: Principal, q: { project?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }) {
    return this.db.readTx(async () => {
      assertCursorShape(q.cursor, 1)
      const { scope, ids } = await namedScopeAsync(this.repo, p, q.project)
      const page = await this.store.listDiagrams(scope, { ...q, projects: ids })
      return {
        ...page,
        items: await Promise.all(page.items.map(async (r) => {
          const { body: _b, bodyHash: _h, ...rest } = await this.diagramView(scope, r, (await this.store.versionOf('diagram', r.id, r.current_version))!)
          void [_b, _h]
          return rest
        })),
      }
    })
  }

  async getDiagram(p: Principal, ref: string) {
    return this.db.readTx(async () => {
      const row = await this.mustDiagram(p, ref)
      return { row, body: await this.diagramView(this.scope(p), row, (await this.store.versionOf('diagram', row.id, row.current_version))!) }
    })
  }

  async diagramVersions(p: Principal, ref: string) {
    return this.db.readTx(async () => {
      const row = await this.mustDiagram(p, ref)
      return (await this.store.versionsOf('diagram', row.id)).map((v) => ({ n: v.n, bodyHash: v.body_hash, summary: v.summary, author: v.author, source: v.source, createdAt: v.created_at }))
    })
  }

  async diagramVersion(p: Principal, ref: string, n: number) {
    return this.db.readTx(async () => {
      const row = await this.mustDiagram(p, ref)
      const v = await this.store.versionOf('diagram', row.id, n)
      if (!v) throw notFound()
      return { n: v.n, bodyHash: v.body_hash, summary: v.summary, author: v.author, source: v.source, createdAt: v.created_at, body: JSON.parse(v.body) as DiagramBodyT }
    })
  }

  async diagramDiff(p: Principal, ref: string, q: { from?: number | undefined; to?: number | undefined }) {
    return this.db.readTx(async () => {
      const row = await this.mustDiagram(p, ref)
      const to = await this.store.versionOf('diagram', row.id, q.to ?? row.current_version)
      if (!to) throw notFound()
      const fromN = q.from ?? to.n - 1
      const from = fromN >= 1 ? await this.store.versionOf('diagram', row.id, fromN) : null
      if (q.from !== undefined && !from) throw notFound()
      const a = from ? (JSON.parse(from.body) as DiagramBodyT) : { nodes: [], edges: [] }
      const b = JSON.parse(to.body) as DiagramBodyT
      const eq = (x: unknown, y: unknown): boolean => canonicalJson(x) === canonicalJson(y)
      return { from: from?.n ?? null, to: to.n, nodes: setDiff(a.nodes, b.nodes, eq), edges: setDiff(a.edges, b.edges, eq) }
    })
  }

  async createDiagram(ctx: WriteCtx, input: z.infer<typeof CreateDiagramInput>) {
    const p = ctx.principal
    const scope = this.scope(p)
    noHidden('title', input.title)
    if (agentOnly(p) && input.visibility !== undefined) throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Agents create internal diagrams only.')
    const prep = validateDiagramBody(input.body)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const project = await mustProjectAsync(this.repo, scope, input.projectId)
      const n = await this.repo.nextCounter(project.id, 'diagram')
      const now = this.nowIso()
      const row: DiagramRow = { id: this.d.ids.next('dg'), key: `${project.code}-DGM${n}`, project_id: project.id, title: input.title, visibility: input.visibility ?? 'internal', created_at: now, updated_at: now, version: 1, archived_at: null, created_by: actorLabel(p), current_version: 1 }
      await this.store.insertDiagram(row)
      await this.store.insertVersion('diagram', row.id, this.versionRow(1, prep.json, prep.searchText, input.summary ?? '', actorLabel(p), agentOnly(p) ? 'agent' : 'ui'))
      await tx.audit({ action: 'createDiagram', recordType: 'diagram', recordId: row.id, ...auditDiff(null, { key: row.key, title: row.title, nodes: input.body.nodes.length, edges: input.body.edges.length }), summary: `Diyagram açıldı: ${row.key}` })
      return { row, body: await this.diagramView(scope, row, (await this.store.versionOf('diagram', row.id, 1))!) }
    })
  }

  async patchDiagram(ctx: WriteCtx, ref: string, patch: z.infer<typeof DiagramPatch>, match: IfMatch) {
    const scope = this.scope(ctx.principal)
    if (patch.title !== undefined) noHidden('title', patch.title)
    const prep = patch.body ? validateDiagramBody(patch.body) : null
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.diagramByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await this.repo.guardProjectWrite(cur.project_id)
      assertMatch(match, cur)
      const fields: Record<string, string | number | null> = {}
      if (patch.title !== undefined && patch.title !== cur.title) fields.title = patch.title
      if (patch.visibility !== undefined && patch.visibility !== cur.visibility) fields.visibility = patch.visibility
      if (prep) {
        const curV = (await this.store.versionOf('diagram', cur.id, cur.current_version))!
        if (hashBody(prep.json) !== curV.body_hash) {
          const n = cur.current_version + 1
          await this.store.insertVersion('diagram', cur.id, this.versionRow(n, prep.json, prep.searchText, patch.summary ?? '', actorLabel(ctx.principal), 'ui'))
          fields.current_version = n
        }
      }
      if (Object.keys(fields).length === 0) return { row: cur, body: await this.diagramView(scope, cur, (await this.store.versionOf('diagram', cur.id, cur.current_version))!) }
      await this.store.updateRow('diagram', cur.id, fields, this.nowIso(), cur.version)
      const row = (await this.store.rawDiagram(cur.id))!
      await tx.audit({ action: 'updateDiagram', recordType: 'diagram', recordId: cur.id, ...auditDiff({ title: cur.title, visibility: cur.visibility, versionN: cur.current_version }, { title: row.title, visibility: row.visibility, versionN: row.current_version }), summary: `${cur.key} güncellendi` })
      return { row, body: await this.diagramView(scope, row, (await this.store.versionOf('diagram', row.id, row.current_version))!) }
    })
  }

  async proposeDiagram(ctx: WriteCtx, ref: string, input: { body: DiagramBodyT; summary: string }): Promise<Written<ProposalView>> {
    const scope = this.scope(ctx.principal)
    const prep = validateDiagramBody(input.body)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.diagramByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await this.repo.guardProjectWrite(cur.project_id)
      const curV = (await this.store.versionOf('diagram', cur.id, cur.current_version))!
      if (hashBody(prep.json) === curV.body_hash) throw ruleViolation('same_body', 'The proposal does not change the diagram.')
      const row = await this.insertProposal(tx, 'diagram', cur.id, cur.current_version, prep.json, input.summary, 'agent', null, cur.project_id, cur.key, cur.visibility)
      return await this.proposalView(row, cur.current_version, true)
    })
  }

  async pins(p: Principal, ref: string): Promise<PinRow[]> {
    return this.db.readTx(async () => {
      return await this.store.pinsOf((await this.mustDiagram(p, ref)).id)
    })
  }

  async addPin(ctx: WriteCtx, ref: string, input: { nodeId?: string | undefined; edgeId?: string | undefined; questionId: string }): Promise<Written<PinRow>> {
    const scope = this.scope(ctx.principal)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.diagramByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await this.repo.guardProjectWrite(cur.project_id)
      const q = await this.questions.questionByRef(scope, input.questionId)
      if (!q || q.project_id !== cur.project_id) throw validation({ path: 'questionId', code: 'not_found' })
      const body = JSON.parse((await this.store.versionOf('diagram', cur.id, cur.current_version))!.body) as DiagramBodyT
      const ok = input.nodeId !== undefined ? body.nodes.some((n) => n.id === input.nodeId) : body.edges.some((e) => e.id === input.edgeId)
      if (!ok) throw validation({ path: input.nodeId !== undefined ? 'nodeId' : 'edgeId', code: 'not_found' })
      const row: PinRow = { id: this.d.ids.next('pn'), diagram_id: cur.id, node_id: input.nodeId ?? null, edge_id: input.edgeId ?? null, question_id: q.id, by: actorLabel(ctx.principal), at: this.nowIso() }
      await this.store.insertPin(row)
      await tx.audit({ action: 'createDiagramPin', recordType: 'diagram', recordId: cur.id, ...auditDiff(null, { pinId: row.id, questionId: q.id, nodeId: row.node_id, edgeId: row.edge_id }), summary: `${cur.key} üzerine soru iğnelendi` })
      return row
    })
  }
}
