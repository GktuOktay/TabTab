import { CreateProjectInput, LoginOptionsResponse, LoginVerifyResponse, Project as ProjectSchema, ProjectCreated, ProjectDetail, RegisterOptionsResponse, RegisterVerifyResponse, pageOf } from '@tabtab/api-contract'
import type { Project } from '@tabtab/domain'
import type { ProjectInput } from '../mocks/store'
import { HttpClient, type HttpClientOptions } from './http-client'
import { CustomerViewResponse } from '@tabtab/api-contract'
import { makeAgents, makeApprovals, makeAudit, makeCounters, makeDecisions, makeExpectations, makeIssues, makeNotifications, makeQuestions, makeSpecs } from './http-modules'
import { makeChat } from './http-chat'
import { fail, succeed, type AuthRepo, type ProjectsRepo, type Repo, type Result, type Session } from './types'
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
const MAX_PAGES = 20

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
      const s: Session = m.kind === 'ceo' ? { kind: 'ceo', customerView: m.customerView } : { kind: 'agent', agentId: m.agentId }
      return succeed(s)
    },
    login: () =>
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
      const r = await c.request('POST', '/auth/logout', { secret: true, noRedirect: true })
      c.csrf.set(null)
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

function makeProjects(c: HttpClient): ProjectsRepo {
  return {
    async list() {
      const out: Project[] = []
      let cursor: string | null = null
      for (let i = 0; i < MAX_PAGES; i++) {
        const q: string = `/projects?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
        const r = await c.request('GET', q, { schema: ProjectPage })
        if (!r.ok) return r
        out.push(...r.data.items.map(toDomainProject))
        cursor = r.data.nextCursor
        if (!cursor) break
      }
      return succeed(out)
    },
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
        startDate: input.startDate ?? new Date().toISOString().slice(0, 10),
        targetDate: input.targetDate ?? input.startDate ?? new Date().toISOString().slice(0, 10),
        customerName: input.client,
      }
      const parsed = CreateProjectInput.safeParse(body)
      if (!parsed.success) return fail('validation_failed', 'Girilen bilgiler geçersiz.', 422)
      const r = await c.request('POST', '/projects', { body: parsed.data, schema: ProjectCreated })
      if (!r.ok) return r
      const { states: _s, labels: _l, phases: _p, ...p } = r.data
      void [_s, _l, _p]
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
      return r.ok ? succeed(toDomainProject(r.data)) : r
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
  }
}
