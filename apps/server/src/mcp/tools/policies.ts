import { z } from 'zod'
import { defineTool, type ToolDef } from '../registry.js'

// Onay politikası (WP-14): ajan YALNIZ OKUR. Değiştirme aracı bilerek yoktur (CEO + passkey, yalnız arayüzde); `tools/list` anlık görüntüsü bunu korur.

const S = z.string()
const Mode = z.enum(['webauthn', 'session', 'auto'])

export const getApprovalPolicy = defineTool({
  name: 'get_approval_policy',
  title: 'Get approval policies (read-only)',
  description:
    'Returns which action kinds need a passkey approval (webauthn), a CEO session approval (session) or no approval (auto), optionally for one project (project overrides apply). Read-only: only the CEO can change policies. Use it to know what request_git_action / request_approval will require before asking.',
  input: z.object({ project: S.trim().min(1).max(64).optional() }).strict(),
  output: z
    .object({
      projectId: S.nullable(),
      items: z.array(z.object({ kind: S, mode: Mode, source: z.enum(['default', 'global', 'project']), floor: Mode, immutable: z.boolean() }).strict()),
    })
    .strict(),
  action: 'readRecords',
  recordType: 'approval_policy',
  write: false,
  recordId: (i) => i.project ?? '*',
  handler: async ({ principal, services }, { project }) => {
    const r = await services.policies.list(principal, project)
    return { value: { projectId: r.projectId, items: r.items.map((p) => ({ kind: p.kind, mode: p.mode, source: p.source, floor: p.floor, immutable: p.immutable })) }, summary: `${r.items.length} policy kind(s)` }
  },
})

export const POLICY_TOOLS = [getApprovalPolicy] as unknown as readonly ToolDef[]
