import { namedScopeAsync } from './named-scope.js'
import type { z } from 'zod'
import { decodeCursor, encodeCursor } from '@tabtab/api-contract'
import type { BulkIssuesInput, CreateCommentInput, CreateIssueInput, CreateRelationInput, IssuePatch, MoveIssueInput, SetParentInput } from '@tabtab/api-contract'
import {
  AGENCY_GATE_AGENT_ID,
  canArchive,
  canChangeVerifyCmd,
  canRemoveRelation,
  checkDependencyLock,
  cycleInDependency,
  planDependencyPair,
  START_TARGETS,
  STARTED_STATUSES,
  canRebind,
  changedFields,
  planModuleSet,
  checkLink,
  classifyDenial,
  keyFor,
  MAX_PARENT_DEPTH,
  midKey,
  planCreateIssue,
  planRelation,
  planSetParent,
  sha256Hex,
  canStart,
  unsignedBound,
  type Issue,
  type IssueStatus,
  type OpenDependencies,
  type IssueTask,
  type Principal,
  type RelationType,
} from '@tabtab/domain'
import { errorToDeny, notFound, unwrap, validation, type FieldErr } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { Scope } from '../core/scope.js'
import type { AsyncTx, Written, WriteCtx } from '../core/tx.js'
import { nextCounterAsync } from '../core/rowops.js'
import { AppError } from '../http/problem.js'
import { actorLabel, auditDiff, guardProjectWriteAsync, visibilityFor, mustProjectAsync, type WorkDeps } from './common.js'
import { IssueMapper, isUnreadableTask, mapComment, mergeTask, readTask } from './mappers.js'
import type { IssueFilter, IssueSortKey, WorkRepo } from './repo.js'
import type { AuditFeedRow, IssueRow, SpecInfo, StateRow } from './rows.js'
import { loadWorldAsync, nodeOf, type Node } from './world.js'

// İşler (T-17): CRUD, move, bulk, parent, relation, comment, archive, activity, engel alanları.
// Kurallar domain'dedir (K-2 `canStart`, K-3 `planCreateIssue`, K-20 `changedFields`, K-21, K-22 `planSetParent`, K-23
// `planRelation`, K-24 `canArchive`); burası okur, çağırır, yazar ve denetler. Ajan Principal'ı aynı yollardan geçer.

type CreateInput = z.infer<typeof CreateIssueInput>
type PatchInput = z.infer<typeof IssuePatch>
/** `addDependsOn` yalnız servis girdisidir (MCP `update_issue`); REST `IssuePatch` kabul etmez. */
type ServicePatch = PatchInput & { addDependsOn?: string[] | undefined }
type IssueView = Awaited<ReturnType<IssueMapper['detail']>>

const GATE_CREATE_FIELDS = new Set(['projectId', 'title', 'body', 'priority'])
const GATE_UPDATE_FIELDS = new Set(['title', 'body'])
const isGateAgent = (p: Principal): boolean => p.kind === 'agent' && p.agentId === AGENCY_GATE_AGENT_ID
const hasOtherField = (input: object, allowed: ReadonlySet<string>): boolean => Object.entries(input).some(([k, v]) => v !== undefined && !allowed.has(k))
const gateLimit = (): AppError => new AppError(403, 'scope_missing', 'Forbidden', 'agency-gate yalnız iş açar ve kendi açtığı işin başlık ve metnini günceller.')

/** `IssuePatch`'in alan adlarıyla (public) normalleştirilmiş güncel durum; değişiklik tespiti bunun üzerinde. */
interface Fields {
  title: string
  body: string
  priority: IssueRow['priority']
  assignee: string | null
  labels: string[]
  cycleId: string | null
  moduleIds: string[]
  estimate: number
  startDate: string | null
  due: string | null
  paused: boolean
  specRef: string | null
  stateId: string
  sortKey: string
  task: IssueTask | undefined
}

const sorted = (a: readonly string[]): string[] => [...new Set(a)].sort()
/** Sırayı korur, yineleneni atar (modül kümesinde ilk öğe birincildir). */
const ordered = (a: readonly string[]): string[] => [...new Set(a)]
function parseJson(s: string | null): unknown {
  if (s === null) return null
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}
const showJson = (v: unknown): string | null => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v))

export interface ActivityItem {
  id: string
  at: string
  kind: 'created' | 'changed' | 'comment' | 'relation' | 'archived'
  actor: { kind: 'ceo' | 'agent' | 'system'; id: string; name: string }
  via: 'rest' | 'mcp' | 'job' | 'cli'
  summary: string
  changes: Array<{ field: string; from: string | null; to: string | null }>
  text?: string
}

const cap = (s: string | null, n = 300): string | null => (s === null ? null : s.length > n ? `${s.slice(0, n)}…` : s)

/** Denetim farkı kesilse de kalan alan. */
const AUDIT_KEEP = ['verifyCmd']
const summarise = (v: unknown): unknown => (Array.isArray(v) ? { count: v.length, sha256: sha256Hex(JSON.stringify(v)) } : v)
/** Fark sınırını aşan tarafta görev listeleri sayı ve özet olur. */
const compactTask = (side: Record<string, unknown>): Record<string, unknown> =>
  side.task ? { ...side, task: Object.fromEntries(Object.entries(side.task as Record<string, unknown>).map(([k, v]) => [k, summarise(v)])) } : side
/** Denetim: yalnız değişen görev alt alanları; doğrulama komutu üst düzeyde. */
function auditTask(from: IssueTask | undefined, to: IssueTask | undefined): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}
  const b: Record<string, unknown> = {}
  const a: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})]) as Set<keyof IssueTask>) {
    const [x, y] = [from?.[k] ?? null, to?.[k] ?? null]
    if (JSON.stringify(x) === JSON.stringify(y)) continue
    if (k === 'verifyCmd') {
      before.verifyCmd = x
      after.verifyCmd = y
    } else {
      b[k] = x
      a[k] = y
    }
  }
  if (Object.keys(a).length) {
    before.task = b
    after.task = a
  }
  return { before, after }
}

export class IssueService {
  constructor(private readonly d: WorkDeps) {}

  private get repo(): WorkRepo {
    return this.d.repo
  }

  /* ===================== okuma ===================== */

  async list(p: Principal, q: {
    project?: string[] | undefined
    status?: string[] | undefined
    assignee?: string[] | undefined
    label?: string[] | undefined
    cycle?: string[] | undefined
    module?: string[] | undefined
    q?: string | undefined
    priority?: string[] | undefined
    from?: string | undefined
    to?: string | undefined
    overdue?: boolean | undefined
    locked?: boolean | undefined
    root?: boolean | undefined
    parent?: string | undefined
    cond?: IssueFilter['cond']
    sort?: Array<{ key: IssueSortKey; dir: 'asc' | 'desc' }> | undefined
    archived?: boolean | undefined
    cursor?: string | undefined
    limit?: number | undefined
  }): Promise<Page<Awaited<ReturnType<IssueMapper['summaries']>>[number]>> {
    assertCursorShape(q.cursor, q.sort?.length ?? 1)
    const { scope, ids: projects } = await namedScopeAsync(this.repo, p, q.project)
    const page = await this.repo.listIssues(scope, { ...q, projects })
    return { ...page, items: await new IssueMapper(this.repo, scope).summaries(page.items) }
  }

  async get(p: Principal, ref: string): Promise<{ row: IssueRow; body: IssueView }> {
    const scope = Scope.of(p).withArchived() // kayıt kimliğiyle açma (REQ-4)
    const row = await this.repo.issueByRef(scope, ref)
    if (!row) throw notFound()
    return { row, body: await new IssueMapper(this.repo, scope).detail(row) }
  }

  /**
   * Birleşik etkinlik akışı (denetim günlüğü + yorumlar), yeniden eskiye. Kim (CEO/ajan adı), hangi kanaldan (`via`), alan
   * farkları eski → yeni. Müşteri görünümünde denetim satırları iç bilgidir: yalnız müşteriye açık yorumlar döner.
   */
  async feed(p: Principal, ref: string, q: { cursor?: string | undefined; limit?: number | undefined }): Promise<Page<ActivityItem>> {
    const scope = Scope.of(p).withArchived()
    assertCursorShape(q.cursor, 1)
    const issue = await this.repo.issueByRef(scope, ref)
    if (!issue) throw notFound()
    const comments = await this.repo.commentsOf(scope, 'issue', issue.id)
    const audits = scope.customer ? [] : await this.repo.auditOfIssue(issue.id)
    const agentNames = await this.repo.agentNames()
    const nameOf = (kind: 'ceo' | 'agent' | 'system', id: string): string => (kind === 'ceo' ? 'CEO' : kind === 'agent' ? (agentNames.get(id) ?? id) : id)
    const viaOfComment = new Map<string, AuditFeedRow>()
    const items: ActivityItem[] = []
    for (const a of audits) {
      if (a.action === 'addIssueComment') {
        const cid = (parseJson(a.after) as { commentId?: string } | null)?.commentId
        if (cid) viaOfComment.set(cid, a)
        continue
      }
      const kind: ActivityItem['kind'] = a.action === 'createIssue' ? 'created' : a.action === 'archiveIssue' ? 'archived' : a.action === 'addRelation' || a.action === 'removeRelation' ? 'relation' : 'changed'
      const before = (parseJson(a.before) as Record<string, unknown> | null) ?? {}
      const after = (parseJson(a.after) as Record<string, unknown> | null) ?? {}
      const keys = kind === 'created' ? [] : [...new Set([...Object.keys(before), ...Object.keys(after)])]
      const changes = keys.map((k) => ({ field: k === 'bodyHash' ? 'body' : k, from: k === 'bodyHash' ? null : showJson(before[k]), to: k === 'bodyHash' ? null : showJson(after[k]) }))
      items.push({ id: a.id, at: a.at, kind, actor: { kind: a.actor_kind, id: a.actor_id, name: a.actor_name ?? nameOf(a.actor_kind, a.actor_id) }, via: a.via, summary: a.summary, changes })
    }
    for (const c of comments) {
      const a = viaOfComment.get(c.id)
      const isAgent = c.author !== 'ceo'
      items.push({
        id: c.id,
        at: c.at,
        kind: 'comment',
        actor: a ? { kind: a.actor_kind, id: a.actor_id, name: a.actor_name ?? nameOf(a.actor_kind, a.actor_id) } : { kind: isAgent ? 'agent' : 'ceo', id: c.author, name: nameOf(isAgent ? 'agent' : 'ceo', c.author) },
        via: a?.via ?? 'rest',
        summary: 'yorum yaptı',
        changes: [],
        text: c.text,
      })
    }
    items.sort((x, y) => (x.at === y.at ? (x.id < y.id ? 1 : -1) : x.at < y.at ? 1 : -1))
    let start = 0
    if (q.cursor !== undefined) {
      const d = decodeCursor(q.cursor)
      if (d.ok) {
        const [at] = d.values as [string]
        start = items.findIndex((i) => i.at < at || (i.at === at && i.id < d.id))
        if (start < 0) start = items.length
      }
    }
    const limit = Math.min(Math.max(q.limit ?? 30, 1), 100)
    const slice = items.slice(start, start + limit)
    const more = start + limit < items.length
    const last = slice.at(-1)
    return { items: slice, nextCursor: more && last ? encodeCursor([last.at], last.id) : null, total: items.length }
  }

  /* ===================== oluşturma (K-3, K-13) ===================== */

  async create(ctx: WriteCtx, input: CreateInput): Promise<Written<{ row: IssueRow; body: IssueView & { blockedBy: string[] } }>> {
    const { repo } = this
    const { clock, ids } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      // spec-0040 REQ-5: denetim istekte gelen alanlara bakar, sunucu varsayılanlarından önce.
      if (isGateAgent(ctx.principal) && hasOtherField(input, GATE_CREATE_FIELDS)) throw gateLimit()
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(repo, scope, input.projectId)
      const visibility = visibilityFor(ctx.principal, input.visibility)
      const errs: FieldErr[] = []
      const wantedSlug: IssueStatus = input.status ?? 'backlog'
      const wantedState = await repo.stateBySlug(project.id, wantedSlug)
      if (!wantedState) errs.push({ path: 'status', code: 'not_found' })
      const refs = await this.resolveRefs(scope, project.id, { labels: input.labels, cycleId: input.cycleId, moduleIds: input.moduleIds, moduleId: input.moduleId, assignee: input.assignee, specRef: input.specRef }, errs)
      let parent: IssueRow | null = null
      if (input.parentId !== undefined) {
        parent = await repo.issueByRef(scope, input.parentId)
        if (!parent) errs.push({ path: 'parentId', code: 'not_found' })
        else if (parent.project_id !== project.id) errs.push({ path: 'parentId', code: 'other_project' })
      }
      if (errs.length) throw validation(...errs)

      const id = ids.next('is')
      const n = await nextCounterAsync(this.d.db, project.id, 'issue')
      const draft: Node = { id, key: keyFor.issue(project.code, n), status: wantedSlug, parentId: parent?.id ?? null, specRef: refs.spec?.id ?? null, projectId: project.id, blockedBySpecId: null }
      // K-3: imzasız spec'e bağlı iş reddedilmez, `blocked` doğar; önceki (istenen) durum saklanır.
      const w = await loadWorldAsync(repo, draft)
      const plan = planCreateIssue(w.issue, wantedSlug, w)
      const state = plan.status === wantedSlug ? wantedState! : (await repo.stateBySlug(project.id, plan.status))!
      const task = input.task ? mergeTask(undefined, input.task) : undefined
      const now = clock.nowIso()
      const row: IssueRow = {
        id,
        key: draft.key,
        project_id: project.id,
        phase_id: null,
        title: input.title,
        status: plan.status,
        visibility,
        created_at: now,
        updated_at: now,
        version: 1,
        archived_at: null,
        created_by: actorLabel(ctx.principal),
        sequence: n,
        body: input.body ?? '',
        state_id: state.id,
        priority: input.priority ?? 'none',
        assignee: input.assignee ?? null,
        cycle_id: input.cycleId ?? null,
        parent_id: draft.parentId,
        spec_ref: draft.specRef,
        start_date: null,
        due: input.due ?? null,
        estimate: input.estimate ?? 0,
        paused: 0,
        blocked_by_spec_id: plan.blockedBySpecId,
        blocked_prev_status: plan.blockedPrevStatus,
        sort_key: midKey(await repo.maxSortKey(project.id, state.id), ''),
        task_json: task ? JSON.stringify(task) : null,
      }
      await repo.insertIssue(row)
      await repo.setIssueLabels(id, refs.labels)
      await repo.setIssueModules(id, planModuleSet([], refs.moduleIds, input.moduleId) ?? [])
      if (row.spec_ref) await this.link(tx, row.spec_ref, id)
      await this.activity(row, { kind: 'created' }, ctx.principal)
      const blockedBy = plan.status === 'blocked' && plan.blockedBySpecId ? unsignedBound(w.issue, w.specs, w.issues).map((s) => s.key) : []
      await tx.audit({
        action: 'createIssue',
        recordType: 'issue',
        recordId: id,
        ...auditDiff(null, { key: row.key, projectId: project.id, title: row.title, status: row.status, priority: row.priority, assignee: row.assignee, cycleId: row.cycle_id, parentId: row.parent_id, specRef: row.spec_ref, bodyHash: sha256Hex(row.body), ...auditTask(undefined, task).after }, AUDIT_KEEP, compactTask),
        summary: `İş oluşturuldu: ${row.key}${plan.status !== wantedSlug ? ' (spec imzası bekliyor, blocked)' : ''}`,
        ...(blockedBy.length ? { payload: { blockedBy } } : {}),
      })
      const fresh = (await repo.rawIssue(id))!
      return { row: fresh, body: { ...(await new IssueMapper(repo, Scope.of(ctx.principal)).detail(fresh)), blockedBy } }
    })
  }

  /* ===================== güncelleme (K-20, K-2) ===================== */

  async patch(ctx: WriteCtx, ref: string, input: ServicePatch, match: IfMatch): Promise<Written<{ row: IssueRow; body: IssueView; changed: string[] }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await this.repo.issueByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.repo, cur)
      // spec-0040 REQ-5: "değişiklik yok" kısayolundan önce.
      if (isGateAgent(ctx.principal) && (cur.created_by !== actorLabel(ctx.principal) || hasOtherField(input, GATE_UPDATE_FIELDS))) throw gateLimit()
      assertMatch(match, cur)
      return await this.apply(tx, ctx, scope, cur, input, 'updateIssue')
    })
  }

  async move(ctx: WriteCtx, ref: string, input: z.infer<typeof MoveIssueInput>, match: IfMatch): Promise<Written<{ row: IssueRow; body: IssueView; changed: string[] }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const { repo } = this
      const scope = Scope.of(ctx.principal)
      const cur = await repo.issueByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      let stateId: string
      if ('stateId' in input) stateId = input.stateId
      else {
        const s = await repo.stateBySlug(cur.project_id, input.status)
        if (!s) throw validation({ path: 'status', code: 'not_found' })
        stateId = s.id
      }
      return await this.apply(tx, ctx, scope, cur, { stateId }, 'moveIssue')
    })
  }

  /**
   * Ortak güncelleme: doğrulama (K-13), değişiklik tespiti (K-20: değişiklik yoksa yazma/denetim yok), K-2, yazma,
   * etkinlik ve denetim. `moveIssue` ve toplu güncelleme de buradan geçer.
   */
  private async apply(tx: AsyncTx, ctx: WriteCtx, scope: Scope, cur: IssueRow, input: ServicePatch, action: string): Promise<{ row: IssueRow; body: IssueView; changed: string[] }> {
    const { repo } = this
    const { clock } = this.d
    const mapper = new IssueMapper(repo, scope)
    const errs: FieldErr[] = []
    const refs = await this.resolveRefs(scope, cur.project_id, { labels: input.labels, cycleId: input.cycleId, moduleIds: input.moduleIds, moduleId: input.moduleId, assignee: input.assignee, specRef: input.specRef }, errs)
    let targetState: StateRow | null = null
    if (input.stateId !== undefined) {
      targetState = await repo.stateById(cur.project_id, input.stateId)
      if (!targetState) errs.push({ path: 'stateId', code: 'not_found' })
    }
    const deps: IssueRow[] = []
    if (input.addDependsOn) {
      if (input.addDependsOn.length < 1 || input.addDependsOn.length > 20) errs.push({ path: 'addDependsOn', code: 'out_of_range' })
      else {
        for (const [i, target] of input.addDependsOn.entries()) {
          const b = await repo.issueByRef(scope, target)
          const code = !b ? 'not_found' : b.id === cur.id ? 'self' : b.project_id !== cur.project_id ? 'other_project' : null
          if (code) errs.push({ path: `addDependsOn.${i}`, code })
          else if (!deps.some((d) => d.id === b!.id)) deps.push(b!)
        }
      }
    }
    if (errs.length) throw validation(...errs)

    const curLabels = (await repo.labelIdsOf([cur.id])).get(cur.id) ?? []
    const curModules = (await repo.moduleIdsOf([cur.id])).get(cur.id) ?? []
    const current: Fields = { title: cur.title, body: cur.body, priority: cur.priority, assignee: cur.assignee, labels: curLabels, cycleId: cur.cycle_id, moduleIds: curModules, estimate: cur.estimate, startDate: cur.start_date, due: cur.due, paused: cur.paused === 1, specRef: cur.spec_ref, stateId: cur.state_id, sortKey: cur.sort_key, task: readTask(cur.task_json) }
    const wanted: Partial<Fields> = {}
    if (input.title !== undefined) wanted.title = input.title
    if (input.body !== undefined) wanted.body = input.body
    if (input.priority !== undefined) wanted.priority = input.priority
    if (input.assignee !== undefined) wanted.assignee = input.assignee
    if (input.labels !== undefined) wanted.labels = refs.labels
    if (input.cycleId !== undefined) wanted.cycleId = input.cycleId
    const nextModules = planModuleSet(curModules, input.moduleIds === undefined ? undefined : refs.moduleIds, input.moduleId)
    if (nextModules) wanted.moduleIds = nextModules
    if (input.estimate !== undefined) wanted.estimate = input.estimate
    if (input.startDate !== undefined) wanted.startDate = input.startDate
    if (input.due !== undefined) wanted.due = input.due
    if (input.paused !== undefined) wanted.paused = input.paused
    if (input.specRef !== undefined) wanted.specRef = refs.spec?.id ?? null
    if (input.stateId !== undefined) wanted.stateId = input.stateId
    let nextTask = current.task
    if (input.task !== undefined) {
      const storedCmd = isUnreadableTask(cur.task_json) ? null : current.task?.verifyCmd
      unwrap(canChangeVerifyCmd(ctx.principal, cur.created_by, storedCmd, input.task.verifyCmd))
      nextTask = mergeTask(current.task, input.task)
      // `changedFields` `undefined`'ı "gönderilmedi" sayar; temizlenen nesne `null` ile karşılaştırılır.
      wanted.task = (nextTask ?? null) as IssueTask | undefined
      if (!nextTask && !current.task) delete wanted.task
    }
    if (input.position !== undefined) {
      // Kanban yerleşimi: komşuların anahtarları arasında yeni anahtar. Komşu aynı projede olmalı (K-13).
      const nb = async (id: string | null, path: string): Promise<string | null> => {
        if (id === null) return ''
        const r = await repo.issueByRef(scope, id)
        if (!r) errs.push({ path, code: 'not_found' })
        else if (r.project_id !== cur.project_id) errs.push({ path, code: 'other_project' })
        return r ? r.sort_key : null
      }
      const a = await nb(input.position.after, 'position.after')
      const b = await nb(input.position.before, 'position.before')
      if (errs.length) throw validation(...errs)
      wanted.sortKey = a !== null && b !== null && (b === '' || a < b) ? midKey(a, b) : midKey(a ?? '', '')
    }
    const changed = changedFields(current, wanted) as Array<keyof Fields>
    // Bağımlılıklar kilit denetiminden önce, aynı işlemde yazılır: aşağıdaki herhangi bir ret hepsini geri alır.
    const added: string[] = []
    for (const b of deps) if (await this.addDependency(ctx.principal, cur, b, 'blocked_by')) added.push(b.key)
    if (!changed.length) {
      if (added.length) await tx.audit({ action, recordType: 'issue', recordId: cur.id, ...auditDiff({}, { addDependsOn: added.join(',') }), summary: `${cur.key} güncellendi (addDependsOn)`, payload: { changed: ['addDependsOn'] } })
      return { row: cur, body: await mapper.detail(cur), changed: added.length ? ['addDependsOn'] : [] }
    }

    // K-2: durum ya da spec bağı değişiyorsa tek kural çalışır (ajan için de). Bağ değişiyorsa önce bağ kuralı.
    const specChanged = changed.includes('specRef')
    const statusChanged = targetState !== null && targetState.slug !== cur.status
    let nextSpecRef = cur.spec_ref
    if (specChanged) nextSpecRef = refs.spec?.id ?? null
    if (specChanged || statusChanged) {
      const w = await loadWorldAsync(repo, { ...nodeOf(cur), specRef: nextSpecRef }, { dropImplementing: specChanged ? cur.spec_ref : null })
      if (specChanged) unwrap(canRebind(ctx.principal, await loadWorldAsync(repo, nodeOf(cur)), w, await repo.subtreeHeight(cur.id, MAX_PARENT_DEPTH)))
      if (statusChanged || nextSpecRef !== null) unwrap(canStart(w.issue as never, statusChanged ? targetState!.slug : cur.status, w))
    }
    // spec-0043: kilit yalnız durum değişirken. Ajan reddedilir; CEO başlatır ve açık bağımlılıklar denetim payload'ına yazılır.
    let startedOver: { openDependencies: OpenDependencies } | undefined
    if (statusChanged) {
      const open = await repo.openDependenciesOf(scope, cur.id)
      unwrap(checkDependencyLock(ctx.principal, cur.status, targetState!.slug, open))
      if ((open.keys.length || open.hidden) && START_TARGETS.has(targetState!.slug) && !STARTED_STATUSES.has(cur.status)) startedOver = { openDependencies: open }
    }

    const f: Record<string, string | number | null> = {}
    for (const k of changed) {
      if (k === 'title') f.title = wanted.title!
      else if (k === 'body') f.body = wanted.body!
      else if (k === 'priority') f.priority = wanted.priority!
      else if (k === 'assignee') f.assignee = wanted.assignee ?? null
      else if (k === 'cycleId') f.cycle_id = wanted.cycleId ?? null
      else if (k === 'estimate') f.estimate = wanted.estimate!
      else if (k === 'startDate') f.start_date = wanted.startDate ?? null
      else if (k === 'due') f.due = wanted.due ?? null
      else if (k === 'paused') f.paused = wanted.paused ? 1 : 0
      else if (k === 'specRef') f.spec_ref = nextSpecRef
      else if (k === 'sortKey') f.sort_key = wanted.sortKey!
      else if (k === 'task') f.task_json = nextTask ? JSON.stringify(nextTask) : null
    }
    if (statusChanged) {
      f.state_id = targetState!.id
      f.status = targetState!.slug
      // Durumdan çıkışta engel kaydı temizlenir; elle `blocked`'a alınan işin engel kaydı yoktur (§20.2).
      f.blocked_by_spec_id = null
      f.blocked_prev_status = null
    }
    // Eski bağ satırı güncellemeden önce silinir: tetikleyici durum değişimini güncel bağlara göre denetler.
    if (specChanged && cur.spec_ref) await repo.deleteLink2('spec', cur.spec_ref, 'issue', cur.id, 'implements')
    await repo.update('issue', cur.id, f, clock.nowIso(), cur.version)
    if (changed.includes('labels')) await repo.setIssueLabels(cur.id, wanted.labels!)
    if (changed.includes('moduleIds')) await repo.setIssueModules(cur.id, wanted.moduleIds!)
    if (specChanged && nextSpecRef) await this.link(tx, nextSpecRef, cur.id)
    const row = (await repo.rawIssue(cur.id))!

    // etkinlik (değişen her alan) + denetim (kısa fark; gövde yerine özeti)
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    const names: string[] = []
    for (const k of changed) {
      const [from, to] = [current[k], wanted[k]]
      const field = k === 'stateId' ? 'status' : k
      names.push(k)
      if (k === 'sortKey') continue // sıra anahtarı etkinlik akışını doldurmaz
      if (k === 'body') {
        before.bodyHash = sha256Hex(current.body)
        after.bodyHash = sha256Hex(wanted.body!)
        await this.activity(row, { kind: 'updated', field: 'body' }, ctx.principal)
        continue
      }
      if (k === 'task') {
        const diff = auditTask(current.task, nextTask)
        Object.assign(before, diff.before)
        Object.assign(after, diff.after)
        await this.activity(row, { kind: 'updated', field: 'task' }, ctx.principal)
        continue
      }
      const fromS = k === 'stateId' ? cur.status : this.show(from)
      const toS = k === 'stateId' ? row.status : this.show(to)
      before[field] = fromS
      after[field] = toS
      await this.activity(row, { kind: 'updated', field, from: fromS, to: toS }, ctx.principal)
    }
    const specKey = async (id: string | null): Promise<string | null> => (id ? ((await repo.rawSpecs([id]))[0]?.key ?? null) : null)
    const specRef = specChanged ? { specRef: { from: await specKey(cur.spec_ref), to: await specKey(nextSpecRef) } } : {}
    if (added.length) {
      names.push('addDependsOn' as keyof Fields)
      after.addDependsOn = added.join(',')
    }
    await tx.audit({ action, recordType: 'issue', recordId: cur.id, ...auditDiff(before, after, AUDIT_KEEP, compactTask), summary: `${cur.key} güncellendi (${names.join(', ')})`, payload: { changed: names, ...specRef, ...startedOver } })
    return { row, body: await mapper.detail(row), changed: names }
  }

  private show(v: unknown): string | null {
    if (v === null || v === undefined) return null
    if (Array.isArray(v)) return cap(v.join(','))
    return cap(String(v))
  }

  /* ===================== toplu (K-21) ===================== */

  async bulk(ctx: WriteCtx, input: z.infer<typeof BulkIssuesInput>): Promise<{ written: Written<{ changed: number; results: Array<{ id: string; ok: boolean; error?: { code: string; detail: string } }> }>; skipped: Array<{ id: string; error: AppError }> }> {
    const skipped: Array<{ id: string; error: AppError }> = []
    const written = await this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const results: Array<{ id: string; ok: boolean; error?: { code: string; detail: string } }> = []
      // Arşivli projedeki bir iş tüm isteği 409 ile reddeder (kısmi sonuç yok, K-2); kapsam dışı kimlik yine satır başına 404.
      for (const id of input.ids) {
        const c = await this.repo.issueByRef(scope.forWriteGuard(), id)
        if (c) await guardProjectWriteAsync(this.repo, c)
      }
      let changed = 0
      for (const id of input.ids) {
        const r = await tx.attempt(async () => {
          const cur = await this.repo.issueByRef(scope, id)
          if (!cur) throw notFound()
          const v = input.ifVersions[id]
          if (v === undefined) throw new AppError(428, 'precondition_required', 'Precondition required', 'ifVersions must contain every id.')
          if (v !== cur.version) throw new AppError(412, 'precondition_failed', 'Precondition failed', 'The record changed; reload and retry.')
          return await this.apply(tx, ctx, scope, cur, input.patch, 'bulkUpdate')
        })
        if (r.ok) {
          if (r.value.changed.length) changed++
          results.push({ id, ok: true })
        } else {
          const e = r.error as unknown
          if (!(e instanceof AppError)) throw e
          results.push({ id, ok: false, error: { code: e.extra.subcode ? String(e.extra.subcode) : e.code, detail: e.detail } })
          skipped.push({ id, error: e })
        }
      }
      return { changed, results }
    })
    return { written, skipped }
  }

  /** Atlanan kayıtların `denied` satırları (commit sonrası, ayrı işlem; §20.5). */
  async auditSkipped(ctx: WriteCtx, skipped: Array<{ id: string; error: AppError }>): Promise<void> {
    for (const s of skipped) {
      const deny = errorToDeny(s.error)
      if (classifyDenial(deny, { authenticated: true, write: true }) !== 'row') continue
      await this.d.audit.appendDeniedAsync({ principal: ctx.principal, action: 'bulkUpdate', recordType: 'issue', recordId: s.id, summary: `bulkUpdate reddedildi: ${s.error.code}`, requestId: ctx.requestId, deny })
    }
  }

  /* ===================== arşiv (K-24) ===================== */

  async archive(ctx: WriteCtx, ref: string, match: IfMatch): Promise<Written<{ row: IssueRow; body: IssueView }>> {
    const { repo } = this
    const { clock } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await repo.issueByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      unwrap(canArchive({ archived: cur.archived_at !== null }))
      const now = clock.nowIso()
      await repo.update('issue', cur.id, { archived_at: now }, now, cur.version)
      const row = (await repo.rawIssue(cur.id))!
      await this.activity(row, { kind: 'archived' }, ctx.principal)
      await tx.audit({ action: 'archiveIssue', recordType: 'issue', recordId: cur.id, ...auditDiff({ archivedAt: null }, { archivedAt: now }), summary: `${cur.key} arşivlendi` })
      return { row, body: await new IssueMapper(repo, scope).detail(row) }
    })
  }

  /* ===================== üst iş (K-22) ===================== */

  async setParent(ctx: WriteCtx, ref: string, input: z.infer<typeof SetParentInput>, match: IfMatch): Promise<Written<{ row: IssueRow; body: IssueView }>> {
    const { repo } = this
    const { clock } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await repo.issueByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      const mapper = new IssueMapper(repo, scope)
      if (input.parentId === cur.parent_id) return { row: cur, body: await mapper.detail(cur) }
      let parentRow: IssueRow | null = null
      if (input.parentId !== null) {
        parentRow = await repo.issueByRef(scope, input.parentId)
        if (!parentRow) throw notFound()
      }
      // Dünya: iş (eski ebeveyniyle), yeni ebeveyn ve onun zinciri; döngü ve devralınan spec'ler buradan hesaplanır.
      const w = await loadWorldAsync(repo, nodeOf(cur))
      const pw = parentRow ? await loadWorldAsync(repo, nodeOf(parentRow)) : null
      const issues = [...(pw?.issues ?? []), ...w.issues.filter((x) => !(pw?.issues ?? []).some((y) => y.id === x.id))]
      const specs = [...(pw?.specs ?? []), ...w.specs.filter((x) => !(pw?.specs ?? []).some((y) => y.id === x.id))]
      const plan = unwrap(
        planSetParent({ ...(w.issue as unknown as Issue), archived: cur.archived_at !== null, projectId: cur.project_id }, input.parentId, { specs, issues: issues as never }),
      )
      const probe = { ...w.issue, parentId: input.parentId }
      const next = { issue: probe, specs, issues: issues.map((x) => (x.id === cur.id ? probe : x)) }
      unwrap(canRebind(ctx.principal, w, next, await repo.subtreeHeight(cur.id, MAX_PARENT_DEPTH)))
      const f: Record<string, string | number | null> = { parent_id: input.parentId }
      if (plan.block) {
        const blocked = (await repo.stateBySlug(cur.project_id, 'blocked'))!
        f.status = 'blocked'
        f.state_id = blocked.id
        f.blocked_by_spec_id = plan.block.blockedBySpecId
        f.blocked_prev_status = cur.status
      }
      await repo.update('issue', cur.id, f, clock.nowIso(), cur.version)
      const row = (await repo.rawIssue(cur.id))!
      const fromKey = cur.parent_id ? ((await repo.rawIssue(cur.parent_id))?.key ?? null) : null
      await this.activity(row, { kind: 'updated', field: 'parentId', from: fromKey, to: parentRow?.key ?? null }, ctx.principal)
      await tx.audit({ action: 'setIssueParent', recordType: 'issue', recordId: cur.id, ...auditDiff({ parentId: cur.parent_id, status: cur.status }, { parentId: row.parent_id, status: row.status }), summary: `${cur.key} üst işi: ${parentRow?.key ?? 'yok'}${plan.block ? ' (spec imzası bekliyor, blocked)' : ''}` })
      return { row, body: await mapper.detail(row) }
    })
  }

  /* ===================== ilişki (K-23) ===================== */

  async addRelation(ctx: WriteCtx, ref: string, input: z.infer<typeof CreateRelationInput>): Promise<Written<{ type: RelationType; issueId: string }>> {
    const { repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const a = await repo.issueByRef(scope.forWriteGuard(), ref)
      if (!a) throw notFound()
      await guardProjectWriteAsync(repo, a)
      // karşı uç arşivli projedeyse de 409 (hangi uç olursa)
      const bw = await repo.issueByRef(scope.forWriteGuard(), input.targetId)
      if (bw) await guardProjectWriteAsync(repo, bw)
      const b = await repo.issueByRef(scope, input.targetId)
      if (b && a.id !== b.id && b.project_id !== a.project_id) throw validation({ path: 'targetId', code: 'other_project' })
      const dependency = input.type === 'blocks' || input.type === 'blocked_by' ? input.type : null
      // `exists` ve bulunamayan / kendisi hedefi `linkRelation`'daki `planRelation` reddeder.
      if (!dependency || !b || a.id === b.id || !(await this.addDependency(ctx.principal, a, b, dependency))) await this.linkRelation(ctx.principal, a, b, input.type)
      await tx.audit({ action: 'addRelation', recordType: 'issue', recordId: a.id, after: JSON.stringify({ type: input.type, target: b!.key }), summary: `${a.key} ${input.type} ${b!.key}` })
      return { type: input.type, issueId: b!.id }
    })
  }

  /** İki yöne satır ve etkinlik. */
  private async linkRelation(p: Principal, a: IssueRow, b: IssueRow | null, type: RelationType): Promise<void> {
    const { repo } = this
    const relations = async (id: string) => (await repo.rawRelationsOf(id)) as never
    const plan = unwrap(planRelation({ id: a.id, relations: await relations(a.id) }, b ? { id: b.id, relations: await relations(b.id) } : undefined, type))
    await repo.insertRelation(this.d.ids.next('rl'), a.id, b!.id, type)
    await repo.insertRelation(this.d.ids.next('rl'), b!.id, a.id, plan.inverse)
    await this.activity(a, { kind: 'relation', field: type, to: b!.key }, p)
    await this.activity(b!, { kind: 'relation', field: plan.inverse, to: a.key }, p)
  }

  /**
   * spec-0043 §7: döngü denetimi ve ekleme çağıranın yazma işlemindedir. `relates` / `duplicate` yerine geçer. Aynı yönde
   * bağımlılık varsa hiçbir şey yazmaz ve `false` döner.
   */
  private async addDependency(p: Principal, a: IssueRow, b: IssueRow, type: 'blocks' | 'blocked_by'): Promise<boolean> {
    const { repo } = this
    const pair = unwrap(planDependencyPair({ relations: (await repo.rawRelationsOf(a.id)) as never }, b.id, type))
    if (pair.action === 'exists') return false
    const [dependent, on] = type === 'blocked_by' ? [a, b] : [b, a]
    if (await repo.dependsOn(on.id, dependent.id)) unwrap(cycleInDependency())
    if (pair.action === 'replace') {
      await repo.deleteRelationPair(a.id, b.id)
      await this.activity(a, { kind: 'relation', field: 'removed', to: b.key }, p)
      await this.activity(b, { kind: 'relation', field: 'removed', to: a.key }, p)
    }
    await this.linkRelation(p, a, b, type)
    return true
  }

  async removeRelation(ctx: WriteCtx, ref: string, targetRef: string): Promise<Written<null>> {
    const { repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const a = await repo.issueByRef(scope.forWriteGuard(), ref)
      const b = await repo.issueByRef(scope.forWriteGuard(), targetRef)
      if (!a || !b) throw notFound()
      await guardProjectWriteAsync(repo, a)
      await guardProjectWriteAsync(repo, b)
      for (const [from, to] of [[a, b], [b, a]] as const) unwrap(canRemoveRelation(ctx.principal, { relations: (await repo.rawRelationsOf(from.id)) as never }, to.id))
      if (await repo.deleteRelationPair(a.id, b.id) === 0) throw notFound()
      // Başka projeye giden (yalnız veriden gelebilen) bağın anahtarı akışa yazılmaz: o projeyi göremeyen de okur.
      const same = a.project_id === b.project_id
      await this.activity(a, { kind: 'relation', field: 'removed', to: same ? b.key : null }, ctx.principal)
      await this.activity(b, { kind: 'relation', field: 'removed', to: same ? a.key : null }, ctx.principal)
      await tx.audit({ action: 'removeRelation', recordType: 'issue', recordId: a.id, ...(same ? { before: JSON.stringify({ target: b.key }) } : {}), summary: `${a.key} ilişkisi silindi${same ? `: ${b.key}` : ''}`, payload: { target: b.key } })
      return null
    })
  }

  /* ===================== yorum (K-19) ===================== */

  async addComment(ctx: WriteCtx, ref: string, input: z.infer<typeof CreateCommentInput>): Promise<Written<ReturnType<typeof mapComment>>> {
    const { repo } = this
    const { clock, ids } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const issue = await repo.issueByRef(scope.forWriteGuard(), ref)
      if (!issue) throw notFound()
      await guardProjectWriteAsync(repo, issue)
      // §20.7: ajan yorumu her zaman iç; CEO yorumu kaydın görünürlüğünde, istenirse iç.
      const visibility = ctx.principal.kind === 'agent' || input.visibility === 'internal' ? 'internal' : issue.visibility
      const row = { id: ids.next('cm'), record_type: 'issue', record_id: issue.id, author: actorLabel(ctx.principal), text: input.text, at: clock.nowIso(), visibility } as const
      await repo.insertComment(row)
      await repo.insertActivity({ id: ids.next('ac'), issue_id: issue.id, at: row.at, actor: row.author, kind: 'comment', field: null, from: null, to: null, text: cap(input.text, 200), visibility })
      await tx.audit({ action: 'addIssueComment', recordType: 'issue', recordId: issue.id, after: JSON.stringify({ commentId: row.id, textHash: sha256Hex(input.text) }), summary: `${issue.key} için yorum eklendi` })
      return mapComment(row)
    })
  }

  /* ===================== yardımcılar ===================== */

  /** Referans doğrulaması (K-13): aynı projede var mı; hata yalnız yol + kod. */
  private async resolveRefs(
    scope: Scope,
    projectId: string,
    r: { labels?: string[] | undefined; cycleId?: string | null | undefined; moduleIds?: string[] | undefined; moduleId?: string | null | undefined; assignee?: string | null | undefined; specRef?: string | null | undefined },
    errs: FieldErr[],
  ): Promise<{ labels: string[]; moduleIds: string[]; spec: SpecInfo | null }> {
    const { repo } = this
    const labels = sorted(r.labels ?? [])
    if (labels.length && (await repo.labelsInProject(projectId, labels)).length !== labels.length) errs.push({ path: 'labels', code: 'not_found' })
    if (r.cycleId && (await repo.windowIdsInProject('cycle', projectId, [r.cycleId])).length === 0) errs.push({ path: 'cycleId', code: 'not_found' })
    const moduleIds = ordered(r.moduleIds ?? [])
    if (moduleIds.length && (await repo.windowIdsInProject('module', projectId, moduleIds)).length !== moduleIds.length) errs.push({ path: 'moduleIds', code: 'not_found' })
    if (r.moduleId && (await repo.windowIdsInProject('module', projectId, [r.moduleId])).length === 0) errs.push({ path: 'moduleId', code: 'not_found' })
    if (r.assignee && r.assignee !== 'ceo' && !await repo.agentExists(r.assignee)) errs.push({ path: 'assignee', code: 'not_found' })
    let spec: SpecInfo | null = null
    if (r.specRef) {
      spec = await repo.specByRef(scope, r.specRef)
      if (!spec || spec.project_id !== projectId) {
        errs.push({ path: 'specRef', code: 'not_found' })
        spec = null
      }
    }
    return { labels, moduleIds, spec }
  }

  /** Spec → iş `implements` bağı (§20.9 C-19): servis yazar, uç yazmaz; izinli üçlü domain'de doğrulanır. */
  private async link(tx: AsyncTx, specId: string, issueId: string): Promise<void> {
    unwrap(checkLink('spec', 'issue', 'implements'))
    await this.repo.insertLink2(this.d.ids.next('lk'), 'spec', specId, 'issue', issueId, 'implements', actorLabel(tx.ctx.principal), this.d.clock.nowIso())
  }

  /** Etkinlik görünürlüğü ebeveyn kaydın görünürlüğüdür (yazım anında kopyalanır, §20.7). */
  private async activity(issue: IssueRow, a: { kind: 'created' | 'updated' | 'comment' | 'relation' | 'archived'; field?: string; from?: string | null; to?: string | null }, p: Principal): Promise<void> {
    await this.repo.insertActivity({ id: this.d.ids.next('ac'), issue_id: issue.id, at: this.d.clock.nowIso(), actor: actorLabel(p), kind: a.kind, field: a.field ?? null, from: a.from ?? null, to: a.to ?? null, text: null, visibility: issue.visibility })
  }
}

