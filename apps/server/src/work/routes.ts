import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  BulkIssuesInput,
  CreateCommentInput,
  CreateCycleInput,
  CreateIssueInput,
  CreateLabelInput,
  CreateModuleInput,
  CreateProjectInput,
  CreateProjectLinkInput,
  CreateRelationInput,
  CyclePatch,
  IssuePatch,
  ListIssuesQuery,
  ModulePatch,
  MoveIssueInput,
  ProjectListQuery,
  ProjectPatch,
  SetParentInput,
  ActivityQuery,
  UpdateStateInput,
} from '@tabtab/api-contract'
import type { Principal } from '@tabtab/domain'
import type { z } from 'zod'
import { assertCursorShape } from '../core/paging.js'
import { ifMatchOf, setEtag, type IfMatch } from '../core/etag.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { asAsync, type Async } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { AppError } from '../http/problem.js'
import { parse } from '../http/route-kit.js'
import type { mapCycle, mapModule } from './mappers.js'
import type { ProjectService } from './projects.js'
import type { WindowRow } from './rows.js'

// Çekirdek kaynak uçları (spec-0001 §8.2 "Projeler, iş yapısı" ve "İşler"; T-16, T-17). Yetki matrisi `config.action` ile
// api.ts preHandler'ında uygulanır (ajan CEO-only eylemde 403, kapsam eksikse 403); burada yalnız ayrıştırma, servis
// çağrısı ve yanıt başlıkları (ETag, X-Audit-Id) vardır. Rota yazımı: `/issues/{id}:move` → `/issues/:id(re)::move`.

/** `Async<T>` aşırı yüklemede yalnız son imzayı tutar; bu iki metot elle yazılır. */
interface AsyncWindows {
  createWindow(kind: 'cycle', ctx: WriteCtx, input: z.infer<typeof CreateCycleInput>): Promise<Written<ReturnType<typeof mapCycle>>>
  createWindow(kind: 'module', ctx: WriteCtx, input: z.infer<typeof CreateModuleInput>): Promise<Written<ReturnType<typeof mapModule>>>
  patchWindow(kind: 'cycle', ctx: WriteCtx, id: string, input: z.infer<typeof CyclePatch>, match: IfMatch): Promise<Written<{ row: WindowRow; view: ReturnType<typeof mapCycle> }>>
  patchWindow(kind: 'module', ctx: WriteCtx, id: string, input: z.infer<typeof ModulePatch>, match: IfMatch): Promise<Written<{ row: WindowRow; view: ReturnType<typeof mapModule> }>>
}

const KEY = '[A-Za-z0-9-]{1,40}'
const PROJ = '[A-Za-z0-9]{2,26}'
const READ = (recordType: string, idParam = 'id') => ({ action: 'readRecords', recordType, idParam }) as const

function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.')
  return request.principal
}

const writeCtx = (request: FastifyRequest): WriteCtx => ({ principal: principalOf(request), requestId: request.id })

/** `X-Audit-Id` yalnız bir denetim satırı yazıldıysa (no-op yazmaz, K-20). */
function audited<T>(reply: FastifyReply, w: Written<T>): T {
  if (w.auditId) reply.header('x-audit-id', w.auditId)
  return w.value
}

const q = (request: FastifyRequest): Record<string, unknown> => (request.query ?? {}) as Record<string, unknown>
const id = (request: FastifyRequest, name = 'id'): string => (request.params as Record<string, string>)[name]!

export function registerWorkRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const projects = asAsync(deps.services.projects) as Omit<Async<ProjectService>, keyof AsyncWindows> & AsyncWindows
  const issues = asAsync(deps.services.issues)

  /* ===================== projeler ===================== */

  app.get('/projects', { config: READ('project') }, async (request) => {
    assertCursorShape(q(request).cursor)
    // `includeArchived=true` yalnız CEO'da etkilidir; ajanda ve müşteri görünümünde servis katmanı yok sayar (spec-0018 K-4).
    return await projects.list(principalOf(request), parse(ProjectListQuery, request.query))
  })

  // Statik yol `/projects/:id` parametrikinden önceliklidir; proje kimlikleri/kodları büyük harf ya da ULID olduğundan `meta` ile çakışmaz.
  app.get('/projects/meta', { config: READ('project') }, async (request) => await projects.meta(principalOf(request)))

  app.post('/projects', { config: { action: 'createProject', recordType: 'project', idem: 'optional' } }, async (request, reply) => {
    const w = await projects.create(writeCtx(request), parse(CreateProjectInput, request.body))
    const body = audited(reply, w)
    setEtag(reply, body.id, body.rowVersion)
    return reply.code(201).send(body)
  })

  app.get(`/projects/:id(${PROJ})`, { config: READ('project') }, async (request, reply) => {
    const { row, body } = await projects.get(principalOf(request), id(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  // Arşivleme önizlemesi (spec-0018 REQ-9): yalnız CEO (ajan 403, preHandler `readArchivePreview`); yalnız bilgi.
  app.get(`/projects/:id(${PROJ})/archive-preview`, { config: { action: 'readArchivePreview', recordType: 'project' } }, async (request) => await projects.archivePreview(principalOf(request), id(request)))

  app.patch(`/projects/:id(${PROJ})`, { config: { action: 'updateProject', recordType: 'project', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const input = parse(ProjectPatch, request.body)
    const { row, view } = audited(reply, await projects.patch(writeCtx(request), id(request), input, match))
    setEtag(reply, row.id, row.version)
    return view
  })

  for (const [path, fn] of [
    ['states', 'states'],
    ['labels', 'labels'],
    ['cycles', 'cycles'],
    ['modules', 'modules'],
    ['phases', 'phases'],
  ] as const) {
    app.get(`/projects/:id(${PROJ})/${path}`, { config: READ('project') }, async (request) => await projects[fn](principalOf(request), id(request)))
  }

  app.patch(`/projects/:id(${PROJ})/states/:stateId(${KEY})`, { config: { action: 'updateState', recordType: 'project' } }, async (request, reply) => {
    const input = parse(UpdateStateInput, request.body)
    return audited(reply, await projects.setStateWip(writeCtx(request), id(request), id(request, 'stateId'), input.wipLimit))
  })

  app.post(`/projects/:id(${PROJ})/links`, { config: { action: 'addProjectLink', recordType: 'project' } }, async (request, reply) => {
    const body = audited(reply, await projects.addLink(writeCtx(request), id(request), parse(CreateProjectLinkInput, request.body)))
    return reply.code(201).send(body)
  })

  app.delete(`/projects/:id(${PROJ})/links/:linkId(${KEY})`, { config: { action: 'removeProjectLink', recordType: 'project' } }, async (request, reply) => {
    audited(reply, await projects.removeLink(writeCtx(request), id(request), id(request, 'linkId')))
    return reply.code(204).send()
  })

  /* ===================== etiket, cycle, modül ===================== */

  app.post('/labels', { config: { action: 'createLabel', recordType: 'label', idem: 'create' } }, async (request, reply) => {
    const body = audited(reply, await projects.createLabel(writeCtx(request), parse(CreateLabelInput, request.body)))
    return reply.code(201).send(body)
  })

  app.post('/cycles', { config: { action: 'createCycle', recordType: 'cycle', idem: 'create' } }, async (request, reply) => {
    const body = audited(reply, await projects.createWindow('cycle', writeCtx(request), parse(CreateCycleInput, request.body)))
    setEtag(reply, body.id, body.rowVersion)
    return reply.code(201).send(body)
  })

  app.post('/modules', { config: { action: 'createModule', recordType: 'module', idem: 'create' } }, async (request, reply) => {
    const body = audited(reply, await projects.createWindow('module', writeCtx(request), parse(CreateModuleInput, request.body)))
    setEtag(reply, body.id, body.rowVersion)
    return reply.code(201).send(body)
  })

  app.patch(`/cycles/:id(${KEY})`, { config: { action: 'updateCycle', recordType: 'cycle', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const input = parse(CyclePatch, request.body)
    const { row, view } = audited(reply, await projects.patchWindow('cycle', writeCtx(request), id(request), input, match))
    setEtag(reply, row.id, row.version)
    return view
  })

  app.patch(`/modules/:id(${KEY})`, { config: { action: 'updateModule', recordType: 'module', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const input = parse(ModulePatch, request.body)
    const { row, view } = audited(reply, await projects.patchWindow('module', writeCtx(request), id(request), input, match))
    setEtag(reply, row.id, row.version)
    return view
  })

  app.delete(`/cycles/:id(${KEY})`, { config: { action: 'deleteCycle', recordType: 'cycle' } }, async (request, reply) => {
    audited(reply, await projects.deleteWindow('cycle', writeCtx(request), id(request), ifMatchOf(request)))
    return reply.code(204).send()
  })

  app.delete(`/modules/:id(${KEY})`, { config: { action: 'deleteModule', recordType: 'module' } }, async (request, reply) => {
    audited(reply, await projects.deleteWindow('module', writeCtx(request), id(request), ifMatchOf(request)))
    return reply.code(204).send()
  })

  /* ===================== işler ===================== */

  app.get('/issues', { config: READ('issue') }, async (request) => {
    const raw = q(request)
    assertCursorShape(raw.cursor)
    const v = parse(ListIssuesQuery, request.query)
    return await issues.list(principalOf(request), {
      project: v.project,
      status: v['f.status'],
      assignee: v['f.assignee'],
      label: v['f.label'],
      cycle: v['f.cycle'],
      module: v['f.module'],
      q: v['f.q'],
      priority: v['f.priority'],
      from: v.from,
      to: v.to,
      overdue: v['f.overdue'],
      root: v['f.root'],
      parent: v['f.parent'],
      cond: v['f.cond'],
      sort: v.sort,
      archived: v.archived,
      cursor: v.cursor,
      limit: v.limit,
    })
  })

  app.post('/issues', { config: { action: 'createIssue', recordType: 'issue', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await issues.create(writeCtx(request), parse(CreateIssueInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.get(`/issues/:id(${KEY})`, { config: READ('issue') }, async (request, reply) => {
    const { row, body } = await issues.get(principalOf(request), id(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.get(`/issues/:id(${KEY})/activity`, { config: READ('issue') }, async (request) => {
    assertCursorShape(q(request).cursor, 1)
    return await issues.feed(principalOf(request), id(request), parse(ActivityQuery, request.query))
  })

  app.patch(`/issues/:id(${KEY})`, { config: { action: 'updateIssue', recordType: 'issue', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const input = parse(IssuePatch, request.body)
    const { row, body, changed } = audited(reply, await issues.patch(writeCtx(request), id(request), input, match))
    setEtag(reply, row.id, row.version)
    return { issue: body, changed }
  })

  app.post(`/issues/:id(${KEY})::move`, { config: { action: 'moveIssue', recordType: 'issue', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const input = parse(MoveIssueInput, request.body)
    const { row, body } = audited(reply, await issues.move(writeCtx(request), id(request), input, match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post('/issues::bulk', { config: { action: 'bulkUpdate', recordType: 'issue', idem: 'optional' } }, async (request, reply) => {
    const ctx = writeCtx(request)
    const { written, skipped } = await issues.bulk(ctx, parse(BulkIssuesInput, request.body))
    await issues.auditSkipped(ctx, skipped)
    return audited(reply, written)
  })

  app.post(`/issues/:id(${KEY})::archive`, { config: { action: 'archiveIssue', recordType: 'issue', idem: 'optional' } }, async (request, reply) => {
    const { row, body } = audited(reply, await issues.archive(writeCtx(request), id(request), ifMatchOf(request)))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/issues/:id(${KEY})::set-parent`, { config: { action: 'setIssueParent', recordType: 'issue', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const input = parse(SetParentInput, request.body)
    const { row, body } = audited(reply, await issues.setParent(writeCtx(request), id(request), input, match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/issues/:id(${KEY})/relations`, { config: { action: 'addRelation', recordType: 'issue' } }, async (request, reply) => {
    const body = audited(reply, await issues.addRelation(writeCtx(request), id(request), parse(CreateRelationInput, request.body)))
    return reply.code(201).send(body)
  })

  app.delete(`/issues/:id(${KEY})/relations/:targetId(${KEY})`, { config: { action: 'removeRelation', recordType: 'issue' } }, async (request, reply) => {
    audited(reply, await issues.removeRelation(writeCtx(request), id(request), id(request, 'targetId')))
    return reply.code(204).send()
  })

  app.post(`/issues/:id(${KEY})/comments`, { config: { action: 'addIssueComment', recordType: 'issue' } }, async (request, reply) => {
    const body = audited(reply, await issues.addComment(writeCtx(request), id(request), parse(CreateCommentInput, request.body)))
    return reply.code(201).send(body)
  })
}
