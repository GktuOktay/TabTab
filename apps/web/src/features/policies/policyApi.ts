import { ApprovalPolicyList, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { signWithPasskey } from '../../repo/http-modules'
import type { Result } from '../../repo/types'

// Ayarlar > Onay politikaları için ince REST istemcisi (WP-14, F-111). Yalnız http modunda anlamlıdır. Değişiklik passkey ister:
// `/sign/options` (subjectType `policy`) → assertion → `PUT /approval-policies/{kind}`. CSRF belirteci ana istemciyle ortaktır.

export type PolicyListT = z.infer<typeof ApprovalPolicyList>
export type PolicyT = PolicyListT['items'][number]
export type PolicyModeT = PolicyT['mode']
export type PolicyKindT = PolicyT['kind']

export interface PolicyApi {
  /** `projectId` verilirse o projenin etkin kipleri (geçersiz kılma > genel > varsayılan). */
  list(projectId?: string): Promise<Result<PolicyListT>>
  /** `mode: null` yalnız proje geçersiz kılmasını kaldırır. Passkey penceresi açılır. */
  set(kind: PolicyKindT, mode: PolicyModeT | null, projectId?: string): Promise<Result<PolicyListT>>
}

export function createPolicyApi(client: HttpClient): PolicyApi {
  return {
    list: (projectId) => client.request('GET', `/approval-policies${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`, { schema: ApprovalPolicyList }),
    async set(kind, mode, projectId) {
      const sig = await signWithPasskey(client, { subjectType: 'policy', subjectId: `${projectId ?? '*'}:${kind}`, bind: { policyMode: mode ?? 'inherit' } })
      if (!sig.ok) return sig
      return client.request('PUT', `/approval-policies/${kind}`, { body: { mode, ...(projectId ? { project: projectId } : {}), ...sig.data }, schema: ApprovalPolicyList, secret: true })
    },
  }
}

let shared: PolicyApi | undefined
/** Uygulama tekili (CSRF mağazası ana istemciyle ortak). */
export const policyApi = (): PolicyApi => (shared ??= createPolicyApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))
