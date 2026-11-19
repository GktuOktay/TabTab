import { z, Scope } from './common.js'

// Ajan kiti (Ajan çalışma kılavuzu): projeye göre doldurulmuş CLAUDE.md, mcp.json.example ve kontrol listesi.
// CEO indirir (`GET /projects/{id}/agent-kit`, `.zip`); ajan yalnız kılavuz metnini `get_agent_guide` ile alır. Gizli bilgi (token) içermez.

export const AgentKitFile = z.strictObject({ path: z.string(), content: z.string() }).openapi('AgentKitFile')

export const AgentKitQuery = z.strictObject({
  /** Araç listesinin hesaplanacağı token kapsamları (virgülle); verilmezse yazar ajanı kümesi. */
  scopes: z
    .string()
    .max(300)
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(Scope).max(20).optional()),
})

export const AgentKit = z
  .strictObject({
    project: z.strictObject({ id: z.string(), code: z.string(), name: z.string(), keyPrefix: z.string() }),
    mcpUrl: z.string(),
    scopes: z.array(z.string()),
    tools: z.array(z.string()),
    etag: z.string(),
    files: z.array(AgentKitFile),
  })
  .openapi('AgentKit')
