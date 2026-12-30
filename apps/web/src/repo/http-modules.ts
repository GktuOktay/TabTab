import { LIST_TRUNCATED_TEXT } from './messages'
import {
  AgentView,
  Approval as ApprovalSchema,
  ApprovalPage,
  AuditFacets,
  AuditPage,
  AuditVerify,
  BulkIssuesResponse,
  Comment as CommentSchema,
  Counters,
  CreateIssueResponse,
  CreateTokenResponse,
  Cycle as CycleSchema,
  Decision as DecisionSchema,
  DecisionPage,
  Expectation as ExpectationSchema,
  ExpectationPage,
  Issue as IssueSchema,
  IssueComment,
  IssuePage,
  IssueRelation,
  IssueState as IssueStateSchema,
  Label as LabelSchema,
  MarkReadResponse,
  Module as ModuleSchema,
  NotificationPage,
  ExternalNotifyStatus,
  ExternalNotifyTestResult,
  NotifyPrefs,
  PatchIssueResponse,
  SetVisibilityResponse,
  Question as QuestionSchema,
  QuestionPage,
  SignOptionsResponse,
  SignatureSourceState,
  SpecGitSignature,
  SignSpecResponse,
  Spec as SpecSchema,
  SpecPage,
  SpecVersion,
  z,
} from '@tabtab/api-contract'
import { ActivityPage, SavedView, SavedViewPage, UiPrefs } from '@tabtab/api-contract'
import type { Issue } from '@tabtab/domain'
import type { ViewsRepo } from './types'
import type { HttpClient, Schema } from './http-client'
import { toApproval, toAudit, toCycle, toDecision, toExpectation, toIssue, toLabel, toModule, toNotification, toQuestion, toSpec, toState } from './http-map'
import { fail, succeed, type AgentAccount, type AgentsRepo, type ApprovalsRepo, type AuditRepo, type CountersRepo, type DecisionsRepo, type ExpectationsRepo, type IssuePatch, type IssuesRepo, type NotificationsRepo, type QuestionsRepo, type Result, type SpecsRepo } from './types'
import { webauthnError, webauthnGet } from './webauthn'

export const MAX_PAGES = 20
/** Tam liste sınırı aşıldığında verilen hata kodu (spec 0018 REQ-13); `messages.ts` anahtarı T-6'da gelir, o zamana dek `reason` okunur Türkçe metindir. */
export const LIST_TRUNCATED = 'list.truncated'
const enc = encodeURIComponent

/** Tüm sayfaları toplar (`limit=200`, en çok 20 sayfa). Sınıra varıp imleç kalırsa kesik veri DÖNMEZ: `list.truncated` hatası verir. */
export async function fetchAll<T, U>(c: HttpClient, path: string, schema: Schema<{ items: T[]; nextCursor: string | null }>, map: (x: T) => U | null): Promise<Result<U[]>> {
  const out: U[] = []
  let cursor: string | null = null
  const sep = path.includes('?') ? '&' : '?'
  for (let i = 0; i < MAX_PAGES; i++) {
    const r: Result<{ items: T[]; nextCursor: string | null }> = await c.request('GET', `${path}${sep}limit=200${cursor ? `&cursor=${enc(cursor)}` : ''}`, { schema })
    if (!r.ok) return r
    for (const x of r.data.items) {
      const m = map(x)
      if (m !== null) out.push(m)
    }
    cursor = r.data.nextCursor
    if (!cursor) break
  }
  if (cursor) return fail(LIST_TRUNCATED, LIST_TRUNCATED_TEXT, 422)
  return succeed(out)
}

/** Tek sayfa (WP-18): sunucu süzer, sıralar, sayar. `params` boş değerleri atlanır. */
export async function fetchPage<T, U>(c: HttpClient, path: string, schema: Schema<{ items: T[]; nextCursor: string | null; total: number }>, map: (x: T) => U, params: Record<string, string>, cursor?: string, limit = 100): Promise<Result<{ items: U[]; nextCursor: string | null; total: number }>> {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v)
  qs.set('limit', String(limit))
  if (cursor) qs.set('cursor', cursor)
  const r = await c.request('GET', `${path}?${qs.toString()}`, { schema })
  return r.ok ? succeed({ items: r.data.items.map(map), nextCursor: r.data.nextCursor, total: r.data.total }) : r
}

/* ---------- imza / onay kanıtı: oturum (varsayılan) ya da isteğe bağlı passkey (ADR-0008) ---------- */

type SignBody = { subjectType: 'spec' | 'approval' | 'decision' | 'token' | 'policy' | 'credential' | 'signature_source'; subjectId: string; versionN?: number; bind?: Record<string, unknown> }
export type Assertion = Awaited<ReturnType<typeof webauthnGet>>

/**
 * `/sign/options` -> `navigator.credentials.get` (§12.1). Hata ve iptal `Result` olarak döner;
 * `403 webauthn_required` ve `422 assertion_invalid` çağıran tarafta imza penceresinde kalır (yalnız 401 girişe atar).
 */
/** Oturum yeter (ADR-0008): kanıt gönderilmez. Sunucu `403 webauthn_required` derse (politika kipi `webauthn`) passkey akışına geçilir. */
export async function withStepUp<T>(c: HttpClient, body: SignBody, send: (proof: { nonce: string; assertion: Assertion } | null) => Promise<Result<T>>, passkeyFirst = false): Promise<Result<T>> {
  if (!passkeyFirst) {
    const r = await send(null)
    if (r.ok || r.code !== 'webauthn_required') return r
  }
  const sig = await signWithPasskey(c, body)
  if (!sig.ok) return sig
  return send(sig.data)
}

export async function signWithPasskey(c: HttpClient, body: SignBody): Promise<Result<{ nonce: string; assertion: Assertion }>> {
  const o = await c.request('POST', '/sign/options', { body, schema: SignOptionsResponse, secret: true })
  if (!o.ok) return o
  try {
    const assertion = await webauthnGet({ challenge: o.data.challenge, allowCredentials: o.data.allowCredentials, timeout: o.data.timeout, userVerification: 'required' })
    return succeed({ nonce: o.data.nonce, assertion })
  } catch (e) {
    return webauthnError(e)
  }
}

const ProjectsMetaSchema = z.object({ states: z.array(IssueStateSchema), labels: z.array(LabelSchema), cycles: z.array(CycleSchema), modules: z.array(ModuleSchema) })

/* ---------- işler ---------- */

interface IssuePatchBody {
  title?: string
  body?: string
  priority?: string
  assignee?: string | null
  labels?: string[]
  cycleId?: string | null
  moduleIds?: string[]
  moduleId?: string | null
  estimate?: number
  startDate?: string | null
  due?: string | null
  paused?: boolean
  stateId?: string
  specRef?: string | null
  position?: { after: string | null; before: string | null }
}

/**
 * Ön yüz yaması -> REST gövdesi. `status` (durum kısa adı) ayrı döner: `:move` ile uygulanır; `visibility` ayrı uçtur
 * (`PATCH /issues/{id}/visibility`, yalnız CEO) ve ayrı döner.
 *
 * - Atanan: §20.9 tek `assignee`; `assignees[0]` gider (arayüz tek atanan seçtirir).
 * - Modül: `moduleIds` kümeyi açıkça değiştirir (ilk öğe birincil); yalnız `moduleId` gelirse o birincil olur ve kümedeki
 *   diğer modüller kalır (sunucu `IssuePatch.moduleId`, domain `planModuleSet`); `null` yalnız birincili çıkarır.
 * - `refs`: sunucuda yalnız spec bağı yazılabilir (`specRef`, `implements` bağı; C-19). Diğer ref türleri sunucuya
 *   yazılmaz (bağları servisler otomatik üretir); `refs` içinde spec yoksa spec bağı kalkar.
 */
export function toIssuePatch(p: IssuePatch): { body: IssuePatchBody; status?: Issue['status']; visibility?: Issue['visibility'] } {
  const body: IssuePatchBody = {}
  if (p.title !== undefined) body.title = p.title
  if (p.description !== undefined) body.body = p.description
  if (p.priority !== undefined) body.priority = p.priority
  if (p.assignees !== undefined) body.assignee = p.assignees[0] ?? null
  if (p.labelIds !== undefined) body.labels = p.labelIds
  if (p.cycleId !== undefined) body.cycleId = p.cycleId
  if (p.moduleIds !== undefined) body.moduleIds = p.moduleIds
  else if (p.moduleId !== undefined) body.moduleId = p.moduleId
  if (p.refs !== undefined) body.specRef = p.refs.find((r) => r.kind === 'spec')?.id ?? null
  if (p.estimate !== undefined) body.estimate = p.estimate
  if (p.startDate !== undefined) body.startDate = p.startDate
  if (p.dueDate !== undefined) body.due = p.dueDate
  if (p.paused !== undefined) body.paused = p.paused
  if (p.stateId !== undefined) body.stateId = p.stateId
  if (p.position !== undefined) body.position = p.position
  return { body, status: p.stateId === undefined ? p.status : undefined, visibility: p.visibility }
}

export function makeIssues(c: HttpClient): IssuesRepo {
  const res = (id: string) => ({ resource: `/issues/${enc(id)}` })
  const patch = async (id: string, p: IssuePatch): Promise<Result<Issue>> => {
    const { body, status, visibility } = toIssuePatch(p)
    let last: Result<Issue> | null = null
    if (Object.keys(body).length) {
      const r = await c.request('PATCH', `/issues/${enc(id)}`, { body, schema: PatchIssueResponse, ifMatch: true })
      if (!r.ok) return r
      last = succeed(toIssue(r.data.issue))
    }
    if (status) {
      const r = await c.request('POST', `/issues/${enc(id)}:move`, { body: { status }, schema: IssueSchema, ifMatch: true, ...res(id) })
      if (!r.ok) return r
      last = succeed(toIssue(r.data))
    }
    if (visibility) {
      // Görünürlük ayrı uç (K-33, yalnız CEO); ETag kaynak yolunda tutulur. Sonuç güncel kaydı döner.
      const r = await c.request('PATCH', `/issues/${enc(id)}/visibility`, { body: { visibility }, schema: SetVisibilityResponse, ifMatch: true, ...res(id) })
      if (!r.ok) return r
      last = null
    }
    return last ?? c.request('GET', `/issues/${enc(id)}`, { schema: IssueSchema }).then((r) => (r.ok ? succeed(toIssue(r.data)) : r))
  }
  return {
    async activity(id, cursor, limit) {
      const qs = new URLSearchParams()
      if (cursor) qs.set('cursor', cursor)
      if (limit) qs.set('limit', String(limit))
      const q = qs.toString()
      return c.request('GET', `/issues/${enc(id)}/activity${q ? `?${q}` : ''}`, { schema: ActivityPage })
    },
    async setWipLimit(projectId, stateId, limit) {
      const r = await c.request('PATCH', `/projects/${enc(projectId)}/states/${enc(stateId)}`, { body: { wipLimit: limit }, schema: IssueStateSchema })
      return r.ok ? succeed(toState(r.data)) : r
    },
    list: () => fetchAll(c, '/issues', IssuePage, toIssue),
    page: (params, cursor, limit) => fetchPage(c, '/issues', IssuePage, toIssue, params, cursor, limit),
    async get(id) {
      const r = await c.request('GET', `/issues/${enc(id)}`, { schema: IssueSchema })
      return r.ok ? succeed(toIssue(r.data)) : r
    },
    // Tek çağrı: `GET /projects/meta` (görünür tüm projeler; proje sayısıyla istek sayısı büyümez). `projectIds` verilirse istemcide süzülür.
    async meta(projectIds) {
      const r = await c.request('GET', '/projects/meta', { schema: ProjectsMetaSchema })
      if (!r.ok) return r
      const keep = projectIds ? new Set(projectIds) : null
      const of = <T extends { projectId: string }>(xs: T[]) => (keep ? xs.filter((x) => keep.has(x.projectId)) : xs)
      return succeed({ states: of(r.data.states).map(toState), labels: of(r.data.labels).map(toLabel), cycles: of(r.data.cycles).map(toCycle), modules: of(r.data.modules).map(toModule) })
    },
    async create(i) {
      const r = await c.request('POST', '/issues', {
        body: JSON.parse(
          JSON.stringify({
            projectId: i.projectId,
            title: i.title,
            body: i.description,
            status: i.status,
            priority: i.priority,
            assignee: i.assignees?.[0],
            labels: i.labelIds,
            cycleId: i.cycleId ?? undefined,
            moduleIds: i.moduleIds ?? (i.moduleId ? [i.moduleId] : undefined),
            parentId: i.parentId ?? undefined,
            specRef: i.specRef ?? undefined,
            due: i.dueDate ?? undefined,
            estimate: i.estimate,
            visibility: i.visibility,
          }),
        ),
        schema: CreateIssueResponse,
      })
      if (!r.ok) return r
      const { blockedBy: _b, ...issue } = r.data
      void _b
      return succeed(toIssue(issue))
    },
    update: patch,
    async bulk(ids, p) {
      const { body, status, visibility } = toIssuePatch(p)
      let changed = 0
      if (Object.keys(body).length) {
        const ifVersions: Record<string, number> = {}
        for (const id of ids) {
          const tag = c.etagOf(`/issues/${id}`)
          const m = /:(\d+)"$/.exec(tag ?? '')
          if (m) ifVersions[id] = Number(m[1])
          else {
            const g = await c.request('GET', `/issues/${enc(id)}`, { schema: IssueSchema })
            if (!g.ok) return g
            ifVersions[id] = g.data.rowVersion
          }
        }
        const r = await c.request('POST', '/issues:bulk', { body: { ids, patch: body, ifVersions }, schema: BulkIssuesResponse })
        if (!r.ok) return r
        changed = r.data.changed
      }
      if (status) {
        for (const id of ids) {
          const r = await c.request('POST', `/issues/${enc(id)}:move`, { body: { status }, schema: IssueSchema, ifMatch: true, ...res(id) })
          if (r.ok) changed++
        }
      }
      if (visibility) {
        for (const id of ids) {
          const r = await c.request('PATCH', `/issues/${enc(id)}/visibility`, { body: { visibility }, schema: SetVisibilityResponse, ifMatch: true, ...res(id) })
          if (r.ok && !Object.keys(body).length && !status) changed++
        }
      }
      return succeed(changed)
    },
    async archive(id) {
      const r = await c.request('POST', `/issues/${enc(id)}:archive`, { schema: IssueSchema, ifMatch: true, ...res(id) })
      return r.ok ? succeed(toIssue(r.data)) : r
    },
    async setParent(id, parentId) {
      const r = await c.request('POST', `/issues/${enc(id)}:set-parent`, { body: { parentId }, schema: IssueSchema, ifMatch: true, ...res(id) })
      return r.ok ? succeed(toIssue(r.data)) : r
    },
    async addRelation(id, type, targetId) {
      const r = await c.request('POST', `/issues/${enc(id)}/relations`, { body: { type, targetId }, schema: IssueRelation })
      return r.ok ? succeed(null) : r
    },
    removeRelation: (id, targetId) => c.request('DELETE', `/issues/${enc(id)}/relations/${enc(targetId)}`),
    async addComment(id, text) {
      const r = await c.request('POST', `/issues/${enc(id)}/comments`, { body: { text }, schema: IssueComment })
      return r.ok ? succeed(null) : r
    },
  }
}

/* ---------- sorular ve kararlar ---------- */

export function makeQuestions(c: HttpClient): QuestionsRepo {
  return {
    list: () => fetchAll(c, '/questions', QuestionPage, toQuestion),
    page: (params, cursor, limit) => fetchPage(c, '/questions', QuestionPage, toQuestion, params, cursor, limit),
    async get(id) {
      const r = await c.request('GET', `/questions/${enc(id)}`, { schema: QuestionSchema })
      return r.ok ? succeed(toQuestion(r.data)) : r
    },
    async answer(id, a) {
      const body = a.custom !== undefined ? { custom: a.custom, comment: a.comment } : a.optionId === null ? { custom: a.custom ?? 'Hiçbiri, şöyle olsun', comment: a.comment } : { optionId: a.optionId, comment: a.comment }
      const r = await c.request('POST', `/questions/${enc(id)}/answer`, { body: JSON.parse(JSON.stringify(body)), schema: QuestionSchema, ifMatch: true, resource: `/questions/${enc(id)}` })
      return r.ok ? succeed(toQuestion(r.data)) : r
    },
    async clarify(id, text) {
      const r = await c.request('POST', `/questions/${enc(id)}:clarify`, { body: { text }, schema: QuestionSchema, ifMatch: true, resource: `/questions/${enc(id)}` })
      return r.ok ? succeed(toQuestion(r.data)) : r
    },
    async answerTyped(id, a) {
      const r = await c.request('POST', `/questions/${enc(id)}:answer-typed`, { body: JSON.parse(JSON.stringify(a)), schema: QuestionSchema, ifMatch: true, resource: `/questions/${enc(id)}` })
      return r.ok ? succeed(toQuestion(r.data)) : r
    },
    async saveDraft(id, a) {
      const r = await c.request('PUT', `/questions/${enc(id)}/draft`, { body: JSON.parse(JSON.stringify(a)), schema: QuestionSchema })
      return r.ok ? succeed(toQuestion(r.data)) : r
    },
    async comment(id, text) {
      const r = await c.request('POST', `/questions/${enc(id)}/comments`, { body: { text }, schema: CommentSchema })
      return r.ok ? succeed(null) : r
    },
    async toDecision(id) {
      const r = await c.request('POST', `/questions/${enc(id)}:to-decision`, { schema: DecisionSchema, ifMatch: true, resource: `/questions/${enc(id)}` })
      return r.ok ? succeed(toDecision(r.data)) : r
    },
  }
}

export function makeDecisions(c: HttpClient): DecisionsRepo {
  const res = (id: string) => ({ resource: `/decisions/${enc(id)}` })
  return {
    list: () => fetchAll(c, '/decisions', DecisionPage, toDecision),
    page: (params, cursor, limit) => fetchPage(c, '/decisions', DecisionPage, toDecision, params, cursor, limit),
    async get(id) {
      const r = await c.request('GET', `/decisions/${enc(id)}`, { schema: DecisionSchema })
      return r.ok ? succeed(toDecision(r.data)) : r
    },
    async accept(id, optionId) {
      const r = await withStepUp(c, { subjectType: 'decision', subjectId: id, bind: { action: 'accept', optionId } }, (proof) => c.request('POST', `/decisions/${enc(id)}:accept`, { body: { optionId, ...(proof ?? {}) }, schema: DecisionSchema, ifMatch: true, secret: true, ...res(id) }))
      return r.ok ? succeed(toDecision(r.data)) : r
    },
    async supersede(id, input) {
      const old = await c.request('GET', `/decisions/${enc(id)}`, { schema: DecisionSchema })
      if (!old.ok) return old
      const options = old.data.options.length ? old.data.options.map((o) => ({ label: o.label, summary: o.summary })) : [{ label: input.title, summary: input.reason }]
      const bind = { action: 'supersede' as const, title: input.title, context: input.reason, options }
      const r = await withStepUp(c, { subjectType: 'decision', subjectId: id, bind }, (proof) => c.request('POST', `/decisions/${enc(id)}:supersede`, { body: { title: bind.title, context: bind.context, options, ...(proof ?? {}) }, schema: DecisionSchema, ifMatch: true, secret: true, ...res(id) }))
      return r.ok ? succeed(toDecision(r.data)) : r
    },
    async createSpec(id, input) {
      const r = await c.request('POST', `/decisions/${enc(id)}:create-spec`, { body: JSON.parse(JSON.stringify(input ?? {})), schema: SpecSchema })
      return r.ok ? succeed(toSpec(r.data)) : r
    },
    async comment(id, text) {
      const r = await c.request('POST', `/decisions/${enc(id)}/comments`, { body: { text }, schema: CommentSchema })
      return r.ok ? succeed(null) : r
    },
  }
}

/* ---------- spec ve onay ---------- */

const staleSpec = () => fail('stale_spec', 'Spec metni değişti; güncel hali yüklendi. İmzayı yeniden başlatın.', 412)

export function makeSpecs(c: HttpClient): SpecsRepo {
  const res = (id: string) => ({ resource: `/specs/${enc(id)}` })
  const sourcePath = (projectId: string) => `/projects/${enc(projectId)}/signature-source`
  return {
    signatureSource: (projectId) => c.request('GET', sourcePath(projectId), { schema: SignatureSourceState }),
    setSignatureSource: (projectId, source) =>
      withStepUp(c, { subjectType: 'signature_source', subjectId: projectId, bind: { signatureSource: source } }, (proof) =>
        c.request('PUT', sourcePath(projectId), { body: { source, ...(proof ?? {}) }, schema: SignatureSourceState, secret: true }),
      ),
    gitSignature: (specId) => c.request('GET', `/specs/${enc(specId)}/git-signature`, { schema: SpecGitSignature }),
    list: () => fetchAll(c, '/specs', SpecPage, toSpec),
    page: (params, cursor, limit) => fetchPage(c, '/specs', SpecPage, toSpec, params, cursor, limit),
    async get(id) {
      const r = await c.request('GET', `/specs/${enc(id)}`, { schema: SpecSchema })
      return r.ok ? succeed(toSpec(r.data)) : r
    },
    async versionBody(id, n) {
      const r = await c.request('GET', `/specs/${enc(id)}/versions/${n}`, { schema: SpecVersion })
      return r.ok ? succeed(r.data.body) : r
    },
    async sign(id, shown) {
      // İmza ekranındaki metin sunucunun güncel metniyle bire bir aynı olmalı: ETag için her seferinde taze okunur.
      const cur = await c.request('GET', `/specs/${enc(id)}`, { schema: SpecSchema })
      if (!cur.ok) return cur
      if (cur.data.versionN !== shown.versionN || cur.data.body !== shown.body) return staleSpec()
      // ADR-0008: oturumlu süper admin imzalar (gövde özeti + sürüm sunucuda bağlanır); passkey yalnız politika isterse.
      const r = await withStepUp(c, { subjectType: 'spec', subjectId: id, versionN: cur.data.versionN }, (proof) =>
        c.request('POST', `/specs/${enc(id)}/sign`, {
          body: { versionN: cur.data.versionN, bodyHash: cur.data.bodyHash, ...(proof ?? {}) },
          schema: SignSpecResponse,
          ifMatch: true,
          secret: true,
          ...res(id),
        }),
      )
      return r.ok ? succeed({ unblocked: r.data.unblocked }) : r
    },
    async requestChange(id, reason) {
      const r = await c.request('POST', `/specs/${enc(id)}:request-change`, { body: { reason }, schema: SpecSchema, ifMatch: true, ...res(id) })
      return r.ok ? succeed(toSpec(r.data)) : r
    },
    async reject(id, reason) {
      const r = await c.request('POST', `/specs/${enc(id)}:reject`, { body: { reason, confirm: true }, schema: SpecSchema, ifMatch: true, ...res(id) })
      return r.ok ? succeed(toSpec(r.data)) : r
    },
    async comment(id, text) {
      const r = await c.request('POST', `/specs/${enc(id)}/comments`, { body: { text }, schema: CommentSchema })
      return r.ok ? succeed(null) : r
    },
  }
}

export function makeApprovals(c: HttpClient): ApprovalsRepo {
  return {
    list: () => fetchAll(c, '/approvals', ApprovalPage, toApproval),
    page: (params, cursor, limit) => fetchPage(c, '/approvals', ApprovalPage, toApproval, params, cursor, limit),
    async decide(id, decision, note, shown) {
      const resource = `/approvals/${enc(id)}`
      const cur = await c.request('GET', resource, { schema: ApprovalSchema })
      if (!cur.ok) return cur
      const ap = cur.data
      const post = async (body: Record<string, unknown>, secret: boolean) => {
        const r = await c.request('POST', `${resource}/decide`, { body: JSON.parse(JSON.stringify(body)), schema: ApprovalSchema, ifMatch: true, secret, resource })
        return r.ok ? succeed(toApproval(r.data)) : r
      }
      // İmza türünde ret: WebAuthn yok (K-9).
      if (ap.type === 'imza' && decision === 'rejected') return post({ decision, note }, false)
      if (ap.type === 'imza') {
        if (!ap.specId) return fail('bad_response', 'Onayın spec kaydı yok.', 0)
        const sp = await c.request('GET', `/specs/${enc(ap.specId)}`, { schema: SpecSchema })
        if (!sp.ok) return sp
        if (shown && (shown.versionN !== sp.data.versionN || shown.body !== sp.data.body)) return staleSpec()
        return withStepUp(c, { subjectType: 'approval', subjectId: id, versionN: sp.data.versionN }, (proof) => post({ decision, note, versionN: sp.data.versionN, bodyHash: sp.data.bodyHash, ...(proof ?? {}) }, true), ap.authMode === 'webauthn')
      }
      // ADR-0008: zarf kararı CEO oturumuyla verilir; passkey yalnız onay açılırken politika `webauthn` ise (sunucu kipi kayda yazar).
      return withStepUp(c, { subjectType: 'approval', subjectId: id, bind: { decision } }, (proof) => post({ decision, note, ...(proof ?? {}) }, proof !== null), ap.authMode === 'webauthn')
    },
  }
}

/* ---------- beklenenler, bildirimler, denetim, sayaçlar ---------- */

export function makeExpectations(c: HttpClient): ExpectationsRepo {
  return {
    list: () => fetchAll(c, '/expectations', ExpectationPage, toExpectation),
    page: (params, cursor, limit) => fetchPage(c, '/expectations', ExpectationPage, toExpectation, params, cursor, limit),
    async complete(id, note) {
      const r = await c.request('POST', `/expectations/${enc(id)}:complete`, { body: note ? { note } : {}, schema: ExpectationSchema, ifMatch: true, resource: `/expectations/${enc(id)}` })
      return r.ok ? succeed(toExpectation(r.data)) : r
    },
  }
}

export function makeNotifications(c: HttpClient): NotificationsRepo {
  return {
    list: () => fetchAll(c, '/notifications', NotificationPage, toNotification),
    page: (params, cursor, limit) => fetchPage(c, '/notifications', NotificationPage, toNotification, params, cursor, limit),
    async markRead(id) {
      const r = await c.request('POST', '/notifications:mark-read', { body: { ids: [id] }, schema: MarkReadResponse })
      return r.ok ? succeed(null) : r
    },
    async markAllRead() {
      const r = await c.request('POST', '/notifications:mark-read', { body: { all: true }, schema: MarkReadResponse })
      return r.ok ? succeed(null) : r
    },
    prefs: () => c.request('GET', '/notification-prefs', { schema: NotifyPrefs }),
    savePrefs: (prefs) => c.request('PUT', '/notification-prefs', { body: prefs, schema: NotifyPrefs }),
    externalStatus: () => c.request('GET', '/notification-external', { schema: ExternalNotifyStatus }),
    externalTest: () => c.request('POST', '/notification-external/test', { body: {}, schema: ExternalNotifyTestResult }),
  }
}

export function makeAudit(c: HttpClient): AuditRepo {
  return {
    page: (params, cursor, limit) => fetchPage(c, '/audit', AuditPage, toAudit, params, cursor, limit),
    async facets() {
      const r = await c.request('GET', '/audit/facets', { schema: AuditFacets })
      return r.ok ? succeed({ actors: r.data.actors, actions: r.data.actions }) : r
    },
    async verify() {
      const r = await c.request('GET', '/audit/verify', { schema: AuditVerify })
      return r.ok ? succeed({ ok: r.data.ok, checked: r.data.checked, brokenAtSeq: r.data.brokenAtSeq, acceptedLosses: r.data.acceptedLosses }) : r
    },
  }
}

export function makeCounters(c: HttpClient): CountersRepo {
  return {
    async get(scope) {
      const project = scope?.length ? `?project=${scope.map(encodeURIComponent).join(',')}` : ''
      const r = await c.request('GET', `/counters${project}`, { schema: Counters })
      return r.ok ? succeed(r.data) : r
    },
  }
}

/* ---------- ajanlar ve token'lar ---------- */

const AgentList = z.array(AgentView)

export function makeAgents(c: HttpClient): AgentsRepo {
  const toAccount = (a: z.infer<typeof AgentView>): AgentAccount => ({
    id: a.id,
    displayName: a.displayName,
    pausedAt: a.pausedAt,
    tokens: a.tokens.map((t) => ({ ...t, pausedAt: t.pausedAt ?? null })),
    dailyRequestLimit: a.dailyRequestLimit,
    dailyWriteLimit: a.dailyWriteLimit,
    usage: a.usage,
    questionRules: a.questionRules,
  })
  return {
    async list() {
      const r = await c.request('GET', '/agents', { schema: AgentList })
      return r.ok ? succeed(r.data.map(toAccount)) : r
    },
    async create(id, displayName) {
      const r = await c.request('POST', '/agents', { body: { id, displayName }, schema: AgentView })
      return r.ok ? succeed(toAccount(r.data)) : r
    },
    async update(agentId, patch) {
      const r = await c.request('PATCH', `/agents/${enc(agentId)}`, { body: patch, schema: AgentView })
      return r.ok ? succeed(toAccount(r.data)) : r
    },
    async createToken(agentId, req) {
      const bind = { scopes: req.scopes, projects: req.projects, ttlDays: req.ttlDays }
      // Düz token yanıtta bir kez döner: Idempotency-Key gönderilmez (§8.1, gizli uç). Oturum yeter (ADR-0008).
      const r = await withStepUp(c, { subjectType: 'token', subjectId: agentId, bind }, (proof) => c.request('POST', `/agents/${enc(agentId)}/tokens`, { body: { ...bind, ...(proof ?? {}) }, schema: CreateTokenResponse, secret: true }))
      return r.ok ? succeed({ tokenId: r.data.tokenId, token: r.data.token }) : r
    },
    revokeToken: (agentId, tokenId, reason) => c.request('DELETE', `/agents/${enc(agentId)}/tokens/${enc(tokenId)}`, { body: { reason } }),
    pauseToken: (agentId, tokenId, reason) => c.request('POST', `/agents/${enc(agentId)}/tokens/${enc(tokenId)}:pause`, { body: { reason } }),
    resumeToken: (agentId, tokenId) => c.request('POST', `/agents/${enc(agentId)}/tokens/${enc(tokenId)}:resume`),
  }
}

/** WP-15: kayıtlı görünümler (yalnız CEO). Yazmalar `Idempotency-Key` ile gider (HttpClient). */
export function makeViews(c: HttpClient): ViewsRepo {
  return {
    uiPrefs: () => c.request('GET', '/ui-prefs', { schema: UiPrefs }),
    setUiPref: (key, value) => c.request('PUT', `/ui-prefs/${enc(key)}`, { body: { value }, schema: UiPrefs }),
    async list(list) {
      const r = await c.request('GET', `/views${list ? `?list=${enc(list)}` : ''}`, { schema: SavedViewPage })
      return r.ok ? succeed(r.data.items) : r
    },
    create: (draft) => c.request('POST', '/views', { body: draft, schema: SavedView }),
    remove: (id) => c.request('DELETE', `/views/${enc(id)}`),
  }
}
