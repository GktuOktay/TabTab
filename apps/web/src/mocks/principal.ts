/** Mock oturum kimlikleri. Gerçek Principal'ı kimlik doğrulama katmanı üretir (sunucuda token'dan); mock bunu taklit eder. */
import type { GateName, Principal, Scope } from '@tabtab/domain'

export const CEO: Principal = { kind: 'ceo' }

const BASE_SCOPES: Scope[] = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs', 'write:approvals']
const GATES: GateName[] = ['spec-critic', 'appsec', 'architecture-board']

/**
 * Mock ajan kimliği: yazma kapsamları hep var; kapı kapsamı yalnız adı kapıyla aynı olan ajana verilir
 * (seed'deki spec-critic/appsec/architecture-board). Başka kapı için `extraScopes` verilir.
 * Gerçek sistemde bu eşleşme aranmaz (K-12): yetki yalnız token kapsamıdır.
 */
export function mockAgent(agentId: string, opts: { scopes?: Scope[]; projects?: string[] | '*'; tokenId?: string } = {}): Principal {
  const own = GATES.find((g) => g === agentId)
  return {
    kind: 'agent',
    agentId,
    tokenId: opts.tokenId ?? `tok-${agentId}`,
    scopes: opts.scopes ?? [...BASE_SCOPES, ...(own ? [`gate:${own}` as Scope] : [])],
    projects: opts.projects ?? '*',
    via: 'mcp',
  }
}

export const actorOf = (p: Principal): string => (p.kind === 'ceo' ? 'ceo' : p.kind === 'agent' ? p.agentId : `system:${p.job}`)
