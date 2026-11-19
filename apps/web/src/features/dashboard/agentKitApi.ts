import { HttpClient, type Schema } from '../../repo/http-client'
import { fail, succeed, type Result } from '../../repo/types'

// Ajan kiti (Ajan çalışma kılavuzu) istemcisi: CEO'nun proje için indirdiği CLAUDE.md, mcp.json.example ve kontrol listesi.
// İndirme düz bağlantıdır (`.zip`, çerezli); önizleme JSON uçtan CLAUDE.md'yi okur.

export interface AgentKit {
  project: { id: string; code: string; name: string; keyPrefix: string }
  mcpUrl: string
  tools: string[]
  files: Array<{ path: string; content: string }>
}

export interface AgentKitApi {
  /** `.zip` indirme adresi. */
  zipUrl(projectId: string): string
  preview(projectId: string): Promise<Result<AgentKit>>
}

const anyKit: Schema<AgentKit> = { safeParse: (v) => (typeof v === 'object' && v !== null && Array.isArray((v as AgentKit).files) ? { success: true, data: v as AgentKit } : { success: false }) }
const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1'

export function createAgentKitApi(client: HttpClient): AgentKitApi {
  return {
    zipUrl: (projectId) => `${BASE.replace(/\/$/, '')}/projects/${encodeURIComponent(projectId)}/agent-kit.zip`,
    preview: (projectId) => client.request('GET', `/projects/${encodeURIComponent(projectId)}/agent-kit`, { schema: anyKit }),
  }
}

let shared: AgentKitApi | undefined
export const agentKitApi = (): AgentKitApi => (shared ??= createAgentKitApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

/** Mock modu (sunucu yok): önizleme kısa bir açıklama döner. */
export function createMockAgentKitApi(): AgentKitApi {
  return {
    zipUrl: (projectId) => `/api/v1/projects/${projectId}/agent-kit.zip`,
    async preview(projectId) {
      return projectId ? succeed({ project: { id: projectId, code: 'DEMO', name: 'Demo', keyPrefix: 'DEMO' }, mcpUrl: 'https://tabtab.home.arpa/mcp', tools: [], files: [{ path: 'CLAUDE.md', content: '# DEMO — TabTab ajan kılavuzu\n' }] }) : fail('not_found', 'Proje yok.', 404)
    },
  }
}
