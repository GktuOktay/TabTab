import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AGENT_ID_PATTERN } from '@tabtab/api-contract'
import { authorize, type Principal, type Scope } from '@tabtab/domain'
import { sha256Hex } from '../auth/crypto.js'
import type { Config } from '../config.js'
import { TOOLS } from '../mcp/tools/index.js'
import type { ProjectService } from '../work/projects.js'

// Ajan kiti (Ajan çalışma kılavuzu): `templates/agent/*` şablonları proje değerleriyle doldurulur. Gizli bilgi (token) içermez.
// Şablon klasörü derlenmiş (dist/agentkit) ve kaynak (src/agentkit) konumundan aynı depo kökü `templates/agent`'a çözülür.

export const TEMPLATES_DIR = fileURLToPath(new URL('../../../../templates/agent/', import.meta.url))
const FILES = ['CLAUDE.md', 'mcp.json.example', 'headers.sh.example', 'ajan-kontrol-listesi.md'] as const
/** Kapsam belirtilmezse tipik yazar ajanı: okuma + iş, soru, spec, yorum, belge yazma. */
export const DEFAULT_KIT_SCOPES: readonly Scope[] = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs']
const GATES = ['spec-critic', 'appsec', 'architecture-board'] as const

export interface KitProject {
  id: string
  code: string
  /** MCP yolunda proje başlığı konmaz (serbest metin); CEO indirmesinde başlık yazılır. */
  name: string
}

export interface KitFile {
  path: string
  content: string
}

export interface Kit {
  project: { id: string; code: string; name: string; keyPrefix: string }
  mcpUrl: string
  scopes: string[]
  tools: string[]
  etag: string
  files: KitFile[]
}

const templateCache = new Map<string, string>()
function template(name: string): string {
  let t = templateCache.get(name)
  if (t === undefined) {
    t = readFileSync(TEMPLATES_DIR + name, 'utf8')
    templateCache.set(name, t)
  }
  return t
}

/** Ajan kaynaklı başlık: kontrol karakteri boşluk olur, markdown/HTML özel karakterleri ters bölüyle kaçar. */
// eslint-disable-next-line no-control-regex -- denetim karakterleri bilerek aranır
const escapeTitle = (t: string): string => t.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/[\\`*_[\]<>#|]/g, '\\$&')

const fill = (tpl: string, v: Record<string, string>): string => tpl.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => v[k] ?? m)

/** Verilen kapsamlarla çağrılabilen MCP araçlarının adları (domain `authorize` ile). */
export function allowedTools(scopes: readonly Scope[]): string[] {
  const p: Principal = { kind: 'agent', agentId: 'kit', tokenId: 'kit', scopes: [...scopes], projects: '*', via: 'mcp' }
  const names: string[] = []
  for (const t of TOOLS) {
    const gates = t.authzAnyGate ?? (t.authzCtx ? GATES : null)
    const ok = gates ? gates.some((g) => authorize(p, t.action, { gate: g }).ok) : authorize(p, t.action, {}).ok
    if (ok) names.push(t.name)
  }
  return names.sort()
}

export class AgentKitService {
  constructor(
    private readonly config: Config,
    private readonly projects: ProjectService,
  ) {}

  mcpUrl(): string {
    return `${this.config.origin}/mcp`
  }

  render(project: KitProject, scopes: readonly Scope[] = DEFAULT_KIT_SCOPES): Kit {
    const sc = [...new Set(scopes)].sort()
    const tools = allowedTools(sc)
    const v = {
      PROJECT_NAME: project.name,
      PROJECT_CODE: project.code,
      KEY_PREFIX: project.code,
      MCP_URL: this.mcpUrl(),
      SCOPES: sc.map((s) => `\`${s}\``).join(', '),
      TOOLS: tools.map((s) => `\`${s}\``).join(', '),
    }
    const files = FILES.map((f) => ({ path: f, content: fill(template(f), v) }))
    const etag = `"${sha256Hex(JSON.stringify(files)).slice(0, 32)}"`
    return { project: { ...project, keyPrefix: project.code }, mcpUrl: v.MCP_URL, scopes: sc, tools, etag, files }
  }

  /** CEO indirmesi: proje başlığı dahil. Ajanın açtığı projede başlık serbest metindir: tek satır ve markdown kaçışlı (spec-0011). */
  forCeo(p: Principal, ref: string, scopes?: readonly Scope[]): Kit {
    const { row } = this.projects.get(p, ref)
    const byAgent = row.created_by !== undefined && row.created_by !== 'ceo' && AGENT_ID_PATTERN.test(row.created_by)
    return this.render({ id: row.id, code: row.code, name: byAgent ? escapeTitle(row.title) : row.title }, scopes)
  }

  /** Ajan yolu: başlık yerine kod (serbest metin yok); kapsamlar token'dan. */
  forAgent(p: Extract<Principal, { kind: 'agent' }>, ref: string): Kit {
    const { row } = this.projects.get(p, ref)
    return this.render({ id: row.id, code: row.code, name: row.code }, p.scopes)
  }
}
