import { DocKind, GitRef, ProjectCode } from '@tabtab/api-contract'
import { z } from 'zod'
import { IDEMPOTENCY_KEY_RE } from '../../idempotency.js'
import { defineTool, type ToolDef } from '../registry.js'
import { wctx } from './work.js'

// WP-10 (F-29): proje, belge ve beklenen açma araçları. `create_project` yalnız istek (zarf onayı) açar; CEO passkey ile
// onaylayınca sunucu projeyi açar. Ajan projeyi yalnız `write:projects` kapsamlı, tüm projeleri kapsayan token ile ve
// `create_project_direct` ile açar (spec-0011, ADR-0010; kota, kill switch, denetim). Belge her zaman iç markdown TASLAĞI doğar; beklenen CEO'ya iş bırakır.

const S = z.string()
const Id = S.trim().min(1).max(64)
const IdemKey = z.string().regex(IDEMPOTENCY_KEY_RE).describe('Idempotency key (8-128 printable ASCII chars). Retrying with the same key and arguments returns the first result.')
const Code = ProjectCode.describe('Project code, 2-5 uppercase letters A-Z (e.g. SRI). Codes are permanent.')
// eslint-disable-next-line no-control-regex -- tek satır kuralı: denetim karakterleri bilerek aranır (denetim satırı enjeksiyonu)
const OneLine = /^[^\u0000-\u001F\u007F]*$/
const Date10 = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const createProject = defineTool({
  name: 'create_project',
  title: 'Request a new project (needs CEO approval)',
  description:
    'Asks the CEO to open a new project. It does NOT create anything: it opens an envelope approval (filed under anchorProjectId, an existing project your token covers) that the CEO decides with a passkey; only then the server creates the project with its default states, labels, first phase and customer/technical plan drafts. idempotencyKey is required. Poll get_approval with approvalId; after approval the project shows in list_projects. If your token has write:projects, use create_project_direct.',
  input: z
    .object({
      anchorProjectId: Id.describe('Existing project (id or code) the approval is filed under.'),
      code: Code,
      title: S.trim().min(1).max(200),
      description: S.max(5000).optional(),
      customerName: S.trim().max(200).optional(),
      startDate: Date10,
      targetDate: Date10,
      repoPath: S.trim().min(1).max(500).optional().describe('Optional: absolute path of a git clone under the server git root; connected to the new project on approval. An unusable path fails with a generic invalid_repo_path.'),
      defaultBranch: GitRef.optional().describe('Branch of that clone (default main).'),
      idempotencyKey: IdemKey,
    })
    .strict(),
  output: z.object({ requestId: S, approvalId: S, approvalKey: S, state: z.literal('requested') }).strict(),
  action: 'requestProject',
  recordType: 'project_request',
  write: true,
  recordId: (i) => i.anchorProjectId,
  handler: async (c, input) => {
    const { idempotencyKey: _k, anchorProjectId, ...rest } = input
    void _k
    const w = await c.services.capture.request(wctx(c), anchorProjectId, rest)
    return { value: { ...w.value, state: 'requested' as const }, summary: `${w.value.approvalKey} requested (project ${rest.code})`, auditId: w.auditId }
  },
})

export const createProjectDirect = defineTool({
  name: 'create_project_direct',
  title: 'Create a new project immediately',
  description:
    'Creates the project immediately (no approval). Needs scope write:projects on an all-projects token. Text you send is stored as data. Codes are permanent: an archived project keeps its code. At most 3 projects per 24 hours per agent; the CEO can turn this off. idempotencyKey is required.',
  input: z
    .object({
      code: Code,
      title: S.trim().min(1).max(200).regex(OneLine, 'single line'),
      description: S.max(5000).optional(),
      customerName: S.trim().max(200).regex(OneLine, 'single line').optional(),
      startDate: Date10,
      targetDate: Date10,
      idempotencyKey: IdemKey,
    })
    .strict(),
  output: z
    .object({ projectId: S, code: S, state: z.literal('created'), docs: z.array(z.object({ id: S, key: S, title: S, audience: z.enum(['customer', 'technical']) }).strict()) })
    .strict(),
  action: 'agentCreateProject',
  recordType: 'project',
  write: true,
  recordId: (i) => i.code,
  handler: async (c, input) => {
    const { idempotencyKey: _k, ...rest } = input
    void _k
    const w = await c.services.capture.createDirect(wctx(c), rest)
    return { value: w.value, summary: `project ${w.value.code} created`, auditId: w.auditId }
  },
})

export const createDocument = defineTool({
  name: 'create_document',
  title: 'Create a document draft',
  description: 'Creates an internal markdown DRAFT document in a project (kind plan, rapor, belge, ...). Agents cannot publish or set visibility: the CEO reviews it in the UI. To change an existing document use propose_document_change. idempotencyKey is required.',
  input: z.object({ projectId: Id, title: S.trim().min(1).max(200), body: S.max(200_000).optional(), kind: DocKind.optional(), book: S.trim().max(120).optional(), idempotencyKey: IdemKey }).strict(),
  output: z.object({ id: S, key: S, status: z.literal('draft'), versionN: z.number().int() }).strict(),
  action: 'createDoc',
  recordType: 'document',
  write: true,
  recordId: (i) => i.projectId,
  handler: async (c, i) => {
    const w = await c.services.docs.createDocument(wctx(c), { projectId: i.projectId, title: i.title, body: i.body ?? '', kind: i.kind ?? 'belge', book: i.book ?? '', format: 'markdown', status: 'draft' })
    return { value: { id: w.value.row.id, key: w.value.row.key, status: 'draft' as const, versionN: w.value.body.versionN }, summary: `${w.value.row.key} draft created`, auditId: w.auditId }
  },
})

export const createExpectation = defineTool({
  name: 'create_expectation',
  title: 'Create an expectation (work for the CEO)',
  description: 'Last resort: leaves work for the CEO in the Beklenenler list ONLY for something the CEO must do outside TabTab (open an account, hand over a key, a physical or third-party task). Never for a decision (use ask_question with options + recommendation) or a sign-off (use request_approval / request_git_action). Optionally linked to an issue of the same project. The CEO marks it done; you can see its state with list_expectations. idempotencyKey is required.',
  input: z.object({ projectId: Id, title: S.trim().min(1).max(200), description: S.trim().min(1).max(20_000), how: S.max(5000).optional(), issueId: Id.optional(), idempotencyKey: IdemKey }).strict(),
  output: z.object({ id: S, key: S, status: z.literal('open') }).strict(),
  action: 'createExpectation',
  recordType: 'expectation',
  write: true,
  recordId: (i) => i.projectId,
  handler: async (c, i) => {
    const w = await c.services.misc.createExpectation(wctx(c), { projectId: i.projectId, title: i.title, description: i.description, ...(i.how !== undefined ? { how: i.how } : {}), ...(i.issueId !== undefined ? { issueId: i.issueId } : {}) })
    return { value: { id: w.value.body.id, key: w.value.body.key, status: 'open' as const }, summary: `${w.value.body.key} opened`, auditId: w.auditId }
  },
})

export const CAPTURE_TOOLS = [createProject, createProjectDirect, createDocument, createExpectation] as unknown as readonly ToolDef[]
