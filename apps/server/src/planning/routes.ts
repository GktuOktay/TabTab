import type { FastifyInstance } from 'fastify'
import type { z } from 'zod'
import {
  CreateDeliveryInput,
  CreateGoalInput,
  CreatePhaseInput,
  CreateReportInput,
  CreateRequirementInput,
  CreateRiskInput,
  CreateWorkPackageInput,
  DeliveryPatch,
  GoalPatch,
  ListByProjectQuery,
  ListDeliveriesQuery,
  ListPhasesQuery,
  ListReportsQuery,
  ListRequirementsQuery,
  ListRisksQuery,
  ListWorkPackagesQuery,
  PhasePatch,
  RequirementPatch,
  RiskPatch,
  WorkPackagePatch,
} from '@tabtab/api-contract'
import { ifMatchOf, setEtag, type IfMatch } from '../core/etag.js'
import { assertCursorShape } from '../core/paging.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, query, READ, writeCtx } from '../http/route-util.js'
import type { Kind } from './repo.js'

// WP-3: faz, iş paketi, amaç, ister, risk, teslim, rapor uçları. Yetki matrisi `domain/authz.ts`: faz/iş paketi/amaç yalnız
// CEO; ister, risk, teslim ve rapor ajan da açar (internal); güncelleme (PATCH) ve okundu işareti yalnız CEO.

type Result = { row: { id: string; version: number }; body: unknown }

export function registerPlanningRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const planning = asAsync(deps.services.planning)

  const read = <S extends z.ZodType>(kind: Kind, record: string, schema: S) => {
    app.get(`/${kind}`, { config: READ(record) }, async (request) => {
      assertCursorShape(query(request).cursor)
      return await planning.list(kind, principalOf(request), parse(schema, request.query) as never)
    })
    app.get(`/${kind}/:id(${KEY})`, { config: READ(record) }, async (request, reply) => {
      const { row, body } = await planning.get(kind, principalOf(request), param(request))
      setEtag(reply, row.id, row.version)
      return body
    })
  }

  const create = <S extends z.ZodType>(kind: Kind, action: string, record: string, schema: S, run: (ctx: WriteCtx, input: z.infer<S>) => Promise<Written<Result>>) => {
    app.post(`/${kind}`, { config: { action, recordType: record, idem: 'create' } }, async (request, reply) => {
      const { row, body } = audited(reply, await run(writeCtx(request), parse(schema, request.body)))
      setEtag(reply, row.id, row.version)
      return reply.code(201).send(body)
    })
  }

  const patch = <S extends z.ZodType>(kind: Kind, action: string, record: string, schema: S, run: (ctx: WriteCtx, ref: string, input: z.infer<S>, match: IfMatch) => Promise<Written<Result>>) => {
    app.patch(`/${kind}/:id(${KEY})`, { config: { action, recordType: record, idem: 'optional' } }, async (request, reply) => {
      const match = ifMatchOf(request)
      const { row, body } = audited(reply, await run(writeCtx(request), param(request), parse(schema, request.body), match))
      setEtag(reply, row.id, row.version)
      return body
    })
  }

  read('phases', 'phase', ListPhasesQuery)
  create('phases', 'createPhase', 'phase', CreatePhaseInput, (c, i) => planning.createPhase(c, i))
  patch('phases', 'updatePhase', 'phase', PhasePatch, (c, r, i, m) => planning.patchPhase(c, r, i, m))

  read('work-packages', 'workPackage', ListWorkPackagesQuery)
  create('work-packages', 'createWorkPackage', 'workPackage', CreateWorkPackageInput, (c, i) => planning.createWorkPackage(c, i))
  patch('work-packages', 'updateWorkPackage', 'workPackage', WorkPackagePatch, (c, r, i, m) => planning.patchWorkPackage(c, r, i, m))

  read('goals', 'goal', ListByProjectQuery)
  create('goals', 'upsertGoal', 'goal', CreateGoalInput, (c, i) => planning.createGoal(c, i))
  patch('goals', 'updateGoal', 'goal', GoalPatch, (c, r, i, m) => planning.patchGoal(c, r, i, m))

  read('requirements', 'requirement', ListRequirementsQuery)
  create('requirements', 'createRequirement', 'requirement', CreateRequirementInput, (c, i) => planning.createRequirement(c, i))
  patch('requirements', 'updateRequirement', 'requirement', RequirementPatch, (c, r, i, m) => planning.patchRequirement(c, r, i, m))

  read('risks', 'risk', ListRisksQuery)
  create('risks', 'createRisk', 'risk', CreateRiskInput, (c, i) => planning.createRisk(c, i))
  patch('risks', 'updateRisk', 'risk', RiskPatch, (c, r, i, m) => planning.patchRisk(c, r, i, m))

  read('deliveries', 'delivery', ListDeliveriesQuery)
  create('deliveries', 'createDelivery', 'delivery', CreateDeliveryInput, (c, i) => planning.createDelivery(c, i))
  patch('deliveries', 'updateDelivery', 'delivery', DeliveryPatch, (c, r, i, m) => planning.patchDelivery(c, r, i, m))

  read('reports', 'report', ListReportsQuery)
  create('reports', 'createReport', 'report', CreateReportInput, (c, i) => planning.createReport(c, i))
  // POST /reports/:id::mark-read: arşivli projenin düz raporunda 409 project_archived (REQ-6); haftalık özet projesiz sayılır, işaretlenir.
  app.post(`/reports/:id(${KEY})::mark-read`, { config: { action: 'markReportRead', recordType: 'report', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await planning.markReportRead(writeCtx(request), param(request), match))
    setEtag(reply, row.id, row.version)
    return body
  })
}
