import { namedScopeAsync } from '../work/named-scope.js'
import type { WorkRepo } from '../work/repo.js'
import type { QuestionRepo } from '../questions/repo.js'
import type { z } from 'zod'
import type { CompleteExpectationInput, CreateExpectationInput, ListAuditQuery, ListNotificationsQuery, ListSavedViewsQuery, MarkReadInput, SavedViewInput } from '@tabtab/api-contract'
import { SAVED_VIEW_LIMIT_PER_LIST } from '@tabtab/api-contract'
import { decodeCursor, encodeCursor } from '@tabtab/api-contract'
import { keyFor, type NotifyPrefsValue, type Principal, type Visibility } from '@tabtab/domain'
import type { AcceptedLoss } from '../audit/verify.js'
import type { VerifyJobResult } from '../jobs/handlers.js'
import { workerExecutor, type JobExecutor } from '../jobs/worker.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, ruleViolation, validation } from '../core/errors.js'
import { AppError } from '../http/problem.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { orderLen, type ListExtras } from '../core/listfilter.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import type { NotificationRow } from '../notifications/service.js'
import { actorLabel, auditDiff, guardProjectWriteAsync, mustProjectAsync } from '../work/common.js'
import { ESORT, MiscRepo, VISIBILITY_TABLES, type AuditRow, type ExpectationRow, type NodeType, type SavedViewRow, type VisibilityType } from './repo.js'

// Beklenenler (K-28), bildirim listesi, sayaç, denetim, zincir, görünürlük ucu (K-33), salt okunur kayıtlar (T-21).

type ExpectationView = ReturnType<typeof mapExpectation>

/** Beklenen yanıtı: domain `Expectation` - `links` + `rowVersion`. Sunucuda `kind/hint/to` türetilir; EK alanlar: `description`, `how`, `issueId`. */
export function mapExpectation(r: ExpectationRow) {
  return {
    id: r.id,
    key: r.key,
    title: r.title,
    phaseId: r.phase_id,
    projectId: r.project_id,
    visibility: r.visibility,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    rowVersion: r.version,
    status: r.status,
    kind: (r.issue_id ? 'engel' : 'is') as 'engel' | 'is',
    hint: r.how ?? '',
    to: '/?k=beklenen',
    note: r.note ?? '',
    doneAt: r.done_at,
    description: r.description,
    how: r.how,
    issueId: r.issue_id,
  }
}

export type NotificationActionView =
  | { type: 'answer'; questionId: string; options: Array<{ id: string; label: string }> }
  | { type: 'open'; to: string }
  | { type: 'complete'; expectationId: string }

export const mapNotification = (n: NotificationRow, forAgent: boolean, actions: NotificationActionView[] = [{ type: 'open', to: n.toPath }]) => ({
  id: n.id,
  // Sözleşmede `beklenen` türü yok (sayaç ayrı); liste `bildirim` olarak gösterir.
  kind: (n.kind === 'beklenen' ? 'bildirim' : n.kind) as 'soru' | 'onay' | 'bildirim',
  title: n.title,
  meta: n.meta,
  projectId: n.projectId ?? '',
  visibility: n.visibility,
  // Ajan görünümünde okundu durumu yoktur (§8.2).
  read: !forAgent && n.readAt !== null,
  urgent: n.urgent,
  ...(n.tone ? { tone: n.tone } : {}),
  to: n.toPath,
  recordId: n.recordId,
  createdAt: n.createdAt,
  channel: n.channel,
  recordType: n.recordType,
  actions,
})

export class MiscService {
  readonly repo: MiscRepo

  /** `GET /audit/verify` için uçuştaki iş: eşzamanlı çağrılar buna katılır. */
  private verifyRun: Promise<{ r: VerifyJobResult; expected: number }> | null = null
  /** `GET /audit/facets` artımlı önbelleği: aktör -> eylemler; `lastSeq`/`lastId` son taranan satırı (DB değişimini yakalar). */
  private facets_ = { lastSeq: 0, lastId: null as string | null, byActor: new Map<string, Set<string>>() }
  private readonly exec: JobExecutor

  constructor(private readonly d: CoreDeps, opts: { exec?: JobExecutor } = {}) {
    this.exec = opts.exec ?? workerExecutor
    this.repo = new MiscRepo(d.db)
    d.notifications.registerCounter('expectations', (p, ids, named) => this.repo.openExpectationCount(ids ? (named ? Scope.of(p).withArchived() : Scope.of(p)).narrow(ids) : Scope.of(p)))
  }

  private get store(): MiscRepo {
    return this.repo
  }

  private get work(): WorkRepo {
    return this.d.repo
  }

  private get questions(): QuestionRepo {
    return this.d.questions
  }

  private get notifications() {
    return this.d.notifications
  }

  /* ===================== beklenen ===================== */

  async listExpectations(p: Principal, q: ListExtras & { project?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<ExpectationView>> {
    assertCursorShape(q.cursor, orderLen(q.sort, ESORT))
    // Tam olarak bir proje adlandırıldıysa arşivliyse yalnız CEO görür (REQ-4); çok projeli süzgeçte gizli kalır.
    const { project, ...rest } = q
    const { scope, ids } = await namedScopeAsync(this.work, p, project)
    const page = await this.store.listExpectations(scope, { ...rest, projects: ids })
    return { ...page, items: page.items.map(mapExpectation) }
  }

  /** Tek beklenen: liste ile aynı kapsam (görünürlük/müşteri görünümü/ajan proje kapsamı). */
  async getExpectation(p: Principal, ref: string): Promise<{ row: ExpectationRow; body: ExpectationView }> {
    // Kimlikle tek kayıt: arşivli proje kaydını yalnız CEO açar (REQ-4).
    const row = await this.store.expectationByRef(Scope.of(p).withArchived(), ref)
    if (!row) throw notFound()
    return { row, body: mapExpectation(row) }
  }

  async createExpectation(ctx: WriteCtx, input: z.infer<typeof CreateExpectationInput>): Promise<Written<{ row: ExpectationRow; body: { id: string; key: string } }>> {
    const { clock, ids, notifications } = this.d
    const repo = this.work
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(repo, scope, input.projectId)
      let issueId: string | null = null
      if (input.issueId !== undefined) {
        const issue = await this.store.issueInProject(scope, input.issueId, project.id)
        if (!issue) throw validation({ path: 'issueId', code: 'not_found' })
        issueId = issue.id
      }
      const now = clock.nowIso()
      const by = actorLabel(ctx.principal)
      const id = ids.next('ex')
      const n = await repo.nextCounter(project.id, 'expectation')
      const row: ExpectationRow = { id, key: keyFor.expectation(project.code, n), project_id: project.id, phase_id: null, title: input.title, status: 'open', visibility: 'internal', created_at: now, updated_at: now, version: 1, archived_at: null, created_by: by, description: input.description, how: input.how ?? null, source: by, issue_id: issueId, note: null, done_at: null }
      await this.store.insertExpectation(row)
      await notifications.notifyAsync({ event: 'expectation_added', title: `Yeni iş sende: ${row.title}`, meta: `${by} · ${row.key}`, projectId: project.id, record: { type: 'expectation', id, visibility: 'internal' }, toPath: '/?k=beklenen', internalTitle: true })
      await tx.audit({ action: 'createExpectation', recordType: 'expectation', recordId: id, ...auditDiff(null, { key: row.key, title: row.title, issueId }), summary: `Beklenen eklendi: ${row.key}` })
      return { row, body: { id, key: row.key } }
    })
  }

  /** K-28: yalnız CEO; `open` olmalı; not isteğe bağlı. */
  async completeExpectation(ctx: WriteCtx, ref: string, input: z.infer<typeof CompleteExpectationInput>, match: IfMatch): Promise<Written<{ row: ExpectationRow; body: ExpectationView }>> {
    const { clock, notifications } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.expectationByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.work, cur)
      assertMatch(match, cur)
      if (cur.status !== 'open') throw ruleViolation('wrong_stage', `${cur.key} zaten kapalı.`)
      const now = clock.nowIso()
      await this.store.updateExpectation(cur.id, { status: 'done', note: input.note ?? null, done_at: now }, now, cur.version)
      await notifications.markRecordReadAsync('expectation', cur.id)
      const row = (await this.store.rawExpectation(cur.id))!
      await tx.audit({ action: 'completeExpectation', recordType: 'expectation', recordId: cur.id, ...auditDiff({ status: 'open' }, { status: 'done', hasNote: input.note !== undefined }), summary: `${cur.key} tamamlandı` })
      return { row, body: mapExpectation(row) }
    })
  }

  /* ===================== bildirim ===================== */

  async listNotifications(p: Principal, q: z.infer<typeof ListNotificationsQuery>, projectIds?: readonly string[]): Promise<Page<ReturnType<typeof mapNotification>>> {
    return this.d.db.readTx(async () => {
      assertCursorShape(q.cursor, 1)
      const limit = q.limit
      let before: { createdAt: string; id: string } | undefined
      if (q.cursor !== undefined) {
        const c = decodeCursor(q.cursor)
        if (c.ok && typeof c.values[0] === 'string') before = { createdAt: c.values[0], id: c.id }
      }
      const kinds = q.kind?.flatMap((k) => (k === 'bildirim' ? (['bildirim', 'beklenen'] as const) : [k]))
      const agent = p.kind === 'agent'
      const rows = await this.notifications.list(p, { unreadOnly: q.unread === true, ...(kinds ? { kinds } : {}), limit: limit + 1, ...(before ? { before } : {}), ...(projectIds ? { projectIds } : {}) })
      const more = rows.length > limit
      const slice = more ? rows.slice(0, limit) : rows
      const last = slice.at(-1)
      return {
        items: await Promise.all(slice.map(async (n) => mapNotification(n, agent, agent ? undefined : await this.actionsOf(n)))),
        nextCursor: more && last ? encodeCursor([last.createdAt], last.id) : null,
        total: await this.notifications.count(p, { unreadOnly: q.unread === true, ...(kinds ? { kinds } : {}) }),
      }
    })
  }

  /**
   * Bildirimden doğrudan eylem ipuçları (F-120): açık soruda şıklar (cevap mevcut `answerQuestion` ucundan gider), açık beklenende
   * "tamam", her satırda "aç". Onay ASLA bildirimden verilmez: yalnız `open` (imza/zarf onayı kendi ekranında WebAuthn ile).
   */
  private async actionsOf(n: NotificationRow): Promise<NotificationActionView[]> {
    const out: NotificationActionView[] = []
    if (n.recordType === 'question' && n.recordId) {
      const q = await this.questions.rawQuestion(n.recordId)
      if (q && q.status === 'open') out.push({ type: 'answer', questionId: q.id, options: (await this.questions.optionsOf(q.id)).map((o) => ({ id: o.id, label: o.label })) })
    } else if (n.recordType === 'expectation' && n.recordId) {
      const e = await this.store.rawExpectation(n.recordId)
      if (e && e.status === 'open') out.push({ type: 'complete', expectationId: e.id })
    }
    out.push({ type: 'open', to: n.toPath })
    return out
  }

  async getNotifyPrefs(): Promise<NotifyPrefsValue> {
    return this.notifications.prefs()
  }

  async setNotifyPrefs(ctx: WriteCtx, prefs: NotifyPrefsValue): Promise<Written<NotifyPrefsValue>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const before = await this.notifications.prefs()
      for (const id of prefs.mutedProjects) if (!await this.work.projectByRef(Scope.of(ctx.principal), id)) throw validation({ path: 'mutedProjects', code: 'not_found' })
      await this.notifications.savePrefs(prefs)
      await tx.audit({ action: 'updateNotifyPrefs', recordType: 'notification', recordId: 'prefs', ...auditDiff({ quiet: before.quiet, urgentBypass: before.urgentBypass, muted: before.mutedProjects.length }, { quiet: prefs.quiet, urgentBypass: prefs.urgentBypass, muted: prefs.mutedProjects.length }), summary: 'Bildirim tercihleri güncellendi' })
      return prefs
    })
  }

  /** Dış bildirim durumu (yapılandırma bayrakları + teslim günlüğü). Sır ve tam adres dönmez. */
  externalStatus() {
    return this.d.external.status()
  }

  /** "Test gönder": yalnız yapılandırılmış kanallara; dakikada en fazla bir; denetlenir. Ağ çağrısı işlem DIŞINDA. */
  async sendExternalTest(ctx: WriteCtx) {
    const ext = this.d.external
    if (!ext.anyConfigured()) throw new AppError(409, 'not_configured', 'Not configured', 'External notifications are not configured.')
    // Sınır denetimi, denetim satırı ve teslim satırı tek işlemde; gönderim COMMIT'ten sonra, sonuç teslim satırına yazılır.
    const opened = await this.d.uow.writeAsync(ctx, async (tx) => {
      const wait = await ext.testRetryAfter()
      if (wait > 0) throw new AppError(429, 'rate_limited', 'Too many requests', 'A test was sent recently; retry later.', {}, { 'retry-after': String(wait) })
      const ids = await ext.openTest()
      await tx.audit({ action: 'testExternalNotify', recordType: 'notification', recordId: 'external', after: { targets: Object.keys(ids) }, summary: 'Dış bildirim testi istendi' })
      return ids
    })
    return { auditId: opened.auditId, value: { results: await ext.runTest(opened.value) } }
  }

  async markRead(p: Principal, input: z.infer<typeof MarkReadInput>): Promise<{ count: number }> {
    let projectId: string | undefined
    if (input.project !== undefined) {
      const proj = await this.work.projectByRef(Scope.of(p), input.project)
      if (!proj) throw notFound()
      projectId = proj.id
    }
    return { count: await this.d.db.tx(async () => this.notifications.markRead(p, 'ids' in input ? input.ids : undefined, projectId)) }
  }

  /** `?project=` kod/id listesi görünür projelere çözülür; çözülmeyen ad sayıya girmez (boş küme = 0). */
  async counters(p: Principal, project?: string[]) {
    const { ids } = await namedScopeAsync(this.work, p, project)
    return this.d.notifications.countersAsync(p, ids)
  }

  /* ===================== denetim ===================== */

  /** Ajan yalnız kendi satırlarını görür (`actor_id = agentId`, §8.2); istemcinin `actor` değeri ajan için yok sayılır. */
  async listAudit(p: Principal, q: z.infer<typeof ListAuditQuery>): Promise<Page<ReturnType<typeof mapAudit>>> {
    assertCursorShape(q.cursor, 3)
    const { actor, action, ...rest } = q
    const page = await this.store.listAudit({ ...rest, ...(action ? { action: action.split(',') } : {}), ...(p.kind === 'agent' ? { actor: [p.agentId] } : actor ? { actor: actor.split(',') } : {}) })
    return { ...page, items: page.items.map(mapAudit) }
  }

  /** Süzgeç seçenekleri: aktörler indeksten, eylemler artımlı bellek önbelleğinden. Ajan yalnız kendi aktörünü/eylemlerini görür. */
  async auditFacets(p: Principal): Promise<{ actors: string[]; actions: string[] }> {
    return this.d.db.readTx(async () => {
      const c = this.facets_
      const max = await this.store.maxAuditSeq()
      if (c.lastSeq > 0 && (max < c.lastSeq || await this.store.auditIdAt(c.lastSeq) !== c.lastId)) {
        c.byActor.clear()
        c.lastSeq = 0
        c.lastId = null
      }
      if (max > c.lastSeq) {
        for (const r of await this.store.auditPairsAfter(c.lastSeq)) {
          let set = c.byActor.get(r.actor_id)
          if (!set) c.byActor.set(r.actor_id, (set = new Set()))
          set.add(r.action)
        }
        c.lastSeq = max
        c.lastId = await this.store.auditIdAt(max)
      }
      if (p.kind === 'agent') return { actors: c.byActor.has(p.agentId) ? [p.agentId] : [], actions: [...(c.byActor.get(p.agentId) ?? [])].sort() }
      const actions = new Set<string>()
      for (const set of c.byActor.values()) for (const a of set) actions.add(a)
      return { actors: await this.store.distinctActors(), actions: [...actions].sort() }
    })
  }

  /**
   * Zincir + çapa doğrulaması (§13, §20.8-4), işçi iş parçacığında (`auditVerifyJob`, TAM zincir). Uçuştaki bir koşu varsa ona katılır:
   * katılan çağrı, koşu başlamadan sonra yapılan değişikliği görmeyebilir (koşu başlangıç anının görüntüsüdür). İşçi yok/başarısız: 503.
   */
  async verify(): Promise<{ ok: boolean; checked: number; brokenAtSeq?: number; lastAnchor: { seq: number; at: string } | null; acceptedLosses: AcceptedLoss[] }> {
    let cur = this.verifyRun
    if (!cur) {
      // Paylaşılan iş ilk `await`'ten önce atanır: eşzamanlı çağrılar aynı koşuya katılır. Başarısız koşu da bırakılır.
      // eslint-disable-next-line tabtab/promise-handled -- uçuştaki koşu paylaşılır; aşağıda beklenir
      cur = (async () => {
        // Satır sayısı koşudan ÖNCE alınır (kayıt yalnız eklenir): işçi (bozulma bulunmadan) bundan az satır doğruladıysa (örn. 0: yanlış/boş veritabanına baktı) "ok" denmez.
        const expected = await this.store.auditCount()
        const r = await this.exec<VerifyJobResult>('audit-verify', this.d.dbPath, this.d.config.anchorsDir ? { anchorsDir: this.d.config.anchorsDir, ...(this.d.config.anchorSpoolDir ? { spoolDir: this.d.config.anchorSpoolDir } : {}) } : {})
        return { r, expected }
      })()
      const run = cur
      this.verifyRun = run
      const clear = (): void => {
        if (this.verifyRun === run) this.verifyRun = null
      }
      run.then(clear, clear)
    }
    let r: VerifyJobResult
    try {
      const done = await cur
      r = done.r
      if (r.chain.ok && r.chain.count < done.expected) throw new Error(`worker checked ${r.chain.count} of ${done.expected} rows`)
    } catch (e) {
      this.d.logger.error({ err: (e as Error).message }, 'audit verify worker failed')
      throw new AppError(503, 'verify_unavailable', 'Verification unavailable', 'The audit verification worker is unavailable; no result was produced.', {}, { 'retry-after': '5' })
    }
    const { chain, anchors } = r
    const lastAnchor = anchors?.lastAnchorSeq != null && anchors.lastAnchorAt ? { seq: anchors.lastAnchorSeq, at: anchors.lastAnchorAt } : await this.store.lastAnchor()
    const broken = !chain.ok ? Math.max(chain.brokenAtSeq, 1) : anchors && !anchors.ok ? Math.max(anchors.mismatches[0]?.seq ?? 1, 1) : undefined
    return { ok: chain.ok && (anchors?.ok ?? true), checked: chain.count, ...(broken !== undefined ? { brokenAtSeq: broken } : {}), lastAnchor, acceptedLosses: anchors?.acceptedLosses ?? [] }
  }

  /* ===================== bağ zinciri ===================== */

  /** Derinlik ≤ 8, görünürlük süzgeçli (görünmeyen düğüm ve ona giden kenar yok); başlangıç görünmezse 404. */
  async chain(p: Principal, type: NodeType, ref: string) {
    return this.d.db.readTx(async () => {
      const scope = Scope.of(p)
      // Kimlikle açılan başlangıç düğümü arşivliyse yalnız CEO görür (REQ-4); komşular her zaman gizle kipiyle çözülür.
      const start = await this.store.node(scope.withArchived(), type, ref)
      if (!start) throw notFound()
      // Başlangıç arşivli projedeyse (CEO) aynı projenin komşuları da döner (soru/karar komşuluğuyla aynı kural); başka arşivli proje gizli kalır.
      const archivedPid = await this.store.archivedProjectOf(type, start.id)
      const sameArchived = archivedPid ? scope.withArchived().narrow([archivedPid]) : null
      const nodes = new Map([[start.id, start]])
      const edges = new Map<string, { from: string; to: string; kind: 'answers' | 'derives' | 'implements' | 'supersedes' }>()
      let frontier: Array<{ type: NodeType; id: string }> = [{ type, id: start.id }]
      const seen = new Set([start.id])
      for (let depth = 0; depth < 8 && frontier.length; depth++) {
        const next: typeof frontier = []
        for (const n of frontier) {
          for (const l of await this.store.linksOf(n.type, n.id)) {
            const other = l.from_id === n.id && l.from_type === n.type ? { type: l.to_type, id: l.to_id } : { type: l.from_type, id: l.from_id }
            let node = nodes.get(other.id)
            if (!node && !seen.has(other.id)) {
              seen.add(other.id)
              const found = await this.store.node(scope, other.type, other.id) ?? (sameArchived ? await this.store.node(sameArchived, other.type, other.id) : null)
              if (found) {
                nodes.set(found.id, found)
                next.push(other)
                node = found
              }
            }
            if (node) edges.set(`${l.from_id}>${l.to_id}>${l.kind}`, { from: l.from_id, to: l.to_id, kind: l.kind })
          }
        }
        frontier = next
      }
      return { nodes: [...nodes.values()], edges: [...edges.values()] }
    })
  }

  /* ===================== kayıtlı görünümler (WP-15, yalnız CEO) ===================== */

  async listSavedViews(input: z.infer<typeof ListSavedViewsQuery>): Promise<{ items: SavedViewView[] }> {
    return { items: (await this.store.savedViews(input.list)).map(mapSavedView) }
  }

  async createSavedView(ctx: WriteCtx, input: z.infer<typeof SavedViewInput>): Promise<Written<SavedViewView>> {
    const { clock, ids } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      if (await this.store.savedViewCount(input.list) >= SAVED_VIEW_LIMIT_PER_LIST) throw validation({ path: 'list', code: 'limit' })
      const row: SavedViewRow = { id: ids.next('vw'), list: input.list, label: input.label, query: input.query.replace(/^\?/, ''), created_at: clock.nowIso() }
      await this.store.savedViewInsert(row)
      await tx.audit({ action: 'createSavedView', recordType: 'saved_view', recordId: row.id, after: JSON.stringify({ list: row.list, label: row.label }), summary: `Görünüm kaydedildi: ${row.label}` })
      return mapSavedView(row)
    })
  }

  async deleteSavedView(ctx: WriteCtx, id: string): Promise<Written<null>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.savedViewById(id)
      if (!cur || await this.store.savedViewDelete(id) === 0) throw notFound()
      await tx.audit({ action: 'deleteSavedView', recordType: 'saved_view', recordId: id, before: JSON.stringify({ list: cur.list, label: cur.label }), summary: `Görünüm silindi: ${cur.label}` })
      return null
    })
  }

  /* ===================== arayüz tercihleri (yalnız CEO) ===================== */

  async getUiPrefs(): Promise<{ issues_view: string | null }> {
    return { issues_view: (await this.store.uiPrefs()).issues_view ?? null }
  }

  async setUiPref(ctx: WriteCtx, key: 'issues_view', value: string): Promise<Written<{ issues_view: string | null }>> {
    return this.d.uow.writeAsync(ctx, async () => {
      await this.store.uiPrefSet(key, value, this.d.clock.nowIso())
      return await this.getUiPrefs()
    })
  }

  /* ===================== görünürlük (K-33) ===================== */

  async setVisibility(ctx: WriteCtx, type: VisibilityType, ref: string, visibility: Visibility, match: IfMatch): Promise<Written<{ id: string; visibility: Visibility; rowVersion: number }>> {
    const { clock, notifications } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.store.visibilityTarget(Scope.of(ctx.principal).forWriteGuard(), type, ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.work, cur.projectId)
      assertMatch(match, cur)
      if (cur.visibility === visibility) return { id: cur.id, visibility, rowVersion: cur.version }
      await this.store.setVisibility(type, cur.id, visibility, clock.nowIso(), cur.version)
      await notifications.syncVisibilityAsync(VISIBILITY_TABLES[type][0], cur.id, visibility)
      await tx.audit({ action: 'setVisibility', recordType: VISIBILITY_TABLES[type][0], recordId: cur.id, ...auditDiff({ visibility: cur.visibility }, { visibility }), summary: `${cur.key} görünürlüğü: ${visibility}` })
      return { id: cur.id, visibility, rowVersion: cur.version + 1 }
    })
  }
}

export type SavedViewView = { id: string; list: string; label: string; query: string; createdAt: string }
export const mapSavedView = (r: SavedViewRow): SavedViewView => ({ id: r.id, list: r.list, label: r.label, query: r.query, createdAt: r.created_at })

export const mapAudit = (a: AuditRow) => ({ seq: a.seq, at: a.at, actor: a.actor_id, action: a.action, recordType: a.record_type, recordId: a.record_id, summary: a.summary, result: a.result, reason: a.reason, ...(a.queued_at === null ? {} : { queuedAt: a.queued_at }) })
