import type { z } from 'zod'
import type { CreateCycleInput, CreateLabelInput, CreateModuleInput, CreateProjectInput, CreateProjectLinkInput, CyclePatch, ModulePatch, ProjectPatch } from '@tabtab/api-contract'
import { checkCreateProject, checkLabelName, changedFields, keyFor, planScaffold, type Principal } from '@tabtab/domain'
import { notFound, unwrap, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { Scope, projectArchivedError } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { nextCounterAsync } from '../core/rowops.js'
import { asAsync, asyncOf, type Async, type AsyncDb } from '../db/async.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { auditDiff, actorLabel, guardProjectWriteAsync, mustProjectAsync, visibilityFor, type WorkDeps } from './common.js'
import { mapCycle, mapLabel, mapModule, mapPhase, mapProject, mapProjectDetail, mapState } from './mappers.js'
import type { WorkRepo } from './repo.js'
import type { ProjectRow, WindowRow } from './rows.js'

// Projeler, durumlar, etiketler, cycle, modül, faz, proje bağlantıları (T-16; K-13, K-25, K-26, K-27).

type ProjectView = ReturnType<typeof mapProject>

const projectAudit = (p: ProjectRow) => ({ code: p.code, title: p.title, status: p.status, startDate: p.start_date, targetDate: p.target_date, customerName: p.customer_name, visibility: p.visibility, repo: p.repo, color: p.color, tags: p.tags, archivedAt: p.archived_at })

export class ProjectService {
  constructor(private readonly d: WorkDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private get repo(): Async<WorkRepo> {
    return asAsync(this.d.repo)
  }

  /* ---------- okuma ---------- */

  /** `includeArchived` yalnız CEO'da etkilidir (ajan/müşteri görünümünde yok sayılır, `withArchived` etkisiz). */
  async list(p: Principal, q: { cursor?: string | undefined; limit?: number | undefined; includeArchived?: boolean | undefined }): Promise<Page<ProjectView>> {
    assertCursorShape(q.cursor, 1)
    const scope = q.includeArchived ? Scope.of(p).withArchived() : Scope.of(p)
    const page = await this.repo.listProjects(scope, q)
    return { ...page, items: await Promise.all(page.items.map(async (r) => mapProject(r, await this.repo.projectLinks(r.id), scope))) }
  }

  /** Tek proje adlandırılarak açılır: CEO arşivliyi de görür; ajan/müşteri 404 (REQ-4, REQ-5). */
  async get(p: Principal, ref: string) {
    const scope = Scope.of(p).withArchived()
    const row = await mustProjectAsync(this.repo, scope, ref, { read: true })
    return { row, body: mapProjectDetail(row, await this.repo.projectLinks(row.id), scope) }
  }

  /** Görünür tüm projelerin durum/etiket/cycle/modülü tek çağrıda (`GET /projects/meta`); kapsam ve görünürlük tek tek uçlarla aynı. */
  async meta(p: Principal) {
    const scope = Scope.of(p)
    const out = { states: [] as ReturnType<typeof mapState>[], labels: [] as ReturnType<typeof mapLabel>[], cycles: [] as ReturnType<typeof mapCycle>[], modules: [] as ReturnType<typeof mapModule>[] }
    let cursor: string | undefined
    do {
      const page = await this.repo.listProjects(scope, { cursor, limit: 200 })
      for (const r of page.items) {
        out.states.push(...(await this.repo.listStates(scope, r.id)).map(mapState))
        out.labels.push(...(await this.repo.listLabels(scope, r.id)).map(mapLabel))
        out.cycles.push(...(await this.repo.listWindows('cycle', scope, r.id)).map(mapCycle))
        out.modules.push(...(await this.repo.listWindows('module', scope, r.id)).map(mapModule))
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return out
  }

  /** Arşiv önizlemesi (yalnız CEO; yalnız bilgi): arşivli projede de çalışır. */
  async archivePreview(p: Principal, ref: string) {
    const project = await mustProjectAsync(this.repo, Scope.of(p).withArchived(), ref, { read: true })
    return await this.repo.archiveCounts(project.id)
  }

  async states(p: Principal, ref: string) {
    const scope = Scope.of(p).withArchived()
    return (await this.repo.listStates(scope, (await mustProjectAsync(this.repo, scope, ref, { read: true })).id)).map(mapState)
  }

  /** Kanban WIP sınırı (yalnız CEO; `null` kaldırır). */
  async setStateWip(ctx: WriteCtx, ref: string, stateId: string, wipLimit: number | null): Promise<Written<ReturnType<typeof mapState>>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(this.repo, scope, ref)
      const st = await this.repo.stateById(project.id, stateId)
      if (!st) throw notFound()
      if ((st.wip_limit ?? null) !== wipLimit) {
        await this.repo.setStateWip(st.id, wipLimit)
        await tx.audit({ action: 'updateState', recordType: 'project', recordId: project.id, ...auditDiff({ state: st.slug, wipLimit: st.wip_limit ?? null }, { state: st.slug, wipLimit }), summary: `${project.code} ${st.name} WIP sınırı: ${wipLimit ?? 'yok'}` })
      }
      return mapState({ ...st, wip_limit: wipLimit })
    })
  }

  async labels(p: Principal, ref: string) {
    const scope = Scope.of(p).withArchived()
    return (await this.repo.listLabels(scope, (await mustProjectAsync(this.repo, scope, ref, { read: true })).id)).map(mapLabel)
  }

  async phases(p: Principal, ref: string) {
    const scope = Scope.of(p).withArchived()
    return (await this.repo.listPhases(scope, (await mustProjectAsync(this.repo, scope, ref, { read: true })).id)).map(mapPhase)
  }

  async cycles(p: Principal, ref: string) {
    const scope = Scope.of(p).withArchived()
    return (await this.repo.listWindows('cycle', scope, (await mustProjectAsync(this.repo, scope, ref, { read: true })).id)).map(mapCycle)
  }

  async modules(p: Principal, ref: string) {
    const scope = Scope.of(p).withArchived()
    return (await this.repo.listWindows('module', scope, (await mustProjectAsync(this.repo, scope, ref, { read: true })).id)).map(mapModule)
  }

  /* ---------- proje yazma (yalnız CEO, K-27) ---------- */

  async create(ctx: WriteCtx, input: z.infer<typeof CreateProjectInput>): Promise<Written<Awaited<ReturnType<typeof this.createdView>>>> {
    const { repo } = this
    const { clock, ids } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      unwrap(checkCreateProject({ code: input.code, title: input.title, startDate: input.startDate, targetDate: input.targetDate }, await repo.takenProjectCodes()))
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
      await repo.insertProject(row)
      // `scaffoldMissing` (K-27): yedi durum, varsayılan etiketler, ilk faz, sayaçlar.
      const plan = planScaffold(input)
      await repo.initCounters(id, plan.counters)
      for (const s of plan.states) await repo.insertState({ id: ids.next('st'), project_id: id, slug: s.slug, name: s.name, color: s.color, position: s.position })
      for (const l of plan.labels) await repo.insertLabel({ id: ids.next('lb'), project_id: id, name: l.name, color: l.color })
      const phaseId = ids.next('ph')
      await repo.insertPhase({ id: phaseId, key: keyFor.phase(input.code, await nextCounterAsync(this.db, id, 'phase')), project_id: id, title: plan.phase.title, status: plan.phase.status, visibility: row.visibility, created_at: now, updated_at: now, created_by: actorLabel(ctx.principal), start: plan.phase.start, end: plan.phase.end, progress: 0, customer_summary: '' })
      await repo.setActivePhase(id, phaseId)
      const created = (await repo.projectByRef(Scope.of({ kind: 'system', job: 'scaffold' }), id))!
      await tx.audit({ action: 'createProject', recordType: 'project', recordId: id, ...auditDiff(null, projectAudit(created)), summary: `Proje oluşturuldu: ${input.code}` })
      return await this.createdView(created)
    })
  }

  private async createdView(row: ProjectRow) {
    const scope = Scope.of({ kind: 'system', job: 'view' })
    return { ...mapProject(row, [], scope), states: (await this.repo.listStates(scope, row.id)).map(mapState), labels: (await this.repo.listLabels(scope, row.id)).map(mapLabel), phases: (await this.repo.listPhases(scope, row.id)).map(mapPhase) }
  }

  /**
   * `PATCH /projects/{id}` (yalnız CEO). Durum geçişleri (spec-0018 K-4, kenar-durumlar D-5):
   * - arşivleme (`status:'archived'`): etkin kiralar serbest bırakılır, sayılar yeniden hesaplanır (yanıtta `archiveCounts`), denetim `archiveProject`; hepsi aynı `tx`.
   * - arşivli proje: yalnız `{status:'active'}` (denetim `unarchiveProject`, `archived_at` NULL, kira geri gelmez); `{status:'archived'}` = değişiklik ve denetim yok;
   *   başka her şey 409 `project_archived`.
   */
  async patch(ctx: WriteCtx, ref: string, input: z.infer<typeof ProjectPatch>, match: IfMatch): Promise<Written<{ row: ProjectRow; view: ProjectView & { archiveCounts?: Awaited<ReturnType<WorkDeps['repo']['archiveCounts']>> } }>> {
    const { repo } = this
    const { clock } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await mustProjectAsync(repo, scope, ref, { allowArchived: true })
      assertMatch(match, cur)
      const wasArchived = cur.archived_at !== null
      if (wasArchived) {
        const onlyStatus = Object.keys(input).length === 1 && input.status !== undefined
        if (!onlyStatus || (input.status !== 'active' && input.status !== 'archived')) throw projectArchivedError()
        if (input.status === 'archived') return { row: cur, view: mapProject(cur, await repo.projectLinks(cur.id), scope) }
      }
      const unarchive = wasArchived && input.status === 'active'
      const archive = !wasArchived && input.status === 'archived' && cur.status !== 'archived'
      const links = await repo.projectLinks(cur.id)
      const current = { title: cur.title, description: cur.description, status: cur.status, startDate: cur.start_date, targetDate: cur.target_date, customerName: cur.customer_name, repo: cur.repo, color: cur.color, tags: JSON.parse(cur.tags) as string[], externalLinks: links.map((l) => ({ label: l.label, url: l.url })) }
      const changed = changedFields(current, input as Partial<typeof current>)
      // Durum ile `archived_at` uyumsuzsa (D-2) arşivden çıkarma yine de uygulanır.
      if (unarchive && !changed.includes('status')) changed.push('status')
      if (!changed.length) return { row: cur, view: mapProject(cur, links, scope) }
      const start = input.startDate ?? cur.start_date
      const target = input.targetDate ?? cur.target_date
      if (target < start) throw validation({ path: 'targetDate', code: 'range' })
      const f: Record<string, string | number | null> = {}
      const now = clock.nowIso()
      let counts: Awaited<ReturnType<WorkDeps['repo']['archiveCounts']>> | undefined
      if (changed.includes('title')) f.title = input.title!
      if (changed.includes('description')) f.description = input.description!
      if (changed.includes('status')) {
        f.status = input.status!
        f.archived_at = archive ? now : null
      }
      if (archive) {
        counts = await repo.archiveCounts(cur.id)
        counts.activeClaims = await repo.releaseProjectClaims(cur.id, now)
      }
      if (changed.includes('startDate')) f.start_date = input.startDate!
      if (changed.includes('targetDate')) f.target_date = input.targetDate!
      if (changed.includes('customerName')) f.customer_name = input.customerName!
      if (changed.includes('repo')) f.repo = input.repo!
      if (changed.includes('color')) f.color = input.color!
      if (changed.includes('tags')) f.tags = JSON.stringify(input.tags!)
      await repo.update('project', cur.id, f, now, cur.version)
      if (changed.includes('externalLinks')) {
        await repo.deleteAllLinks(cur.id)
        for (const l of input.externalLinks!) await repo.insertLink({ id: this.d.ids.next('pl'), project_id: cur.id, label: l.label, url: l.url })
      }
      const row = (await repo.projectByRef(scope.forWriteGuard(), cur.id))!
      const action = archive ? 'archiveProject' : unarchive ? 'unarchiveProject' : 'updateProject'
      const summary = archive ? `Proje arşivlendi: ${cur.code}` : unarchive ? `Proje arşivden çıkarıldı: ${cur.code}` : `Proje güncellendi: ${cur.code} (${changed.join(', ')})`
      await tx.audit({ action, recordType: 'project', recordId: cur.id, ...auditDiff(projectAudit(cur), projectAudit(row)), summary, payload: { changed, ...(counts ? { archiveCounts: counts } : {}) } })
      const view = mapProject(row, await repo.projectLinks(row.id), scope)
      return { row, view: counts ? { ...view, archiveCounts: counts } : view }
    })
  }

  async addLink(ctx: WriteCtx, ref: string, input: z.infer<typeof CreateProjectLinkInput>): Promise<Written<Awaited<ReturnType<ProjectService['get']>>['body']>> {
    const { repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = await mustProjectAsync(repo, scope, ref)
      const id = this.d.ids.next('pl')
      await repo.insertLink({ id, project_id: p.id, label: input.label, url: input.url })
      await tx.audit({ action: 'addProjectLink', recordType: 'project', recordId: p.id, after: JSON.stringify({ label: input.label, url: input.url }), summary: `Proje bağlantısı eklendi: ${p.code}` })
      return mapProjectDetail(p, await repo.projectLinks(p.id), scope)
    })
  }

  async removeLink(ctx: WriteCtx, ref: string, linkId: string): Promise<Written<null>> {
    const { repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = await mustProjectAsync(repo, scope, ref)
      if (await repo.deleteLink(p.id, linkId) === 0) throw notFound()
      await tx.audit({ action: 'removeProjectLink', recordType: 'project', recordId: p.id, before: JSON.stringify({ linkId }), summary: `Proje bağlantısı silindi: ${p.code}` })
      return null
    })
  }

  /* ---------- etiket (K-26) ---------- */

  async createLabel(ctx: WriteCtx, input: z.infer<typeof CreateLabelInput>) {
    const { repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = await mustProjectAsync(repo, scope, input.projectId)
      unwrap(checkLabelName((await repo.listLabels(scope, p.id)).map((l) => ({ projectId: l.project_id, name: l.name })), p.id, input.name))
      const row = { id: this.d.ids.next('lb'), project_id: p.id, name: input.name, color: input.color }
      await repo.insertLabel(row)
      await tx.audit({ action: 'createLabel', recordType: 'label', recordId: row.id, after: JSON.stringify({ projectId: p.id, name: row.name, color: row.color }), summary: `Etiket oluşturuldu: ${row.name}` })
      return mapLabel(row)
    })
  }

  /* ---------- cycle ve modül (K-25) ---------- */

  createWindow(kind: 'cycle', ctx: WriteCtx, input: z.infer<typeof CreateCycleInput>): Promise<Written<ReturnType<typeof mapCycle>>>
  createWindow(kind: 'module', ctx: WriteCtx, input: z.infer<typeof CreateModuleInput>): Promise<Written<ReturnType<typeof mapModule>>>
  async createWindow(kind: 'cycle' | 'module', ctx: WriteCtx, input: z.infer<typeof CreateCycleInput> | z.infer<typeof CreateModuleInput>): Promise<Written<unknown>> {
    const { repo } = this
    const { clock, ids } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const p = await mustProjectAsync(repo, scope, input.projectId)
      const mod = input as z.infer<typeof CreateModuleInput>
      const fields: Array<{ path: string; code: string }> = []
      if (kind === 'module' && mod.phaseId && (await repo.listPhases(Scope.of({ kind: 'system', job: 'ref' }), p.id)).every((f) => f.id !== mod.phaseId)) fields.push({ path: 'phaseId', code: 'not_found' })
      if (kind === 'module' && mod.lead && mod.lead !== 'ceo' && !await repo.agentExists(mod.lead)) fields.push({ path: 'lead', code: 'not_found' })
      if (fields.length) throw validation(...fields)
      const now = clock.nowIso()
      const row: WindowRow & { created_by: string } = {
        id: ids.next(kind === 'cycle' ? 'cy' : 'md'),
        key: keyFor[kind](p.code, await nextCounterAsync(this.db, p.id, kind)),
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
      await repo.insertWindow(kind, row)
      await tx.audit({ action: kind === 'cycle' ? 'createCycle' : 'createModule', recordType: kind, recordId: row.id, after: JSON.stringify({ key: row.key, name: row.title, start: row.start, end: row.end }), summary: `${kind === 'cycle' ? 'Cycle' : 'Modül'} oluşturuldu: ${row.key}` })
      return kind === 'cycle' ? mapCycle(row) : mapModule(row)
    })
  }

  patchWindow(kind: 'cycle', ctx: WriteCtx, id: string, input: z.infer<typeof CyclePatch>, match: IfMatch): Promise<Written<{ row: WindowRow; view: ReturnType<typeof mapCycle> }>>
  patchWindow(kind: 'module', ctx: WriteCtx, id: string, input: z.infer<typeof ModulePatch>, match: IfMatch): Promise<Written<{ row: WindowRow; view: ReturnType<typeof mapModule> }>>
  async patchWindow(kind: 'cycle' | 'module', ctx: WriteCtx, id: string, input: z.infer<typeof CyclePatch> & z.infer<typeof ModulePatch>, match: IfMatch): Promise<Written<{ row: WindowRow; view: unknown }>> {
    const { repo } = this
    const { clock } = this.d
    const map = kind === 'cycle' ? mapCycle : mapModule
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await repo.windowByRef(kind, scope.forWriteGuard(), id)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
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
        if (input.phaseId && (await repo.listPhases(Scope.of({ kind: 'system', job: 'ref' }), cur.project_id)).every((f) => f.id !== input.phaseId)) throw validation({ path: 'phaseId', code: 'not_found' })
        if (input.lead && input.lead !== 'ceo' && !await repo.agentExists(input.lead)) throw validation({ path: 'lead', code: 'not_found' })
      }
      const f: Record<string, string | number | null> = {}
      const m: Record<string, string> = { name: 'title', description: 'description', start: 'start', end: 'end', status: 'status', phaseId: 'phase_id', lead: 'lead' }
      for (const k of changed) f[m[k as string]!] = (patch[k as string] ?? null) as string | null
      await repo.update(kind, cur.id, f, clock.nowIso(), cur.version)
      const row = (await repo.windowByRef(kind, scope.forWriteGuard(), cur.id))!
      await tx.audit({ action: kind === 'cycle' ? 'updateCycle' : 'updateModule', recordType: kind, recordId: cur.id, ...auditDiff(Object.fromEntries(changed.map((k) => [k, current[k as keyof typeof current]])), Object.fromEntries(changed.map((k) => [k, patch[k as string]]))), summary: `${cur.key} güncellendi (${changed.join(', ')})`, payload: { changed } })
      return { row, view: map(row) }
    })
  }

  /** Silme yalnız CEO; işler boşta kalır (cycle: FK `SET NULL`, modül: `issue_module` satırları silinir). */
  async deleteWindow(kind: 'cycle' | 'module', ctx: WriteCtx, id: string, match: IfMatch): Promise<Written<null>> {
    const { repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await repo.windowByRef(kind, scope.forWriteGuard(), id)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      const affected = kind === 'cycle' ? await repo.issuesInCycle(cur.id) : 0
      await repo.deleteWindow(kind, cur.id)
      await tx.audit({ action: kind === 'cycle' ? 'deleteCycle' : 'deleteModule', recordType: kind, recordId: cur.id, before: JSON.stringify({ key: cur.key, name: cur.title }), summary: `${cur.key} silindi`, payload: { unassignedIssues: affected } })
      return null
    })
  }
}
