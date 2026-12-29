import { AuthStatus as AuthStatusSchema, CreateProjectInput, LoginOptionsResponse, LogoResponse, LoginVerifyResponse, ResetPasswordResponse, SetupAdminResponse, ArchiveCounts, Project as ProjectSchema, ProjectCreated, ProjectPatched, ProjectDetail, RegisterOptionsResponse, RegisterVerifyResponse, pageOf } from '@tabtab/api-contract'
import type { ProjectInput } from '../mocks/store'
import { HttpClient, type HttpClientOptions } from './http-client'
import { CustomerViewResponse } from '@tabtab/api-contract'
import { makeDiagrams, makeDocs, makeSearch } from './http-b3'
import { makeAgentWork } from './http-agentwork'
import { makeDashboard } from './http-dashboard'
import { makeSummary } from './http-summary'
import { makePlans } from './http-plans'
import { fetchAll, makeAgents, makeApprovals, makeAudit, makeCounters, makeDecisions, makeExpectations, makeIssues, makeNotifications, makeQuestions, makeSpecs, makeViews } from './http-modules'
import { makeChat } from './http-chat'
import { makePlanning } from './http-planning'
import { fail, succeed, type ArchivePreview, type AuthRepo, type Project, type ProjectsRepo, type Repo, type Result, type Session } from './types'
import { webauthnCreate, webauthnError, webauthnGet } from './webauthn'

type CreateProjectBody = ReturnType<typeof CreateProjectInput.parse>
type ContractProject = ReturnType<typeof ProjectSchema.parse>

/** Sözleşme `done` der, ön yüz alanı `completed`; `links` (neden zinciri) sözleşmede yok (§20.9). */
export function toDomainProject(p: ContractProject): Project {
  const { rowVersion: _rv, status, ...rest } = p
  void _rv
  return { ...rest, status: status === 'done' ? 'completed' : status, links: { from: [], to: [] } }
}

const toContractStatus = (s: Project['status']) => (s === 'completed' ? 'done' : s)

const ProjectPage = pageOf(ProjectSchema)

function makeCode(input: ProjectInput): string {
  const fromShort = (input.short ?? '').toUpperCase().replace(/[^A-Z]/g, '')
  const fromTitle = input.title.toUpperCase().replace(/[^A-Z]/g, '')
  const code = (fromShort.length >= 2 ? fromShort : fromTitle).slice(0, 5)
  return code.length >= 2 ? code : 'PRJ'
}

function makeAuth(c: HttpClient): AuthRepo {
  const guard = async <T,>(f: () => Promise<Result<T>>): Promise<Result<T>> => {
    try {
      return await f()
    } catch (e) {
      return webauthnError(e)
    }
  }
  return {
    async me() {
      const r = await c.fetchMe()
      if (!r.ok) return r
      const m = r.data
      const s: Session = m.kind === 'ceo' ? { kind: 'ceo', customerView: m.customerView, ...(m.username ? { username: m.username } : {}) } : { kind: 'agent', agentId: m.agentId }
      return succeed(s)
    },
    status: () => c.request('GET', '/auth/status', { schema: AuthStatusSchema, noRedirect: true }),
    async login(username, password) {
      const v = await c.request('POST', '/auth/login', { body: { username, password }, schema: LoginVerifyResponse, secret: true, noRedirect: true })
      if (!v.ok) return v.code === 'unauthenticated' ? fail('unauthenticated', 'Kullanıcı adı ya da parola hatalı.', 401) : v
      c.csrf.set(v.data.csrfToken)
      return succeed(undefined)
    },
    async setupAdmin(input) {
      const v = await c.request('POST', '/auth/setup-admin', { body: input, schema: SetupAdminResponse, secret: true, noRedirect: true })
      if (!v.ok) return v.status === 403 && v.code !== 'origin' ? fail('forbidden', 'İlk kurulum yalnız bu makineden ya da sunucu günlüğündeki kurulum koduyla yapılabilir.', 403) : v
      c.csrf.set(v.data.csrfToken)
      return succeed({ recoveryKey: v.data.recoveryKey })
    },
    async changePassword(currentPassword, newPassword) {
      const r = await c.request('POST', '/auth/password', { body: { currentPassword, newPassword }, secret: true, noRedirect: true })
      if (!r.ok) return r.code === 'unauthenticated' ? fail('unauthenticated', 'Mevcut parola hatalı.', 401) : r
      return succeed(undefined)
    },
    async resetPassword(code, newPassword) {
      const r = await c.request('POST', '/auth/password/reset', { body: { code, newPassword }, schema: ResetPasswordResponse, secret: true, noRedirect: true })
      if (!r.ok) return r.code === 'unauthenticated' ? fail('unauthenticated', 'Kod geçersiz, süresi dolmuş ya da kullanılmış.', 401) : r
      return succeed(r.data)
    },
    loginWithPasskey: () =>
      guard(async () => {
        const o = await c.request('POST', '/auth/login/options', { body: {}, schema: LoginOptionsResponse, secret: true, noRedirect: true })
        if (!o.ok) return o
        const assertion = await webauthnGet(o.data.options)
        const v = await c.request('POST', '/auth/login/verify', { body: { nonce: o.data.nonce, assertion }, schema: LoginVerifyResponse, secret: true, noRedirect: true })
        if (!v.ok) return v
        c.csrf.set(v.data.csrfToken)
        return succeed(undefined)
      }),
    enroll: (enrollCode) => register(c, { enrollCode }, guard),
    recover: (recoveryCode) => register(c, { recoveryCode }, guard),
    async setCustomerView(on) {
      const r = await c.request('PUT', '/me/customer-view', { body: { on }, schema: CustomerViewResponse })
      return r.ok ? succeed(r.data.on) : r
    },
    async logout() {
      const post = () => c.request('POST', '/auth/logout', { secret: true, noRedirect: true })
      let r = await post()
      // `noRedirect` istemcinin kendi yenileme adımını kapatır; çıkışta bir kez burada yapılır.
      if (!r.ok && r.status === 403 && r.code === 'csrf') {
        await c.fetchMe()
        r = await post()
      }
      // Oturum sürüyorsa belirteç de kalır: çıkış yeniden denenebilir.
      if (r.ok || r.code === 'unauthenticated') c.csrf.set(null)
      return r.ok ? succeed(undefined) : r
    },
  }
}

async function register(c: HttpClient, req: { enrollCode: string } | { recoveryCode: string }, guard: <T>(f: () => Promise<Result<T>>) => Promise<Result<T>>): Promise<Result<void>> {
  return guard(async () => {
    const o = await c.request('POST', '/auth/register/options', { body: req, schema: RegisterOptionsResponse, secret: true, noRedirect: true })
    if (!o.ok) return o
    const attestation = await webauthnCreate(o.data.options)
    const v = await c.request('POST', '/auth/register/verify', { body: { nonce: o.data.nonce, attestation }, schema: RegisterVerifyResponse, secret: true, noRedirect: true })
    if (!v.ok) return v
    if (v.data.csrfToken) c.csrf.set(v.data.csrfToken)
    return succeed(undefined)
  })
}

const LOGO_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' }

/** `data:` URL -> Blob (logo seçimi tarayıcıda dataURL olarak tutulur; sunucuya multipart gider, spec-0003 S-5). */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl)
  if (!m) return null
  const bytes = m[2] ? Uint8Array.from(atob(m[3]!), (ch) => ch.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[3]!))
  return new Blob([bytes as BlobPart], { type: m[1]! })
}

/** Proje logosunu yükler; tür/boyut kararı sunucudadır (422 `forbidden_file_type`...). */
async function uploadLogo(c: HttpClient, projectId: string, dataUrl: string): Promise<Result<null>> {
  const blob = dataUrlToBlob(dataUrl)
  if (!blob) return fail('validation_failed', 'Logo okunamadı.', 422)
  const form = new FormData()
  form.append('file', blob, `logo.${LOGO_EXT[blob.type] ?? 'bin'}`)
  const r = await c.request('POST', `/projects/${encodeURIComponent(projectId)}/logo`, { form, schema: LogoResponse })
  return r.ok ? succeed(null) : r
}

export function makeProjects(c: HttpClient): ProjectsRepo {
  return {
    list: (opts) => fetchAll(c, `/projects${opts?.includeArchived ? '?includeArchived=true' : ''}`, ProjectPage, toDomainProject),
    async get(id) {
      const r = await c.request('GET', `/projects/${encodeURIComponent(id)}`, { schema: ProjectDetail })
      if (!r.ok) return r
      const { links: _l, ...p } = r.data
      void _l
      return succeed(toDomainProject(p))
    },
    async create(input) {
      const body: CreateProjectBody = {
        code: makeCode(input),
        title: input.title,
        description: input.description,
        startDate: input.startDate || new Date().toISOString().slice(0, 10),
        targetDate: input.targetDate || input.startDate || new Date().toISOString().slice(0, 10),
        customerName: input.client,
      }
      const parsed = CreateProjectInput.safeParse(body)
      if (!parsed.success) return fail('validation_failed', 'Girilen bilgiler geçersiz.', 422)
      const r = await c.request('POST', '/projects', { body: parsed.data, schema: ProjectCreated })
      if (!r.ok) return r
      const { states: _s, labels: _l, phases: _p, ...p } = r.data
      void [_s, _l, _p]
      if (input.logo?.startsWith('data:')) {
        const u = await uploadLogo(c, p.id, input.logo)
        if (!u.ok) return u
        const g = await c.request('GET', `/projects/${encodeURIComponent(p.id)}`, { schema: ProjectDetail })
        if (g.ok) {
          const { links: _gl, ...gp } = g.data
          void _gl
          return succeed(toDomainProject(gp))
        }
      }
      return succeed(toDomainProject(p))
    },
    async update(id, patch) {
      const body = {
        title: patch.title,
        description: patch.description,
        status: patch.status ? toContractStatus(patch.status) : undefined,
        startDate: patch.startDate,
        targetDate: patch.targetDate,
        customerName: patch.client,
        repo: patch.repo,
        color: patch.color,
        tags: patch.tags,
        externalLinks: patch.externalLinks,
      }
      const r = await c.request('PATCH', `/projects/${encodeURIComponent(id)}`, { body: JSON.parse(JSON.stringify(body)), schema: ProjectSchema, ifMatch: true })
      if (!r.ok) return r
      // Yeni logo (dataURL) ayrı uçla yüklenir; mevcut `/api/v1/files/…` adresi değişmemiş demektir.
      if (patch.logo?.startsWith('data:')) {
        const u = await uploadLogo(c, id, patch.logo)
        if (!u.ok) return u
        const g = await c.request('GET', `/projects/${encodeURIComponent(id)}`, { schema: ProjectDetail })
        if (g.ok) {
          const { links: _gl, ...gp } = g.data
          void _gl
          return succeed(toDomainProject(gp))
        }
      }
      return succeed(toDomainProject(r.data))
    },
    async archive(id) {
      const r = await c.request('PATCH', `/projects/${encodeURIComponent(id)}`, { body: { status: 'archived' }, schema: ProjectPatched, ifMatch: true })
      if (!r.ok) return r
      const { archiveCounts, ...p } = r.data
      if (!archiveCounts) return fail('bad_response', 'Arşivleme yanıtı eksik geldi; sayfayı yenileyip kontrol edin.', 502)
      return succeed({ project: toDomainProject(p), archiveCounts })
    },
    async unarchive(id) {
      const r = await c.request('PATCH', `/projects/${encodeURIComponent(id)}`, { body: { status: 'active' }, schema: ProjectSchema, ifMatch: true })
      return r.ok ? succeed(toDomainProject(r.data)) : r
    },
    async archivePreview(id) {
      const r: Result<ArchivePreview> = await c.request('GET', `/projects/${encodeURIComponent(id)}/archive-preview`, { schema: ArchiveCounts })
      return r
    },
  }
}

export function createHttpRepo(o: HttpClientOptions = {}): Repo & { client: HttpClient } {
  const client = new HttpClient(o)
  return {
    client,
    auth: makeAuth(client),
    projects: makeProjects(client),
    issues: makeIssues(client),
    questions: makeQuestions(client),
    decisions: makeDecisions(client),
    specs: makeSpecs(client),
    approvals: makeApprovals(client),
    expectations: makeExpectations(client),
    notifications: makeNotifications(client),
    audit: makeAudit(client),
    counters: makeCounters(client),
    agents: makeAgents(client),
    chat: makeChat(client),
    planning: makePlanning(client),
    docs: makeDocs(client),
    diagrams: makeDiagrams(client),
    search: makeSearch(client),
    agentWork: makeAgentWork(client),
    dashboard: makeDashboard(client),
    summary: makeSummary(client),
    plans: makePlans(client),
    views: makeViews(client),
  }
}
