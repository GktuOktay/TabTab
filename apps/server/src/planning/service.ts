import { namedScope } from '../work/named-scope.js'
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
import type { Tx, Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { actorLabel, auditDiff, guardProjectWrite, mustProject, visibilityFor } from '../work/common.js'
import { mapPhase } from '../work/mappers.js'
import type { PhaseRow, ProjectRow } from '../work/rows.js'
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

export class PlanningService {
  readonly repo: PlanningRepo

  constructor(private readonly d: CoreDeps) {
    this.repo = new PlanningRepo(d.db)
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

  list(kind: Kind, p: Principal, q: Q): Page<PlanView> {
    assertCursorShape(q.cursor)
    // Tam olarak bir proje adlandırıldıysa arşivliyse yalnız CEO görür (REQ-4); çok projeli süzgeçte gizli kalır.
    // `open` (daraltılmamış): proje süzgeci `projects` ile repoda uygulanır; çok projeli kayıtlar (haftalık özet) kapsam daraltmasıyla elenmemeli.
    const { open: scope, ids } = namedScope(this.d.repo, p, q.project)
    const f: ListFilter = { projects: ids, status: q['f.status'], from: q.from, to: q.to, sort: q.sort, orphan: q['f.orphan'], ci: q['f.ci'], author: q['f.author'], kind: q['f.kind'], q: q['f.q'], level: q['f.level'], cursor: q.cursor, limit: q.limit }
    const page = this.repo.list(kind, scope, f)
    const links = kind === 'deliveries' ? this.repo.issueIdsOf(scope, page.items.map((r) => r.id)) : undefined
    return { ...page, items: page.items.map((r) => this.view(kind, r, scope, links)) }
  }

  get<K extends Kind>(kind: K, p: Principal, ref: string): { row: RowByKind[K]; body: PlanView } {
    const scope = Scope.of(p).withArchived() // kimlikle tek kayıt: arşivliyi yalnız CEO açar (REQ-4)
    const row = this.repo.byRef(kind, scope, ref)
    if (!row) throw notFound()
    return { row, body: this.view(kind, row, scope, kind === 'deliveries' ? this.repo.issueIdsOf(scope, [row.id]) : undefined) }
  }

  /* ===================== yazma ortakları ===================== */

  private baseRow(ctx: WriteCtx, project: ProjectRow, kind: Kind, input: { title: string; visibility?: 'customer' | 'internal' | undefined }) {
    const { clock, ids, repo } = this.d
    const now = clock.nowIso()
    const n = repo.nextCounter(project.id, COUNTER[kind]!)
    const keyOf = { phases: keyFor.phase, 'work-packages': keyFor.workPackage, goals: keyFor.goal, requirements: keyFor.requirement, risks: keyFor.risk, deliveries: keyFor.delivery, reports: keyFor.report }[kind]
    const prefix = { phases: 'ph', 'work-packages': 'wp', goals: 'gl', requirements: 'rq', risks: 'rk', deliveries: 'dl', reports: 'rp' }[kind]
    return { id: ids.next(prefix), key: keyOf(project.code, n), project_id: project.id, phase_id: null as string | null, title: input.title, visibility: visibilityFor(ctx.principal, input.visibility), created_at: now, updated_at: now, version: 1, archived_at: null, created_by: actorLabel(ctx.principal) }
  }

  private done<K extends Kind>(tx: Tx, action: string, kind: K, row: RowByKind[K], summary: string, before: Record<string, unknown> | null, after: Record<string, unknown>) {
    tx.audit({ action, recordType: RECORD_TYPE[kind], recordId: row.id, ...auditDiff(before, after), summary })
  }

  private cur<K extends Kind>(ctx: WriteCtx, kind: K, ref: string, match: IfMatch): RowByKind[K] {
    const row = this.repo.byRef(kind, Scope.of(ctx.principal).forWriteGuard(), ref)
    if (!row) throw notFound()
    // Haftalık özet projesizdir (barındıran proje yalnız teknik): barındıran arşivlense de özetin okundu işareti ve yenilemesi engellenmez.
    if (!(kind === 'reports' && (row as { kind?: string }).kind === 'haftalik_ozet')) guardProjectWrite(this.d.repo, row)
    assertMatch(match, row)
    return row
  }

  private phaseCheck(scope: Scope, phaseId: string | null | undefined, projectId: string): string | null {
    if (phaseId === undefined || phaseId === null) return null
    if (!this.repo.phaseInProject(scope, phaseId, projectId)) throw validation({ path: 'phaseId', code: 'not_found' })
    return phaseId
  }

  /* ===================== faz ===================== */

  createPhase(ctx: WriteCtx, input: z.infer<typeof CreatePhaseInput>): Written<{ row: PhaseRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = mustProject(this.d.repo, scope, input.projectId)
      cleanAll({ title: input.title, customerSummary: input.customerSummary })
      unwrap(checkPhaseShape({ start: input.start, end: input.end }))
      const status = input.status ?? 'planned'
      if (status === 'done') throw ruleViolation('wrong_stage', 'Yeni faz tamamlanmış olarak açılamaz.')
      const b = this.baseRow(ctx, project, 'phases', input)
      const row: PhaseRow = { id: b.id, key: b.key, project_id: b.project_id, title: b.title, status, visibility: b.visibility, created_at: b.created_at, updated_at: b.updated_at, version: 1, start: input.start, end: input.end, progress: 0, customer_summary: input.customerSummary ?? '' }
      this.d.repo.insertPhase({ ...row, created_by: b.created_by })
      if (status === 'active') this.activate(tx, project.id, row.id)
      this.done(tx, 'createPhase', 'phases', row, `Faz eklendi: ${row.key}`, null, { key: row.key, status })
      return { row, body: mapPhase(row) }
    })
  }

  /** Projede tek etkin faz: öncekiler tamamsa `done`, değilse `planned`; proje işaretçisi taşınır. */
  private activate(tx: Tx, projectId: string, phaseId: string): void {
    const now = this.d.clock.nowIso()
    for (const other of this.repo.activePhases(projectId)) {
      if (other.id === phaseId) continue
      const to = other.progress >= 100 ? 'done' : 'planned'
      this.repo.update('phases', other.id, { status: to }, now)
      tx.audit({ action: 'updatePhase', recordType: 'phase', recordId: other.id, ...auditDiff({ status: 'active' }, { status: to }), summary: `${other.key} etkin fazdan çıktı` })
    }
    this.d.repo.setActivePhase(projectId, phaseId)
  }

  patchPhase(ctx: WriteCtx, ref: string, input: z.infer<typeof PhasePatch>, match: IfMatch): Written<{ row: PhaseRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const cur = this.cur(ctx, 'phases', ref, match)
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
      this.repo.update('phases', cur.id, fields, now)
      if (to === 'active' && cur.status !== 'active') this.activate(tx, cur.project_id, cur.id)
      const row = this.repo.raw('phases', cur.id)!
      this.done(tx, 'updatePhase', 'phases', row, `${row.key} güncellendi`, { status: cur.status, progress: cur.progress, start: cur.start, end: cur.end }, { status: row.status, progress: row.progress, start: row.start, end: row.end })
      return { row, body: mapPhase(row) }
    })
  }

  /* ===================== iş paketi ===================== */

  createWorkPackage(ctx: WriteCtx, input: z.infer<typeof CreateWorkPackageInput>): Written<{ row: WorkPackageRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = mustProject(this.d.repo, scope, input.projectId)
      cleanAll({ title: input.title, description: input.description })
      const b = this.baseRow(ctx, project, 'work-packages', input)
      const row: WorkPackageRow = { ...b, phase_id: this.phaseCheck(scope, input.phaseId, project.id), status: 'planned', description: input.description ?? '', paused: 0 }
      this.repo.insert('work-packages', row)
      this.done(tx, 'createWorkPackage', 'work-packages', row, `İş paketi eklendi: ${row.key}`, null, { key: row.key })
      return { row, body: mapWorkPackage(row) }
    })
  }

  patchWorkPackage(ctx: WriteCtx, ref: string, input: z.infer<typeof WorkPackagePatch>, match: IfMatch): Written<{ row: WorkPackageRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const cur = this.cur(ctx, 'work-packages', ref, match)
      cleanAll({ title: input.title, description: input.description })
      const to = input.status ?? cur.status
      unwrap(checkWorkPackageTransition(cur.status, to))
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.description !== undefined) fields.description = input.description
      if (input.phaseId !== undefined) fields.phase_id = this.phaseCheck(Scope.of(ctx.principal), input.phaseId, cur.project_id)
      if (to !== cur.status) fields.status = to
      if (input.paused !== undefined && (input.paused ? 1 : 0) !== cur.paused) fields.paused = input.paused ? 1 : 0
      if (!Object.keys(fields).length) return { row: cur, body: mapWorkPackage(cur) }
      this.repo.update('work-packages', cur.id, fields, this.d.clock.nowIso())
      const row = this.repo.raw('work-packages', cur.id)!
      this.done(tx, 'updateWorkPackage', 'work-packages', row, `${row.key} güncellendi`, { status: cur.status, paused: cur.paused }, { status: row.status, paused: row.paused })
      return { row, body: mapWorkPackage(row) }
    })
  }

  /* ===================== amaç ===================== */

  createGoal(ctx: WriteCtx, input: z.infer<typeof CreateGoalInput>): Written<{ row: GoalRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = mustProject(this.d.repo, scope, input.projectId)
      cleanAll({ title: input.title, purpose: input.purpose, objectives: input.objectives, principles: input.principles, successCriteria: input.successCriteria })
      if (this.repo.goalOfProject(project.id)) throw ruleViolation('wrong_stage', 'Projede zaten bir amaç kaydı var; güncelleyin.')
      const b = this.baseRow(ctx, project, 'goals', { title: input.title ?? 'Amaç', visibility: input.visibility })
      const row: GoalRow = { ...b, status: 'active', purpose: input.purpose, objectives: json(input.objectives), principles: json(input.principles), success_criteria: json(input.successCriteria) }
      this.repo.insert('goals', row)
      this.done(tx, 'upsertGoal', 'goals', row, `Amaç eklendi: ${row.key}`, null, { key: row.key, objectives: input.objectives.length })
      return { row, body: mapGoal(row) }
    })
  }

  patchGoal(ctx: WriteCtx, ref: string, input: z.infer<typeof GoalPatch>, match: IfMatch): Written<{ row: GoalRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const cur = this.cur(ctx, 'goals', ref, match)
      cleanAll({ title: input.title, purpose: input.purpose, objectives: input.objectives, principles: input.principles, successCriteria: input.successCriteria })
      // Hedef kısaltılırken bir isterin bağlı olduğu sıra silinemez.
      if (input.objectives && this.repo.maxObjectiveIndex(cur.id) >= input.objectives.length) throw validation({ path: 'objectives', code: 'in_use' })
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.purpose !== undefined) fields.purpose = input.purpose
      if (input.objectives !== undefined) fields.objectives = json(input.objectives)
      if (input.principles !== undefined) fields.principles = json(input.principles)
      if (input.successCriteria !== undefined) fields.success_criteria = json(input.successCriteria)
      this.repo.update('goals', cur.id, fields, this.d.clock.nowIso())
      const row = this.repo.raw('goals', cur.id)!
      this.done(tx, 'updateGoal', 'goals', row, `${row.key} güncellendi`, { fields: Object.keys(fields).length }, { fields: Object.keys(fields) })
      return { row, body: mapGoal(row) }
    })
  }

  /* ===================== ister ===================== */

  /** Hedef ve sıra: hedef aynı projede görünür bir amaç; sıra amaçtaki hedef sayısı içinde. */
  private goalLink(scope: Scope, projectId: string, goalId: string | null | undefined, objective: number | null | undefined): { goal_id: string | null; objective_index: number | null } {
    if (goalId === null || goalId === undefined) {
      if (objective !== null && objective !== undefined) throw validation({ path: 'objectiveId', code: 'goal_required' })
      return { goal_id: null, objective_index: null }
    }
    const g = this.repo.goalInProject(scope, goalId, projectId)
    if (!g) throw validation({ path: 'goalId', code: 'not_found' })
    unwrap(checkObjectiveIndex(objective ?? null, arr(g.objectives).length))
    return { goal_id: g.id, objective_index: objective ?? null }
  }

  createRequirement(ctx: WriteCtx, input: z.infer<typeof CreateRequirementInput>): Written<{ row: RequirementRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = mustProject(this.d.repo, scope, input.projectId)
      cleanAll({ title: input.title, acceptance: input.acceptance })
      const link = this.goalLink(scope, project.id, input.goalId, input.objectiveId)
      const b = this.baseRow(ctx, project, 'requirements', input)
      const row: RequirementRow = { ...b, status: 'new', ...link, delivery_id: null, acceptance: json(input.acceptance), requested_by: actorLabel(ctx.principal) }
      this.repo.insert('requirements', row)
      this.done(tx, 'createRequirement', 'requirements', row, `İster eklendi: ${row.key}`, null, { key: row.key, goal: link.goal_id !== null })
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

  patchRequirement(ctx: WriteCtx, ref: string, input: z.infer<typeof RequirementPatch>, match: IfMatch): Written<{ row: RequirementRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = this.cur(ctx, 'requirements', ref, match)
      cleanAll({ title: input.title, acceptance: input.acceptance })
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.acceptance !== undefined) fields.acceptance = json(input.acceptance)
      if (input.goalId !== undefined || input.objectiveId !== undefined) {
        const goalId = input.goalId !== undefined ? input.goalId : cur.goal_id
        // Hedef değişirse eski sıra geçersizdir: açıkça verilmedikçe sıfırlanır.
        const objective = input.objectiveId !== undefined ? input.objectiveId : input.goalId !== undefined && input.goalId !== cur.goal_id ? null : cur.objective_index
        const link = this.goalLink(scope, cur.project_id, goalId, objective)
        fields.goal_id = link.goal_id
        fields.objective_index = link.objective_index
      }
      let deliveryId = cur.delivery_id
      if (input.deliveryId !== undefined) {
        if (input.deliveryId !== null && !this.repo.deliveryInProject(scope, input.deliveryId, cur.project_id)) throw validation({ path: 'deliveryId', code: 'not_found' })
        deliveryId = input.deliveryId === null ? null : this.repo.deliveryInProject(scope, input.deliveryId, cur.project_id)!.id
        fields.delivery_id = deliveryId
      }
      const to = input.status ?? cur.status
      this.agentStatusGuard(ctx, 'requirements', cur.status, to)
      unwrap(checkRequirementTransition(cur.status, to, { deliveryId }))
      if (to !== cur.status) fields.status = to
      if (!Object.keys(fields).length) return { row: cur, body: mapRequirement(cur) }
      this.repo.update('requirements', cur.id, fields, this.d.clock.nowIso())
      const row = this.repo.raw('requirements', cur.id)!
      this.done(tx, 'updateRequirement', 'requirements', row, `${row.key} güncellendi`, { status: cur.status, goalId: cur.goal_id, deliveryId: cur.delivery_id }, { status: row.status, goalId: row.goal_id, deliveryId: row.delivery_id })
      return { row, body: mapRequirement(row) }
    })
  }

  /* ===================== risk ===================== */

  createRisk(ctx: WriteCtx, input: z.infer<typeof CreateRiskInput>): Written<{ row: RiskRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const project = mustProject(this.d.repo, Scope.of(ctx.principal), input.projectId)
      cleanAll({ title: input.title, mitigation: input.mitigation, ownerId: input.ownerId })
      unwrap(checkRiskScale(input))
      const b = this.baseRow(ctx, project, 'risks', input)
      const row: RiskRow = { ...b, status: 'open', probability: input.probability, impact: input.impact, mitigation: input.mitigation, owner_id: input.ownerId ?? null }
      this.repo.insert('risks', row)
      this.done(tx, 'createRisk', 'risks', row, `Risk eklendi: ${row.key}`, null, { key: row.key, probability: row.probability, impact: row.impact })
      return { row, body: mapRisk(row, false) }
    })
  }

  patchRisk(ctx: WriteCtx, ref: string, input: z.infer<typeof RiskPatch>, match: IfMatch): Written<{ row: RiskRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const cur = this.cur(ctx, 'risks', ref, match)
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
      this.repo.update('risks', cur.id, fields, this.d.clock.nowIso())
      const row = this.repo.raw('risks', cur.id)!
      this.done(tx, 'updateRisk', 'risks', row, `${row.key} güncellendi`, { status: cur.status, probability: cur.probability, impact: cur.impact }, { status: row.status, probability: row.probability, impact: row.impact })
      return { row, body: mapRisk(row, false) }
    })
  }

  /* ===================== teslim ===================== */

  private issueSet(scope: Scope, projectId: string, ids: readonly string[]): string[] {
    const unique = [...new Set(ids)]
    const found = this.repo.issuesInProject(scope, unique, projectId)
    if (found.length !== unique.length) throw validation({ path: 'issueIds', code: 'not_found' })
    return unique
  }

  createDelivery(ctx: WriteCtx, input: z.infer<typeof CreateDeliveryInput>): Written<{ row: DeliveryRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = mustProject(this.d.repo, scope, input.projectId)
      cleanAll({ title: input.title, repo: input.repo, pr: input.pr, version: input.version, releaseNotes: input.releaseNotes })
      const issues = this.issueSet(scope, project.id, input.issueIds)
      const b = this.baseRow(ctx, project, 'deliveries', input)
      const row: DeliveryRow = { ...b, status: 'planned', repo: input.repo, pr: input.pr ?? null, ci: input.ci, release_version: input.version, release_notes: input.releaseNotes }
      this.repo.insert('deliveries', row)
      this.repo.setDeliveryIssues(row.id, issues)
      this.done(tx, 'createDelivery', 'deliveries', row, `Teslim eklendi: ${row.key}`, null, { key: row.key, issues: issues.length })
      return { row, body: mapDelivery(row, issues, false) }
    })
  }

  patchDelivery(ctx: WriteCtx, ref: string, input: z.infer<typeof DeliveryPatch>, match: IfMatch): Written<{ row: DeliveryRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = this.cur(ctx, 'deliveries', ref, match)
      cleanAll({ title: input.title, repo: input.repo, pr: input.pr, version: input.version, releaseNotes: input.releaseNotes })
      const issues = input.issueIds !== undefined ? this.issueSet(scope, cur.project_id, input.issueIds) : null
      const to = input.status ?? cur.status
      const ci = input.ci ?? cur.ci
      this.agentStatusGuard(ctx, 'deliveries', cur.status, to)
      unwrap(checkDeliveryTransition(cur.status, to, { ci, linkedIssues: issues ? issues.length : this.repo.linkedIssueCount(cur.id) }))
      const fields: Record<string, string | number | null> = {}
      if (input.title !== undefined) fields.title = input.title
      if (input.repo !== undefined) fields.repo = input.repo
      if (input.pr !== undefined) fields.pr = input.pr
      if (input.ci !== undefined) fields.ci = input.ci
      if (input.version !== undefined) fields.release_version = input.version
      if (input.releaseNotes !== undefined) fields.release_notes = input.releaseNotes
      if (to !== cur.status) fields.status = to
      if (!Object.keys(fields).length && !issues) return { row: cur, body: mapDelivery(cur, this.repo.issueIdsOf(scope, [cur.id]).get(cur.id) ?? [], false) }
      const now = this.d.clock.nowIso()
      this.repo.update('deliveries', cur.id, fields, now)
      if (issues) this.repo.setDeliveryIssues(cur.id, issues)
      // Teslim edilince ona bağlı isterler de teslim edilmiş olur.
      if (to === 'delivered' && cur.status !== 'delivered') {
        for (const r of this.repo.requirementsByDelivery(cur.id)) {
          if (r.status === 'planned' || r.status === 'in_progress') {
            this.repo.update('requirements', r.id, { status: 'delivered' }, now)
            tx.audit({ action: 'updateRequirement', recordType: 'requirement', recordId: r.id, ...auditDiff({ status: r.status }, { status: 'delivered' }), summary: `${r.key} teslim edildi` })
          }
        }
      }
      const row = this.repo.raw('deliveries', cur.id)!
      this.done(tx, 'updateDelivery', 'deliveries', row, `${row.key} güncellendi`, { status: cur.status, ci: cur.ci }, { status: row.status, ci: row.ci, issues: issues?.length })
      return { row, body: mapDelivery(row, this.repo.issueIdsOf(scope, [row.id]).get(row.id) ?? [], false) }
    })
  }

  /* ===================== rapor ===================== */

  createReport(ctx: WriteCtx, input: z.infer<typeof CreateReportInput>): Written<{ row: ReportRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const project = mustProject(this.d.repo, Scope.of(ctx.principal), input.projectId)
      cleanAll({ title: input.title, body: input.body, attachments: input.attachments })
      const b = this.baseRow(ctx, project, 'reports', input)
      const row: ReportRow = { ...b, status: 'unread', author_id: actorLabel(ctx.principal), body: input.body, attachments: json(input.attachments), read_at: null }
      this.repo.insert('reports', row)
      this.done(tx, 'createReport', 'reports', row, `Rapor eklendi: ${row.key}`, null, { key: row.key, size: row.body.length })
      // WP-13 (WP-3 eksiği): ajan raporu CEO'ya bildirim olur (başlık ajan metni: iç başlık).
      if (ctx.principal.kind === 'agent') this.d.notifications.notify({ event: 'agent_report', title: `Yeni rapor: ${row.title}`, meta: `${row.author_id} · ${row.key}`, projectId: project.id, record: { type: 'report', id: row.id, visibility: row.visibility }, toPath: '/raporlar', internalTitle: true })
      return { row, body: mapReport(row) }
    })
  }

  /** CEO okudu: okunmuş rapor no-op'tur (idempotent). */
  markReportRead(ctx: WriteCtx, ref: string, match: IfMatch): Written<{ row: ReportRow; body: PlanView }> {
    return this.d.uow.write(ctx, (tx) => {
      const cur = this.cur(ctx, 'reports', ref, match)
      if (cur.status === 'read') return { row: cur, body: mapReport(cur) }
      const now = this.d.clock.nowIso()
      this.repo.update('reports', cur.id, { status: 'read', read_at: now }, now)
      const row = this.repo.raw('reports', cur.id)!
      this.done(tx, 'markReportRead', 'reports', row, `${row.key} okundu`, { status: 'unread' }, { status: 'read' })
      return { row, body: mapReport(row) }
    })
  }
}
