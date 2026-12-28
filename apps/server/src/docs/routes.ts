import type { FastifyInstance } from 'fastify'
import {
  ComposeImportInput,
  DrawioImportInput,
  CreateDiagramFromTemplateInput,
  CreateDiagramInput,
  CreateDiagramPinInput,
  CreateDiagramProposalInput,
  CreateDocumentCommentInput,
  CreateDocumentInput,
  CreateProposalInput,
  DecideProposalInput,
  DiagramPatch,
  DocumentPatch,
  ListDiagramsQuery,
  ListDocumentsQuery,
  RenderDotInput,
  SyncDocumentsInput,
} from '@tabtab/api-contract'
import { ifMatchOf, setEtag } from '../core/etag.js'
import { assertCursorShape } from '../core/paging.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, query, READ, writeCtx } from '../http/route-util.js'
import { renderDot } from './render.js'
import type { Kind } from './repo.js'

// Belgeler ve diyagramlar (spec-0003 §5). Yetki matrisi `domain/authz.ts`: ajan yeni kayıt açar ya da öneri yazar, var olanı
// doğrudan yazamaz; kabul/ret/PATCH/sync yalnız CEO. Müşteri görünümü okur (kapsam süzgeci), yazamaz (authorize).

const ULID = '[0-9A-HJKMNP-TV-Z]{26}'
const num = (v: unknown): number | undefined => (typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : undefined)

export function registerDocRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const docs = asAsync(deps.services.docs)

  /* ===================== belgeler ===================== */
  app.get('/documents', { config: READ('document') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListDocumentsQuery, request.query)
    return await docs.listDocuments(principalOf(request), { project: v.project, kind: v['f.kind'], status: v['f.status'], cursor: v.cursor, limit: v.limit })
  })

  app.post('/documents', { config: { action: 'createDoc', recordType: 'document', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await docs.createDocument(writeCtx(request), parse(CreateDocumentInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  // Repo senkronu: ajan değil, CEO (ve CLI). Gövdesi bile olsa ajan 403 (`syncDocs` yalnız CEO).
  app.post('/documents::sync', { config: { action: 'syncDocs', recordType: 'document' } }, async (request, reply) => {
    const v = parse(SyncDocumentsInput, request.body)
    const { results, counts } = audited(reply, await docs.syncDocuments(writeCtx(request), v.projectId, v.items))
    return { results, counts }
  })

  app.get(`/documents/:id(${KEY})`, { config: READ('document') }, async (request, reply) => {
    const { row, body } = await docs.getDocument(principalOf(request), param(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.patch(`/documents/:id(${KEY})`, { config: { action: 'updateDoc', recordType: 'document' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await docs.patchDocument(writeCtx(request), param(request), parse(DocumentPatch, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.get(`/documents/:id(${KEY})/versions`, { config: READ('document') }, async (request) => await docs.documentVersions(principalOf(request), param(request)))
  app.get(`/documents/:id(${KEY})/versions/:n(\\d{1,6})`, { config: READ('document') }, async (request) => await docs.documentVersion(principalOf(request), param(request), Number(param(request, 'n'))))
  app.get(`/documents/:id(${KEY})/diff`, { config: READ('document') }, async (request) => {
    const q = query(request)
    return await docs.documentDiff(principalOf(request), param(request), { from: num(q.from), to: num(q.to) })
  })

  // WP-5: geri bağlantılar, şablonlar, sunucuda dot çizimi.
  app.get(`/documents/:id(${KEY})/links`, { config: READ('document') }, async (request) => await docs.links(principalOf(request), param(request)))
  app.get(`/documents/:id(${KEY})/backlinks`, { config: READ('document') }, async (request) => await docs.backlinks(principalOf(request), param(request)))
  app.get('/document-templates', { config: READ('document') }, async () => await docs.templates())
  app.post('/render/dot', { config: READ('document') }, async (request) => ({ svg: await renderDot(parse(RenderDotInput, request.body).source) }))

  app.get(`/documents/:id(${KEY})/comments`, { config: READ('document') }, async (request) => await docs.comments(principalOf(request), param(request)))
  app.post(`/documents/:id(${KEY})/comments`, { config: { action: 'addDocComment', recordType: 'document' } }, async (request, reply) => {
    return reply.code(201).send(audited(reply, await docs.addComment(writeCtx(request), param(request), parse(CreateDocumentCommentInput, request.body).text)))
  })

  registerProposalRoutes(app, deps, 'document', 'documents', 'proposeDocChange')

  /* ===================== diyagramlar ===================== */
  app.get('/diagrams', { config: READ('diagram') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListDiagramsQuery, request.query)
    return await docs.listDiagrams(principalOf(request), { project: v.project, cursor: v.cursor, limit: v.limit })
  })

  app.post('/diagrams', { config: { action: 'createDiagram', recordType: 'diagram', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await docs.createDiagram(writeCtx(request), parse(CreateDiagramInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  // Topoloji: şablonlar ve docker compose içe aktarma (CEO).
  app.get('/diagram-templates', { config: READ('diagram') }, async () => await docs.diagramTemplates())
  app.post('/diagrams::from-template', { config: { action: 'createDiagram', recordType: 'diagram', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await docs.createDiagramFromTemplate(writeCtx(request), parse(CreateDiagramFromTemplateInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })
  app.post('/diagrams::from-compose', { config: { action: 'importDiagramCompose', recordType: 'diagram', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await docs.importCompose(writeCtx(request), parse(ComposeImportInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.post('/diagrams::from-drawio', { config: { action: 'importDiagramDrawio', recordType: 'diagram', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await docs.importDrawio(writeCtx(request), parse(DrawioImportInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.get(`/diagrams/:id(${KEY})`, { config: READ('diagram') }, async (request, reply) => {
    const { row, body } = await docs.getDiagram(principalOf(request), param(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.patch(`/diagrams/:id(${KEY})`, { config: { action: 'updateDiagram', recordType: 'diagram' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await docs.patchDiagram(writeCtx(request), param(request), parse(DiagramPatch, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.get(`/diagrams/:id(${KEY})/versions`, { config: READ('diagram') }, async (request) => await docs.diagramVersions(principalOf(request), param(request)))
  app.get(`/diagrams/:id(${KEY})/versions/:n(\\d{1,6})`, { config: READ('diagram') }, async (request) => await docs.diagramVersion(principalOf(request), param(request), Number(param(request, 'n'))))
  app.get(`/diagrams/:id(${KEY})/diff`, { config: READ('diagram') }, async (request) => {
    const q = query(request)
    return await docs.diagramDiff(principalOf(request), param(request), { from: num(q.from), to: num(q.to) })
  })

  app.get(`/diagrams/:id(${KEY})/pins`, { config: READ('diagram') }, async (request) =>
    (await docs.pins(principalOf(request), param(request))).map((p) => ({ id: p.id, diagramId: p.diagram_id, nodeId: p.node_id, edgeId: p.edge_id, questionId: p.question_id, by: p.by, at: p.at })),
  )
  app.post(`/diagrams/:id(${KEY})/pins`, { config: { action: 'createDiagramPin', recordType: 'diagram' } }, async (request, reply) => {
    const p = audited(reply, await docs.addPin(writeCtx(request), param(request), parse(CreateDiagramPinInput, request.body)))
    return reply.code(201).send({ id: p.id, diagramId: p.diagram_id, nodeId: p.node_id, edgeId: p.edge_id, questionId: p.question_id, by: p.by, at: p.at })
  })

  registerProposalRoutes(app, deps, 'diagram', 'diagrams', 'proposeDiagramChange')
}

function registerProposalRoutes(app: FastifyInstance, deps: ApiDeps, kind: Kind, base: 'documents' | 'diagrams', proposeAction: string): void {
  const docs = asAsync(deps.services.docs)

  app.get(`/${base}/:id(${KEY})/proposals`, { config: READ(kind) }, async (request) => await docs.proposals(principalOf(request), kind, param(request)))

  app.post(`/${base}/:id(${KEY})/proposals`, { config: { action: proposeAction, recordType: kind, idem: 'optional' } }, async (request, reply) => {
    const ctx = writeCtx(request)
    const w =
      kind === 'document'
        ? await docs.proposeDocument(ctx, param(request), parse(CreateProposalInput, request.body))
        : await docs.proposeDiagram(ctx, param(request), parse(CreateDiagramProposalInput, request.body))
    return reply.code(201).send(audited(reply, w))
  })

  app.post(`/${base}/:id(${KEY})/proposals/:pid(${ULID})::accept`, { config: { action: 'acceptProposal', recordType: kind } }, async (request, reply) => {
    const match = ifMatchOf(request)
    parse(DecideProposalInput, request.body)
    const { row, proposal: _p } = audited(reply, await docs.decideProposal(writeCtx(request), kind, param(request), param(request, 'pid'), 'accept', match))
    void _p
    setEtag(reply, row.id, row.version)
    return kind === 'document' ? (await docs.getDocument(principalOf(request), row.id)).body : (await docs.getDiagram(principalOf(request), row.id)).body
  })

  app.post(`/${base}/:id(${KEY})/proposals/:pid(${ULID})::reject`, { config: { action: 'rejectProposal', recordType: kind } }, async (request, reply) => {
    parse(DecideProposalInput, request.body)
    return audited(reply, await docs.decideProposal(writeCtx(request), kind, param(request), param(request, 'pid'), 'reject')).proposal
  })
}
