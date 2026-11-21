import type { z } from 'zod'
import type { CreateCycleInput, CreateLabelInput, CreateModuleInput, CreateProjectInput, CreateProjectLinkInput, CyclePatch, ModulePatch, ProjectPatch } from '@tabtab/api-contract'
import { checkCreateProject, checkLabelName, changedFields, keyFor, planScaffold, type Principal } from '@tabtab/domain'
import { notFound, unwrap, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { auditDiff, actorLabel, mustProject, visibilityFor, type WorkDeps } from './common.js'
import { mapCycle, mapLabel, mapModule, mapPhase, mapProject, mapProjectDetail, mapState } from './mappers.js'
import type { ProjectRow, WindowRow } from './rows.js'

// Projeler, durumlar, etiketler, cycle, modül, faz, proje bağlantıları (T-16; K-13, K-25, K-26, K-27).

type ProjectView = ReturnType<typeof mapProject>

const projectAudit = (p: ProjectRow) => ({ code: p.code, title: p.title, status: p.status, startDate: p.start_date, targetDate: p.target_date, customerName: p.customer_name, visibility: p.visibility, repo: p.repo, color: p.color, tags: p.tags })

export class ProjectService {
  constructor(private readonly d: WorkDeps) {}

  /* ---------- okuma ---------- */

  list(p: Principal, q: { cursor?: string | undefined; limit?: number | undefined }): Page<ProjectView> {
    assertCursorShape(q.cursor, 1)
    const scope = Scope.of(p)
    const page = this.d.repo.listProjects(scope, q)
    return { ...page, items: page.items.map((r) => mapProject(r, this.d.repo.projectLinks(r.id), scope)) }
  }

  get(p: Principal, ref: string) {
    const scope = Scope.of(p)
    const row = mustProject(this.d.repo, scope, ref)
    return { row, body: mapProjectDetail(row, this.d.repo.projectLinks(row.id), scope) }
  }

  /** Görünür tüm projelerin durum/etiket/cycle/modülü tek çağrıda (`GET /projects/meta`); kapsam ve görünürlük tek tek uçlarla aynı. */
  meta(p: Principal) {
    const scope = Scope.of(p)
    const out = { states: [] as ReturnType<typeof mapState>[], labels: [] as ReturnType<typeof mapLabel>[], cycles: [] as ReturnType<typeof mapCycle>[], modules: [] as ReturnType<typeof mapModule>[] }
    let cursor: string | undefined
    do {
      const page = this.d.repo.listProjects(scope, { cursor, limit: 200 })
      for (const r of page.items) {
        out.states.push(...this.d.repo.listStates(scope, r.id).map(mapState))
        out.labels.push(...this.d.repo.listLabels(scope, r.id).map(mapLabel))
        out.cycles.push(...this.d.repo.listWindows('cycle', scope, r.id).map(mapCycle))
        out.modules.push(...this.d.repo.listWindows('module', scope, r.id).map(mapModule))
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return out
  }

  states(p: Principal, ref: string) {
    const scope = Scope.of(p)
    return this.d.repo.listStates(scope, mustProject(this.d.repo, scope, ref).id).map(mapState)
  }

  /** Kanban WIP sınırı (yalnız CEO; `null` kaldırır). */
  setStateWip(ctx: WriteCtx, ref: string, stateId: string, wipLimit: number | null): Written<ReturnType<typeof mapState>> {
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = mustProject(this.d.repo, scope, ref)
      const st = this.d.repo.stateById(project.id, stateId)
      if (!st) throw notFound()
      if ((st.wip_limit ?? null) !== wipLimit) {
        this.d.repo.setStateWip(st.id, wipLimit)
        tx.audit({ action: 'updateState', recordType: 'project', recordId: project.id, ...auditDiff({ state: st.slug, wipLimit: st.wip_limit ?? null }, { state: st.slug, wipLimit }), summary: `${project.code} ${st.name} WIP sınırı: ${wipLimit ?? 'yok'}` })
      }
      return mapState({ ...st, wip_limit: wipLimit })
    })
  }

  labels(p: Principal, ref: string) {
    const scope = Scope.of(p)
    return this.d.repo.listLabels(scope, mustProject(this.d.repo, scope, ref).id).map(mapLabel)
  }

  phases(p: Principal, ref: string) {
    const scope = Scope.of(p)
    return this.d.repo.listPhases(scope, mustProject(this.d.repo, scope, ref).id).map(mapPhase)
  }

  cycles(p: Principal, ref: string) {
    const scope = Scope.of(p)
    return this.d.repo.listWindows('cycle', scope, mustProject(this.d.repo, scope, ref).id).map(mapCycle)
  }

  modules(p: Principal, ref: string) {
    const scope = Scope.of(p)
    return this.d.repo.listWindows('module', scope, mustProject(this.d.repo, scope, ref).id).map(mapModule)
  }

  /* ---------- proje yazma (yalnız CEO, K-27) ---------- */

  create(ctx: WriteCtx, input: z.infer<typeof CreateProjectInput>): Written<ReturnType<typeof this.createdView>> {
    const { repo, clock, ids } = this.d
    return this.d.uow.write(ctx, (tx) => {
      unwrap(checkCreateProject({ code: input.code, title: input.title, startDate: input.startDate, targetDate: input.targetDate }, repo.takenProjectCodes()))
      const now = clock.nowIso()
      const id = ids.next('pr')
      const row: ProjectRow & { created_by: string } = {
        id,
        code: input.code,
        title: input.title,
        description: input.description ?? '',
        status: 'active',
        start_date: input.startDate,
        target_date: input.targetDate,
        active_phase_id: null,
        visibility: visibilityFor(ctx.principal, input.visibility),
        customer_name: input.customerName ?? '',
        color: '#6366f1',
        repo: '',
        tags: '[]',
        created_at: now,
        updated_at: now,
        version: 1,
        archived_at: null,
        created_by: actorLabel(ctx.principal),
      }
      repo.insertProject(row)
      // `scaffoldMissing` (K-27): yedi durum, varsayılan etiketler, ilk faz, sayaçlar.
      const plan = planScaffold(input)
      repo.initCounters(id, plan.counters)
      for (const s of plan.states) repo.insertState({ id: ids.next('st'), project_id: id, slug: s.slug, name: s.name, color: s.color, position: s.position })
      for (const l of plan.labels) repo.insertLabel({ id: ids.next('lb'), project_id: id, name: l.name, color: l.color })
      const phaseId = ids.next('ph')
      repo.insertPhase({ id: phaseId, key: keyFor.phase(input.code, repo.nextCounter(id, 'phase')), project_id: id, title: plan.phase.title, status: plan.phase.status, visibility: row.visibility, created_at: now, updated_at: now, created_by: actorLabel(ctx.principal), start: plan.phase.start, end: plan.phase.end, progress: 0, customer_summary: '' })
      repo.setActivePhase(id, phaseId)
      const created = repo.projectByRef(Scope.of({ kind: 'system', job: 'scaffold' }), id)!
      tx.audit({ action: 'createProject', recordType: 'project', recordId: id, ...auditDiff(null, projectAudit(created)), summary: `Proje oluşturuldu: ${input.code}` })
      return this.createdView(created)
    })
  }

  private createdView(row: ProjectRow) {
    const scope = Scope.of({ kind: 'system', job: 'view' })
    return { ...mapProject(row, [], scope), states: this.d.repo.listStates(scope, row.id).map(mapState), labels: this.d.repo.listLabels(scope, row.id).map(mapLabel), phases: this.d.repo.listPhases(scope, row.id).map(mapPhase) }
  }

  patch(ctx: WriteCtx, ref: string, input: z.infer<typeof ProjectPatch>, match: IfMatch): Written<{ row: ProjectRow; view: ProjectView }> {
    const { repo, clock } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = mustProject(repo, scope, ref)
      assertMatch(match, cur)
      const links = repo.projectLinks(cur.id)
      const current = { title: cur.title, description: cur.description, status: cur.status, startDate: cur.start_date, targetDate: cur.target_date, customerName: cur.customer_name, repo: cur.repo, color: cur.color, tags: JSON.parse(cur.tags) as string[], externalLinks: links.map((l) => ({ label: l.label, url: l.url })) }
      const changed = changedFields(current, input as Partial<typeof current>)
      if (!changed.length) return { row: cur, view: mapProject(cur, links, scope) }
      const start = input.startDate ?? cur.start_date
      const target = input.targetDate ?? cur.target_date
      if (target < start) throw validation({ path: 'targetDate', code: 'range' })
      const f: Record<string, string | number | null> = {}
      if (changed.includes('title')) f.title = input.title!
      if (changed.includes('description')) f.description = input.description!
      if (changed.includes('status')) {
        f.status = input.status!
        f.archived_at = input.status === 'archived' ? clock.nowIso() : null
      }
      if (changed.includes('startDate')) f.start_date = input.startDate!
      if (changed.includes('targetDate')) f.target_date = input.targetDate!
      if (changed.includes('customerName')) f.customer_name = input.customerName!
      if (changed.includes('repo')) f.repo = input.repo!
      if (changed.includes('color')) f.color = input.color!
      if (changed.includes('tags')) f.tags = JSON.stringify(input.tags!)
      repo.update('project', cur.id, f, clock.nowIso())
      if (changed.includes('externalLinks')) {
        repo.deleteAllLinks(cur.id)
        for (const l of input.externalLinks!) repo.insertLink({ id: this.d.ids.next('pl'), project_id: cur.id, label: l.label, url: l.url })
      }
      const row = repo.projectByRef(scope, cur.id)!
      tx.audit({ action: 'updateProject', recordType: 'project', recordId: cur.id, ...auditDiff(projectAudit(cur), projectAudit(row)), summary: `Proje güncellendi: ${cur.code} (${changed.join(', ')})`, payload: { changed } })
      return { row, view: mapProject(row, repo.projectLinks(row.id), scope) }
    })
  }

  addLink(ctx: WriteCtx, ref: string, input: z.infer<typeof CreateProjectLinkInput>): Written<ReturnType<ProjectService['get']>['body']> {
    const { repo } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = mustProject(repo, scope, ref)
      const id = this.d.ids.next('pl')
      repo.insertLink({ id, project_id: p.id, label: input.label, url: input.url })
      tx.audit({ action: 'addProjectLink', recordType: 'project', recordId: p.id, after: JSON.stringify({ label: input.label, url: input.url }), summary: `Proje bağlantısı eklendi: ${p.code}` })
      return mapProjectDetail(p, repo.projectLinks(p.id), scope)
    })
  }

  removeLink(ctx: WriteCtx, ref: string, linkId: string): Written<null> {
    const { repo } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = mustProject(repo, scope, ref)
      if (repo.deleteLink(p.id, linkId) === 0) throw notFound()
      tx.audit({ action: 'removeProjectLink', recordType: 'project', recordId: p.id, before: JSON.stringify({ linkId }), summary: `Proje bağlantısı silindi: ${p.code}` })
      return null
    })
  }

  /* ---------- etiket (K-26) ---------- */

  createLabel(ctx: WriteCtx, input: z.infer<typeof CreateLabelInput>) {
    const { repo } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = mustProject(repo, scope, input.projectId)
      unwrap(checkLabelName(repo.listLabels(scope, p.id).map((l) => ({ projectId: l.project_id, name: l.name })), p.id, input.name))
      const row = { id: this.d.ids.next('lb'), project_id: p.id, name: input.name, color: input.color }
      repo.insertLabel(row)
      tx.audit({ action: 'createLabel', recordType: 'label', recordId: row.id, after: JSON.stringify({ projectId: p.id, name: row.name, color: row.color }), summary: `Etiket oluşturuldu: ${row.name}` })
      return mapLabel(row)
    })
  }

  /* ---------- cycle ve modül (K-25) ---------- */

  createWindow(kind: 'cycle', ctx: WriteCtx, input: z.infer<typeof CreateCycleInput>): Written<ReturnType<typeof mapCycle>>
  createWindow(kind: 'module', ctx: WriteCtx, input: z.infer<typeof CreateModuleInput>): Written<ReturnType<typeof mapModule>>
  createWindow(kind: 'cycle' | 'module', ctx: WriteCtx, input: z.infer<typeof CreateCycleInput> | z.infer<typeof CreateModuleInput>): Written<unknown> {
    const { repo, clock, ids } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = mustProject(repo, scope, input.projectId)
      const mod = input as z.infer<typeof CreateModuleInput>
      const fields: Array<{ path: string; code: string }> = []
      if (kind === 'module' && mod.phaseId && repo.listPhases(Scope.of({ kind: 'system', job: 'ref' }), p.id).every((f) => f.id !== mod.phaseId)) fields.push({ path: 'phaseId', code: 'not_found' })
      if (kind === 'module' && mod.lead && mod.lead !== 'ceo' && !repo.agentExists(mod.lead)) fields.push({ path: 'lead', code: 'not_found' })
      if (fields.length) throw validation(...fields)
      const now = clock.nowIso()
      const row: WindowRow & { created_by: string } = {
        id: ids.next(kind === 'cycle' ? 'cy' : 'md'),
        key: keyFor[kind](p.code, repo.nextCounter(p.id, kind)),
        project_id: p.id,
        phase_id: kind === 'module' ? (mod.phaseId ?? null) : null,
        title: input.name,
        status: 'planned',
        visibility: visibilityFor(ctx.principal, input.visibility),
        created_at: now,
        updated_at: now,
        version: 1,
        start: input.start,
        end: input.end,
        description: input.description ?? '',
        lead: kind === 'module' ? (mod.lead ?? null) : null,
        created_by: actorLabel(ctx.principal),
      }
      repo.insertWindow(kind, row)
      tx.audit({ action: kind === 'cycle' ? 'createCycle' : 'createModule', recordType: kind, recordId: row.id, after: JSON.stringify({ key: row.key, name: row.title, start: row.start, end: row.end }), summary: `${kind === 'cycle' ? 'Cycle' : 'Modül'} oluşturuldu: ${row.key}` })
      return kind === 'cycle' ? mapCycle(row) : mapModule(row)
    })
  }

  patchWindow(kind: 'cycle', ctx: WriteCtx, id: string, input: z.infer<typeof CyclePatch>, match: IfMatch): Written<{ row: WindowRow; view: ReturnType<typeof mapCycle> }>
  patchWindow(kind: 'module', ctx: WriteCtx, id: string, input: z.infer<typeof ModulePatch>, match: IfMatch): Written<{ row: WindowRow; view: ReturnType<typeof mapModule> }>
  patchWindow(kind: 'cycle' | 'module', ctx: WriteCtx, id: string, input: z.infer<typeof CyclePatch> & z.infer<typeof ModulePatch>, match: IfMatch): Written<{ row: WindowRow; view: unknown }> {
    const { repo, clock } = this.d
    const map = kind === 'cycle' ? mapCycle : mapModule
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = repo.windowByRef(kind, scope, id)
      if (!cur) throw notFound()
      assertMatch(match, cur)
      const current = { name: cur.title, description: cur.description, start: cur.start, end: cur.end, status: cur.status, phaseId: cur.phase_id, lead: cur.lead ?? null }
      const patch: Record<string, unknown> = { ...input }
      if (kind === 'cycle') {
        delete patch.phaseId
        delete patch.lead
      }
      const changed = changedFields(current as Record<string, unknown>, patch)
      if (!changed.length) return { row: cur, view: map(cur) }
      const start = input.start ?? cur.start
      const end = input.end ?? cur.end
      if (end < start) throw validation({ path: 'end', code: 'range' })
      if (kind === 'module') {
        if (input.phaseId && repo.listPhases(Scope.of({ kind: 'system', job: 'ref' }), cur.project_id).every((f) => f.id !== input.phaseId)) throw validation({ path: 'phaseId', code: 'not_found' })
        if (input.lead && input.lead !== 'ceo' && !repo.agentExists(input.lead)) throw validation({ path: 'lead', code: 'not_found' })
      }
      const f: Record<string, string | number | null> = {}
      const m: Record<string, string> = { name: 'title', description: 'description', start: 'start', end: 'end', status: 'status', phaseId: 'phase_id', lead: 'lead' }
      for (const k of changed) f[m[k as string]!] = (patch[k as string] ?? null) as string | null
      repo.update(kind, cur.id, f, clock.nowIso())
      const row = repo.windowByRef(kind, scope, cur.id)!
      tx.audit({ action: kind === 'cycle' ? 'updateCycle' : 'updateModule', recordType: kind, recordId: cur.id, ...auditDiff(Object.fromEntries(changed.map((k) => [k, current[k as keyof typeof current]])), Object.fromEntries(changed.map((k) => [k, patch[k as string]]))), summary: `${cur.key} güncellendi (${changed.join(', ')})`, payload: { changed } })
      return { row, view: map(row) }
    })
  }

  /** Silme yalnız CEO; işler boşta kalır (cycle: FK `SET NULL`, modül: `issue_module` satırları silinir). */
  deleteWindow(kind: 'cycle' | 'module', ctx: WriteCtx, id: string, match: IfMatch): Written<null> {
    const { repo } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = repo.windowByRef(kind, scope, id)
      if (!cur) throw notFound()
      assertMatch(match, cur)
      const affected = kind === 'cycle' ? repo.issuesInCycle(cur.id) : 0
      repo.deleteWindow(kind, cur.id)
      tx.audit({ action: kind === 'cycle' ? 'deleteCycle' : 'deleteModule', recordType: kind, recordId: cur.id, before: JSON.stringify({ key: cur.key, name: cur.title }), summary: `${cur.key} silindi`, payload: { unassignedIssues: affected } })
      return null
    })
  }
}
