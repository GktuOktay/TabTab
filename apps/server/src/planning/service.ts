import { namedScopeAsync } from '../work/named-scope.js'
import type { z } from 'zod'
import type { CreateDeliveryInput, CreateGoalInput, CreatePhaseInput, CreateReportInput, CreateRequirementInput, CreateRiskInput, CreateWorkPackageInput, DeliveryPatch, GoalPatch, PhasePatch, RequirementPatch, RiskPatch, WorkPackagePatch } from '@tabtab/api-contract'
import {
  checkDeliveryTransition,
  checkObjectiveIndex,
  checkPhaseShape,
  checkPhaseTransition,
  checkRequirementTransition,
  checkRiskScale,
  checkRiskTransition,
  checkWorkPackageTransition,
  findHidden,
  keyFor,
  type Principal,
} from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { forbidden, notFound, ruleViolation, unwrap, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { Scope } from '../core/scope.js'
import type { AsyncTx, Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { actorLabel, auditDiff, guardProjectWriteAsync, mustProjectAsync, visibilityFor } from '../work/common.js'
import { mapPhase } from '../work/mappers.js'
import type { PhaseRow, ProjectRow } from '../work/rows.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
import type { WorkRepo } from '../work/repo.js'
import { PlanningRepo, type DeliveryRow, type GoalRow, type Kind, type ListFilter, type ReportRow, type RequirementRow, type RiskRow, type RowByKind, type WorkPackageRow } from './repo.js'

// Planlama kayıtları servisi (WP-3). Faz, iş paketi, amaç yalnız CEO; ister, risk, teslim, rapor ajan da açar (internal).
// Okumalar `Scope` ile (müşteri görünümünde yalnız müşteriye açık kayıt; teslim ve riskte teknik alanlar boşaltılır).
// Serbest metin yazarken gizli/çift yönlü kontrol karakterlerine karşı denetlenir; hiçbir denetim satırı gövde taşımaz.

const arr = (s: string): string[] => {
  try {
    const v: unknown = JSON.parse(s)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
const json = (a: readonly string[]): string => JSON.stringify(a)

function noHidden(path: string, text: string | undefined | null): void {
  if (!text) return
  const hit = findHidden(text).find((h) => h.kind !== 'html')
  if (hit) throw new AppError(422, 'hidden_characters', 'Hidden characters', 'Hidden or bidirectional control characters are not allowed.', { errors: [{ path, message: hit.kind }] })
}
const cleanAll = (o: Record<string, string | readonly string[] | null | undefined>): void => {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string') noHidden(k, v)
    else if (v) for (const s of v) noHidden(k, s)
  }
}

const base = (r: { id: string; key: string; title: string; phase_id: string | null; project_id: string; visibility: 'customer' | 'internal'; created_at: string; updated_at: string; version: number }) => ({
  id: r.id,
  key: r.key,
  title: r.title,
  phaseId: r.phase_id,
  projectId: r.project_id,
  visibility: r.visibility,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  rowVersion: r.version,
})

export const mapWorkPackage = (r: WorkPackageRow) => ({ ...base(r), status: r.status, paused: r.paused === 1, description: r.description })
export const mapGoal = (r: GoalRow) => ({ ...base(r), status: r.status, purpose: r.purpose, objectives: arr(r.objectives), principles: arr(r.principles), successCriteria: arr(r.success_criteria) })
export const mapRequirement = (r: RequirementRow) => ({ ...base(r), status: r.status, goalId: r.goal_id, objectiveId: r.objective_index, deliveryId: r.delivery_id, acceptance: arr(r.acceptance), requestedBy: r.requested_by })
/** Müşteri görünümünde sahip gösterilmez (sade hal, F-114). */
export const mapRisk = (r: RiskRow, customer: boolean) => ({ ...base(r), status: r.status, probability: r.probability, impact: r.impact, mitigation: r.mitigation, ownerId: customer ? null : r.owner_id })
/** Müşteri görünümünde repo, PR ve CI boştur (yalnız teslim durumu, sürüm ve sürüm notu). */
export const mapDelivery = (r: DeliveryRow, issueIds: string[], customer: boolean) => ({
  ...base(r),
  status: r.status,
  repo: customer ? '' : r.repo,
  pr: customer ? null : r.pr,
  ci: customer ? ('none' as const) : r.ci,
  version: r.release_version,
  releaseNotes: r.release_notes,
  issueIds,
})
export const mapReport = (r: ReportRow) => ({ ...base(r), status: r.status, authorId: r.author_id, body: r.body, attachments: arr(r.attachments), kind: r.kind ?? ('rapor' as const), period: r.period_key ?? null })

type Q = { project?: string[] | undefined; 'f.status'?: string[] | undefined; from?: string | undefined; to?: string | undefined; sort?: Array<{ key: string; dir: 'asc' | 'desc' }> | undefined; cursor?: string | undefined; limit?: number | undefined; 'f.orphan'?: boolean | undefined; 'f.ci'?: string[] | undefined; 'f.author'?: string[] | undefined; 'f.kind'?: string[] | undefined; 'f.q'?: string | undefined; 'f.level'?: string[] | undefined }

export type PlanView = ReturnType<typeof mapWorkPackage> | ReturnType<typeof mapGoal> | ReturnType<typeof mapRequirement> | ReturnType<typeof mapRisk> | ReturnType<typeof mapDelivery> | ReturnType<typeof mapReport> | ReturnType<typeof mapPhase>

const COUNTER: Partial<Record<Kind, string>> = { 'work-packages': 'workPackage', goals: 'goal', requirements: 'requirement', risks: 'risk', deliveries: 'delivery', reports: 'report', phases: 'phase' }
const RECORD_TYPE: Record<Kind, string> = { phases: 'phase', 'work-packages': 'workPackage', goals: 'goal', requirements: 'requirement', risks: 'risk', deliveries: 'delivery', reports: 'report' }

/** `asAsync` genel türlü metotlarda tür bilgisini düşürür: üçü elle yazılır. */
type Store = Omit<Async<PlanningRepo>, 'byRef' | 'raw' | 'list'> & {
  byRef<K extends Kind>(kind: K, scope: Scope, ref: string): Promise<RowByKind[K] | null>
  raw<K extends Kind>(kind: K, id: string): Promise<RowByKind[K] | null>
  list<K extends Kind>(kind: K, scope: Scope, f: ListFilter): Promise<Page<RowByKind[K]>>
}

export class PlanningService {
  readonly repo: PlanningRepo

  constructor(private readonly d: CoreDeps) {
    this.repo = new PlanningRepo(d.db)
  }

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get store(): Store {
    return asAsync(this.repo) as Store
  }

  private get work(): Async<WorkRepo> {
    return asAsync(this.d.repo)
  }

  /* ===================== okuma ===================== */

  private view<K extends Kind>(kind: K, row: RowByKind[K], scope: Scope, issueIds?: Map<string, string[]>): PlanView {
    switch (kind) {
      case 'phases':
        return mapPhase(row as PhaseRow)
      case 'work-packages':
        return mapWorkPackage(row as WorkPackageRow)
      case 'goals':
        return mapGoal(row as GoalRow)
      case 'requirements':
        return mapRequirement(row as RequirementRow)
      case 'risks':
        return mapRisk(row as RiskRow, scope.customer)
      case 'deliveries':
        return mapDelivery(row as DeliveryRow, issueIds?.get((row as DeliveryRow).id) ?? [], scope.customer)
      default:
        return mapReport(row as ReportRow)
    }
  }

  async list(kind: Kind, p: Principal, q: Q): Promise<Page<PlanView>> {
    return this.db.readTx(async () => {
      assertCursorShape(q.cursor)
      // Tam olarak bir proje adlandırıldıysa arşivliyse yalnız CEO görür (REQ-4); çok projeli süzgeçte gizli kalır.
      // `open` (daraltılmamış): proje süzgeci `projects` ile repoda uygulanır; çok projeli kayıtlar (haftalık özet) kapsam daraltmasıyla elenmemeli.
      const { open: scope, ids } = await namedScopeAsync(this.work, p, q.project)
      const f: ListFilter = { projects: ids, status: q['f.status'], from: q.from, to: q.to, sort: q.sort, orphan: q['f.orphan'], ci: q['f.ci'], author: q['f.author'], kind: q['f.kind'], q: q['f.q'], level: q['f.level'], cursor: q.cursor, limit: q.limit }
      const page = await this.store.list(kind, scope, f)
      const links = kind === 'deliveries' ? await this.store.issueIdsOf(scope, page.items.map((r) => r.id)) : undefined
      return { ...page, items: page.items.map((r) => this.view(kind, r, scope, links)) }
    })
  }

  async get<K extends Kind>(kind: K, p: Principal, ref: string): Promise<{ row: RowByKind[K]; body: PlanView }> {
    return this.db.readTx(async () => {
      const scope = Scope.of(p).withArchived() // kimlikle tek kayıt: arşivliyi yalnız CEO açar (REQ-4)
      const row = await this.store.byRef(kind, scope, ref)
      if (!row) throw notFound()
      return { row, body: this.view(kind, row, scope, kind === 'deliveries' ? await this.store.issueIdsOf(scope, [row.id]) : undefined) }
    })
  }

  /* ===================== yazma ortakları ===================== */

  private async baseRow(ctx: WriteCtx, project: ProjectRow, kind: Kind, input: { title: string; visibility?: 'customer' | 'internal' | undefined }) {
    const { clock, ids } = this.d
    const repo = this.work
    const now = clock.nowIso()
    const n = await repo.nextCounter(project.id, COUNTER[kind]!)
    const keyOf = { phases: keyFor.phase, 'work-packages': keyFor.workPackage, goals: keyFor.goal, requirements: keyFor.requirement, risks: keyFor.risk, deliveries: keyFor.delivery, reports: keyFor.report }[kind]
    const prefix = { phases: 'ph', 'work-packages': 'wp', goals: 'gl', requirements: 'rq', risks: 'rk', deliveries: 'dl', reports: 'rp' }[kind]
    return { id: ids.next(prefix), key: keyOf(project.code, n), project_id: project.id, phase_id: null as string | null, title: input.title, visibility: visibilityFor(ctx.principal, input.visibility), created_at: now, updated_at: now, version: 1, archived_at: null, created_by: actorLabel(ctx.principal) }
  }

  private async done<K extends Kind>(tx: AsyncTx, action: string, kind: K, row: RowByKind[K], summary: string, before: Record<string, unknown> | null, after: Record<string, unknown>) {
    await tx.audit({ action, recordType: RECORD_TYPE[kind], recordId: row.id, ...auditDiff(before, after), summary })
  }

  private async cur<K extends Kind>(ctx: WriteCtx, kind: K, ref: string, match: IfMatch): Promise<RowByKind[K]> {
    const row = await this.store.byRef(kind, Scope.of(ctx.principal).forWriteGuard(), ref)
    if (!row) throw notFound()
    // Haftalık özet projesizdir (barındıran proje yalnız teknik): barındıran arşivlense de özetin okundu işareti ve yenilemesi engellenmez.
    if (!(kind === 'reports' && (row as { kind?: string }).kind === 'haftalik_ozet')) await guardProjectWriteAsync(this.work, row)
    assertMatch(match, row)
    return row
  }

  private async phaseCheck(scope: Scope, phaseId: string | null | undefined, projectId: string): Promise<string | null> {
    if (phaseId === undefined || phaseId === null) return null
    if (!await this.store.phaseInProject(scope, phaseId, projectId)) throw validation({ path: 'phaseId', code: 'not_found' })
    return phaseId
  }

  /* ===================== faz ===================== */

  async createPhase(ctx: WriteCtx, input: z.infer<typeof CreatePhaseInput>): Promise<Written<{ row: PhaseRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(this.work, scope, input.projectId)
      cleanAll({ title: input.title, customerSummary: input.customerSummary })
      unwrap(checkPhaseShape({ start: input.start, end: input.end }))
      const status = input.status ?? 'planned'
      if (status === 'done') throw ruleViolation('wrong_stage', 'Yeni faz tamamlanmış olarak açılamaz.')
      const b = await this.baseRow(ctx, project, 'phases', input)
      const row: PhaseRow = { id: b.id, key: b.key, project_id: b.project_id, title: b.title, status, visibility: b.visibility, created_at: b.created_at, updated_at: b.updated_at, version: 1, start: input.start, end: input.end, progress: 0, customer_summary: input.customerSummary ?? '' }
      await this.work.insertPhase({ ...row, created_by: b.created_by })
      if (status === 'active') await this.activate(tx, project.id, row.id)
      await this.done(tx, 'createPhase', 'phases', row, `Faz eklendi: ${row.key}`, null, { key: row.key, status })
      return { row, body: mapPhase(row) }
    })
  }

  /** Projede tek etkin faz: öncekiler tamamsa `done`, değilse `planned`; proje işaretçisi taşınır. */
  private async activate(tx: AsyncTx, projectId: string, phaseId: string): Promise<void> {
    const now = this.d.clock.nowIso()
    for (const other of await this.store.activePhases(projectId)) {
      if (other.id === phaseId) continue
      const to = other.progress >= 100 ? 'done' : 'planned'
      await this.store.update('phases', other.id, { status: to }, now, other.version)
      await tx.audit({ action: 'updatePhase', recordType: 'phase', recordId: other.id, ...auditDiff({ status: 'active' }, { status: to }), summary: `${other.key} etkin fazdan çıktı` })
    }
    await this.work.setActivePhase(projectId, phaseId)
  }

  async patchPhase(ctx: WriteCtx, ref: string, input: z.infer<typeof PhasePatch>, match: IfMatch): Promise<Written<{ row: PhaseRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.cur(ctx, 'phases', ref, match)
      cleanAll({ title: input.title, customerSummary: input.customerSummary })
      const start = input.start ?? cur.start
      const end = input.end ?? cur.end
      let progress = input.progress ?? cur.progress
      unwrap(checkPhaseShape({ start, end, progress }))
      const to = input.status ?? cur.status
      const t = unwrap(checkPhaseTransition(cur.status, to))
      if (t.progress !== undefined) progress = t.progress
      else if (to === 'done' && progress < 100) throw validation({ path: 'progress', code: 'range' })
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.start !== undefined) fields.start = input.start
      if (input.end !== undefined) fields.end = input.end
      if (input.customerSummary !== undefined) fields.customer_summary = input.customerSummary
      if (to !== cur.status) fields.status = to
      if (progress !== cur.progress) fields.progress = progress
      if (!Object.keys(fields).length) return { row: cur, body: mapPhase(cur) }
      const now = this.d.clock.nowIso()
      await this.store.update('phases', cur.id, fields, now, cur.version)
      if (to === 'active' && cur.status !== 'active') await this.activate(tx, cur.project_id, cur.id)
      const row = (await this.store.raw('phases', cur.id))!
      await this.done(tx, 'updatePhase', 'phases', row, `${row.key} güncellendi`, { status: cur.status, progress: cur.progress, start: cur.start, end: cur.end }, { status: row.status, progress: row.progress, start: row.start, end: row.end })
      return { row, body: mapPhase(row) }
    })
  }

  /* ===================== iş paketi ===================== */

  async createWorkPackage(ctx: WriteCtx, input: z.infer<typeof CreateWorkPackageInput>): Promise<Written<{ row: WorkPackageRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(this.work, scope, input.projectId)
      cleanAll({ title: input.title, description: input.description })
      const b = await this.baseRow(ctx, project, 'work-packages', input)
      const row: WorkPackageRow = { ...b, phase_id: await this.phaseCheck(scope, input.phaseId, project.id), status: 'planned', description: input.description ?? '', paused: 0 }
      await this.store.insert('work-packages', row)
      await this.done(tx, 'createWorkPackage', 'work-packages', row, `İş paketi eklendi: ${row.key}`, null, { key: row.key })
      return { row, body: mapWorkPackage(row) }
    })
  }

  async patchWorkPackage(ctx: WriteCtx, ref: string, input: z.infer<typeof WorkPackagePatch>, match: IfMatch): Promise<Written<{ row: WorkPackageRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.cur(ctx, 'work-packages', ref, match)
      cleanAll({ title: input.title, description: input.description })
      const to = input.status ?? cur.status
      unwrap(checkWorkPackageTransition(cur.status, to))
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.description !== undefined) fields.description = input.description
      if (input.phaseId !== undefined) fields.phase_id = await this.phaseCheck(Scope.of(ctx.principal), input.phaseId, cur.project_id)
      if (to !== cur.status) fields.status = to
      if (input.paused !== undefined && (input.paused ? 1 : 0) !== cur.paused) fields.paused = input.paused ? 1 : 0
      if (!Object.keys(fields).length) return { row: cur, body: mapWorkPackage(cur) }
      await this.store.update('work-packages', cur.id, fields, this.d.clock.nowIso(), cur.version)
      const row = (await this.store.raw('work-packages', cur.id))!
      await this.done(tx, 'updateWorkPackage', 'work-packages', row, `${row.key} güncellendi`, { status: cur.status, paused: cur.paused }, { status: row.status, paused: row.paused })
      return { row, body: mapWorkPackage(row) }
    })
  }

  /* ===================== amaç ===================== */

  async createGoal(ctx: WriteCtx, input: z.infer<typeof CreateGoalInput>): Promise<Written<{ row: GoalRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(this.work, scope, input.projectId)
      cleanAll({ title: input.title, purpose: input.purpose, objectives: input.objectives, principles: input.principles, successCriteria: input.successCriteria })
      if (await this.store.goalOfProject(project.id)) throw ruleViolation('wrong_stage', 'Projede zaten bir amaç kaydı var; güncelleyin.')
      const b = await this.baseRow(ctx, project, 'goals', { title: input.title ?? 'Amaç', visibility: input.visibility })
      const row: GoalRow = { ...b, status: 'active', purpose: input.purpose, objectives: json(input.objectives), principles: json(input.principles), success_criteria: json(input.successCriteria) }
      await this.store.insert('goals', row)
      await this.done(tx, 'upsertGoal', 'goals', row, `Amaç eklendi: ${row.key}`, null, { key: row.key, objectives: input.objectives.length })
      return { row, body: mapGoal(row) }
    })
  }

  async patchGoal(ctx: WriteCtx, ref: string, input: z.infer<typeof GoalPatch>, match: IfMatch): Promise<Written<{ row: GoalRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.cur(ctx, 'goals', ref, match)
      cleanAll({ title: input.title, purpose: input.purpose, objectives: input.objectives, principles: input.principles, successCriteria: input.successCriteria })
      // Hedef kısaltılırken bir isterin bağlı olduğu sıra silinemez.
      if (input.objectives && await this.store.maxObjectiveIndex(cur.id) >= input.objectives.length) throw validation({ path: 'objectives', code: 'in_use' })
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.purpose !== undefined) fields.purpose = input.purpose
      if (input.objectives !== undefined) fields.objectives = json(input.objectives)
      if (input.principles !== undefined) fields.principles = json(input.principles)
      if (input.successCriteria !== undefined) fields.success_criteria = json(input.successCriteria)
      await this.store.update('goals', cur.id, fields, this.d.clock.nowIso(), cur.version)
      const row = (await this.store.raw('goals', cur.id))!
      await this.done(tx, 'updateGoal', 'goals', row, `${row.key} güncellendi`, { fields: Object.keys(fields).length }, { fields: Object.keys(fields) })
      return { row, body: mapGoal(row) }
    })
  }

  /* ===================== ister ===================== */

  /** Hedef ve sıra: hedef aynı projede görünür bir amaç; sıra amaçtaki hedef sayısı içinde. */
  private async goalLink(scope: Scope, projectId: string, goalId: string | null | undefined, objective: number | null | undefined): Promise<{ goal_id: string | null; objective_index: number | null }> {
    if (goalId === null || goalId === undefined) {
      if (objective !== null && objective !== undefined) throw validation({ path: 'objectiveId', code: 'goal_required' })
      return { goal_id: null, objective_index: null }
    }
    const g = await this.store.goalInProject(scope, goalId, projectId)
    if (!g) throw validation({ path: 'goalId', code: 'not_found' })
    unwrap(checkObjectiveIndex(objective ?? null, arr(g.objectives).length))
    return { goal_id: g.id, objective_index: objective ?? null }
  }

  async createRequirement(ctx: WriteCtx, input: z.infer<typeof CreateRequirementInput>): Promise<Written<{ row: RequirementRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(this.work, scope, input.projectId)
      cleanAll({ title: input.title, acceptance: input.acceptance })
      const link = await this.goalLink(scope, project.id, input.goalId, input.objectiveId)
      const b = await this.baseRow(ctx, project, 'requirements', input)
      const row: RequirementRow = { ...b, status: 'new', ...link, delivery_id: null, acceptance: json(input.acceptance), requested_by: actorLabel(ctx.principal) }
      await this.store.insert('requirements', row)
      await this.done(tx, 'createRequirement', 'requirements', row, `İster eklendi: ${row.key}`, null, { key: row.key, goal: link.goal_id !== null })
      return { row, body: mapRequirement(row) }
    })
  }

  /**
   * Ajan durum sınırı: CEO kararı olan durumlara ajan geçemez ve onlardan çıkaramaz. İster: `rejected`/`delivered` (teslim kabul edilince
   * kendiliğinden `delivered` olur); risk: `accepted` (riski kabul CEO'nun kararı); teslim: `delivered` (nihai kabul).
   */
  private agentStatusGuard(ctx: WriteCtx, kind: 'requirements' | 'risks' | 'deliveries', from: string, to: string): void {
    if (ctx.principal.kind !== 'agent' || from === to) return
    const ceoOnly: Record<typeof kind, readonly string[]> = { requirements: ['rejected', 'delivered'], risks: ['accepted'], deliveries: ['delivered'] }
    if (ceoOnly[kind].includes(to) || ceoOnly[kind].includes(from)) throw forbidden('agent_not_allowed', `Ajan bu kaydı ${from} durumundan ${to} durumuna geçiremez (CEO kararı).`)
  }

  async patchRequirement(ctx: WriteCtx, ref: string, input: z.infer<typeof RequirementPatch>, match: IfMatch): Promise<Written<{ row: RequirementRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await this.cur(ctx, 'requirements', ref, match)
      cleanAll({ title: input.title, acceptance: input.acceptance })
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.acceptance !== undefined) fields.acceptance = json(input.acceptance)
      if (input.goalId !== undefined || input.objectiveId !== undefined) {
        const goalId = input.goalId !== undefined ? input.goalId : cur.goal_id
        // Hedef değişirse eski sıra geçersizdir: açıkça verilmedikçe sıfırlanır.
        const objective = input.objectiveId !== undefined ? input.objectiveId : input.goalId !== undefined && input.goalId !== cur.goal_id ? null : cur.objective_index
        const link = await this.goalLink(scope, cur.project_id, goalId, objective)
        fields.goal_id = link.goal_id
        fields.objective_index = link.objective_index
      }
      let deliveryId = cur.delivery_id
      if (input.deliveryId !== undefined) {
        if (input.deliveryId !== null && !await this.store.deliveryInProject(scope, input.deliveryId, cur.project_id)) throw validation({ path: 'deliveryId', code: 'not_found' })
        deliveryId = input.deliveryId === null ? null : (await this.store.deliveryInProject(scope, input.deliveryId, cur.project_id))!.id
        fields.delivery_id = deliveryId
      }
      const to = input.status ?? cur.status
      this.agentStatusGuard(ctx, 'requirements', cur.status, to)
      unwrap(checkRequirementTransition(cur.status, to, { deliveryId }))
      if (to !== cur.status) fields.status = to
      if (!Object.keys(fields).length) return { row: cur, body: mapRequirement(cur) }
      await this.store.update('requirements', cur.id, fields, this.d.clock.nowIso(), cur.version)
      const row = (await this.store.raw('requirements', cur.id))!
      await this.done(tx, 'updateRequirement', 'requirements', row, `${row.key} güncellendi`, { status: cur.status, goalId: cur.goal_id, deliveryId: cur.delivery_id }, { status: row.status, goalId: row.goal_id, deliveryId: row.delivery_id })
      return { row, body: mapRequirement(row) }
    })
  }

  /* ===================== risk ===================== */

  async createRisk(ctx: WriteCtx, input: z.infer<typeof CreateRiskInput>): Promise<Written<{ row: RiskRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const project = await mustProjectAsync(this.work, Scope.of(ctx.principal), input.projectId)
      cleanAll({ title: input.title, mitigation: input.mitigation, ownerId: input.ownerId })
      unwrap(checkRiskScale(input))
      const b = await this.baseRow(ctx, project, 'risks', input)
      const row: RiskRow = { ...b, status: 'open', probability: input.probability, impact: input.impact, mitigation: input.mitigation, owner_id: input.ownerId ?? null }
      await this.store.insert('risks', row)
      await this.done(tx, 'createRisk', 'risks', row, `Risk eklendi: ${row.key}`, null, { key: row.key, probability: row.probability, impact: row.impact })
      return { row, body: mapRisk(row, false) }
    })
  }

  async patchRisk(ctx: WriteCtx, ref: string, input: z.infer<typeof RiskPatch>, match: IfMatch): Promise<Written<{ row: RiskRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.cur(ctx, 'risks', ref, match)
      cleanAll({ title: input.title, mitigation: input.mitigation, ownerId: input.ownerId })
      unwrap(checkRiskScale(input))
      const to = input.status ?? cur.status
      this.agentStatusGuard(ctx, 'risks', cur.status, to)
      unwrap(checkRiskTransition(cur.status, to))
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.probability !== undefined) fields.probability = input.probability
      if (input.impact !== undefined) fields.impact = input.impact
      if (input.mitigation !== undefined) fields.mitigation = input.mitigation
      if (input.ownerId !== undefined) fields.owner_id = input.ownerId
      if (to !== cur.status) fields.status = to
      if (!Object.keys(fields).length) return { row: cur, body: mapRisk(cur, false) }
      await this.store.update('risks', cur.id, fields, this.d.clock.nowIso(), cur.version)
      const row = (await this.store.raw('risks', cur.id))!
      await this.done(tx, 'updateRisk', 'risks', row, `${row.key} güncellendi`, { status: cur.status, probability: cur.probability, impact: cur.impact }, { status: row.status, probability: row.probability, impact: row.impact })
      return { row, body: mapRisk(row, false) }
    })
  }

  /* ===================== teslim ===================== */

  private async issueSet(scope: Scope, projectId: string, ids: readonly string[]): Promise<string[]> {
    const unique = [...new Set(ids)]
    const found = await this.store.issuesInProject(scope, unique, projectId)
    if (found.length !== unique.length) throw validation({ path: 'issueIds', code: 'not_found' })
    return unique
  }

  async createDelivery(ctx: WriteCtx, input: z.infer<typeof CreateDeliveryInput>): Promise<Written<{ row: DeliveryRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(this.work, scope, input.projectId)
      cleanAll({ title: input.title, repo: input.repo, pr: input.pr, version: input.version, releaseNotes: input.releaseNotes })
      const issues = await this.issueSet(scope, project.id, input.issueIds)
      const b = await this.baseRow(ctx, project, 'deliveries', input)
      const row: DeliveryRow = { ...b, status: 'planned', repo: input.repo, pr: input.pr ?? null, ci: input.ci, release_version: input.version, release_notes: input.releaseNotes }
      await this.store.insert('deliveries', row)
      await this.store.setDeliveryIssues(row.id, issues)
      await this.done(tx, 'createDelivery', 'deliveries', row, `Teslim eklendi: ${row.key}`, null, { key: row.key, issues: issues.length })
      return { row, body: mapDelivery(row, issues, false) }
    })
  }

  async patchDelivery(ctx: WriteCtx, ref: string, input: z.infer<typeof DeliveryPatch>, match: IfMatch): Promise<Written<{ row: DeliveryRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await this.cur(ctx, 'deliveries', ref, match)
      cleanAll({ title: input.title, repo: input.repo, pr: input.pr, version: input.version, releaseNotes: input.releaseNotes })
      const issues = input.issueIds !== undefined ? await this.issueSet(scope, cur.project_id, input.issueIds) : null
      const to = input.status ?? cur.status
      const ci = input.ci ?? cur.ci
      this.agentStatusGuard(ctx, 'deliveries', cur.status, to)
      unwrap(checkDeliveryTransition(cur.status, to, { ci, linkedIssues: issues ? issues.length : await this.store.linkedIssueCount(cur.id) }))
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.repo !== undefined) fields.repo = input.repo
      if (input.pr !== undefined) fields.pr = input.pr
      if (input.ci !== undefined) fields.ci = input.ci
      if (input.version !== undefined) fields.release_version = input.version
      if (input.releaseNotes !== undefined) fields.release_notes = input.releaseNotes
      if (to !== cur.status) fields.status = to
      if (!Object.keys(fields).length && !issues) return { row: cur, body: mapDelivery(cur, (await this.store.issueIdsOf(scope, [cur.id])).get(cur.id) ?? [], false) }
      const now = this.d.clock.nowIso()
      await this.store.update('deliveries', cur.id, fields, now, cur.version)
      if (issues) await this.store.setDeliveryIssues(cur.id, issues)
      // Teslim edilince ona bağlı isterler de teslim edilmiş olur.
      if (to === 'delivered' && cur.status !== 'delivered') {
        for (const r of await this.store.requirementsByDelivery(cur.id)) {
          if (r.status === 'planned' || r.status === 'in_progress') {
            await this.store.update('requirements', r.id, { status: 'delivered' }, now, r.version)
            await tx.audit({ action: 'updateRequirement', recordType: 'requirement', recordId: r.id, ...auditDiff({ status: r.status }, { status: 'delivered' }), summary: `${r.key} teslim edildi` })
          }
        }
      }
      const row = (await this.store.raw('deliveries', cur.id))!
      await this.done(tx, 'updateDelivery', 'deliveries', row, `${row.key} güncellendi`, { status: cur.status, ci: cur.ci }, { status: row.status, ci: row.ci, issues: issues?.length })
      return { row, body: mapDelivery(row, (await this.store.issueIdsOf(scope, [row.id])).get(row.id) ?? [], false) }
    })
  }

  /* ===================== rapor ===================== */

  async createReport(ctx: WriteCtx, input: z.infer<typeof CreateReportInput>): Promise<Written<{ row: ReportRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const project = await mustProjectAsync(this.work, Scope.of(ctx.principal), input.projectId)
      cleanAll({ title: input.title, body: input.body, attachments: input.attachments })
      const b = await this.baseRow(ctx, project, 'reports', input)
      const row: ReportRow = { ...b, status: 'unread', author_id: actorLabel(ctx.principal), body: input.body, attachments: json(input.attachments), read_at: null }
      await this.store.insert('reports', row)
      await this.done(tx, 'createReport', 'reports', row, `Rapor eklendi: ${row.key}`, null, { key: row.key, size: row.body.length })
      // WP-13 (WP-3 eksiği): ajan raporu CEO'ya bildirim olur (başlık ajan metni: iç başlık).
      if (ctx.principal.kind === 'agent') await this.d.notifications.notifyAsync({ event: 'agent_report', title: `Yeni rapor: ${row.title}`, meta: `${row.author_id} · ${row.key}`, projectId: project.id, record: { type: 'report', id: row.id, visibility: row.visibility }, toPath: '/raporlar', internalTitle: true })
      return { row, body: mapReport(row) }
    })
  }

  /** CEO okudu: okunmuş rapor no-op'tur (idempotent). */
  async markReportRead(ctx: WriteCtx, ref: string, match: IfMatch): Promise<Written<{ row: ReportRow; body: PlanView }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.cur(ctx, 'reports', ref, match)
      if (cur.status === 'read') return { row: cur, body: mapReport(cur) }
      const now = this.d.clock.nowIso()
      await this.store.update('reports', cur.id, { status: 'read', read_at: now }, now, cur.version)
      const row = (await this.store.raw('reports', cur.id))!
      await this.done(tx, 'markReportRead', 'reports', row, `${row.key} okundu`, { status: 'unread' }, { status: 'read' })
      return { row, body: mapReport(row) }
    })
  }
}
