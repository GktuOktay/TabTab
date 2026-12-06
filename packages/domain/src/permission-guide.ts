/**
 * Yetki kılavuzu (spec-0012): `ACTIONS` ve araç kataloğundan salt okunur, saf türetim. I/O yok.
 * Kılavuz bilgi amaçlıdır; yetki kararını yalnız `authorize` verir.
 */
import { ACTIONS } from './authz.js'
import type { Scope } from './types.js'

/** Tüm kapsamlar. `Scope` tipine üye eklenip burası güncellenmezse `tsc` kırılır (REQ-7a). */
export const SCOPE_KEYS: Record<Scope, true> = {
  read: true,
  'write:issues': true,
  'write:questions': true,
  'write:specs': true,
  'write:comments': true,
  'write:docs': true,
  'write:approvals': true,
  'write:projects': true,
  'gate:spec-critic': true,
  'gate:appsec': true,
  'gate:architecture-board': true,
}

export const SCOPES = Object.keys(SCOPE_KEYS) as Scope[]

/** Yapısal araç satırı; `McpToolRow` (api-contract) buna atanabilir, domain onu import etmez. */
export interface PermissionToolInput {
  name: string
  title: string
  action: string
  write: boolean
  scope: string
}

export interface HumanPermissionRow {
  action: string
  /** Müşteri görünümü: `mutating` ise yok, değilse okuma. */
  customerView: 'okuma' | 'yok'
  /** Ek passkey işareti (politika kipine bağlı). */
  webauthn: boolean
}

export interface AgentScopeRow {
  scope: Scope
  actions: string[]
}

export interface McpPermissionRow {
  name: string
  title: string
  action: string
  mode: 'yazar' | 'okur'
  scope: string
}

export interface PermissionGuide {
  human: HumanPermissionRow[]
  agentScopes: AgentScopeRow[]
  /** `agent: false` eylemler (CEO'ya ait). */
  agentCannot: string[]
  mcp: McpPermissionRow[]
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function buildPermissionGuide(tools: readonly PermissionToolInput[]): PermissionGuide {
  const entries = Object.entries(ACTIONS)
  const human = entries.map(([action, d]): HumanPermissionRow => ({ action, customerView: d.mutating ? 'yok' : 'okuma', webauthn: d.webauthn === true }))
  const agentScopes = SCOPES.map((scope): AgentScopeRow => {
    const isGate = scope.startsWith('gate:')
    const actions = entries
      .filter(([, d]) => d.agent && (d.scope === scope || (isGate && d.scope === 'gate')))
      .map(([a]) => a)
    return { scope, actions }
  })
  const agentCannot = entries.filter(([, d]) => !d.agent).map(([a]) => a)
  const mcp = tools.map((t): McpPermissionRow => ({ name: t.name, title: t.title, action: t.action, mode: t.write ? 'yazar' : 'okur', scope: t.scope })).sort((a, b) => byName(a.name, b.name))
  return { human, agentScopes, agentCannot, mcp }
}

