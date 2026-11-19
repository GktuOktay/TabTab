import { ApprovalPolicyList, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { withStepUp } from '../../repo/http-modules'
import type { Result } from '../../repo/types'

// Ayarlar > Onay politikaları için ince REST istemcisi (WP-14, F-111). Yalnız http modunda anlamlıdır. Değişiklik CEO oturumuyla yapılır (ADR-0008);
// sunucu passkey isterse `/sign/options` (subjectType `policy`) → assertion → `PUT /approval-policies/{kind}`. CSRF belirteci ana istemciyle ortaktır.

export type PolicyListT = z.infer<typeof ApprovalPolicyList>
export type PolicyT = PolicyListT['items'][number]
export type PolicyModeT = PolicyT['mode']
export type PolicyKindT = PolicyT['kind']

export interface PolicyApi {
  /** `projectId` verilirse o projenin etkin kipleri (geçersiz kılma > genel > varsayılan). */
  list(projectId?: string): Promise<Result<PolicyListT>>
  /** `mode: null` yalnız proje geçersiz kılmasını kaldırır. */
  set(kind: PolicyKindT, mode: PolicyModeT | null, projectId?: string): Promise<Result<PolicyListT>>
}

export function createPolicyApi(client: HttpClient): PolicyApi {
  return {
    list: (projectId) => client.request('GET', `/approval-policies${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`, { schema: ApprovalPolicyList }),
    async set(kind, mode, projectId) {
      return withStepUp(client, { subjectType: 'policy', subjectId: `${projectId ?? '*'}:${kind}`, bind: { policyMode: mode ?? 'inherit' } }, (proof) =>
        client.request('PUT', `/approval-policies/${kind}`, { body: { mode, ...(projectId ? { project: projectId } : {}), ...(proof ?? {}) }, schema: ApprovalPolicyList, secret: true }),
      )
    },
  }
}

let shared: PolicyApi | undefined
/** Uygulama tekili (CSRF mağazası ana istemciyle ortak). */
export const policyApi = (): PolicyApi => (shared ??= createPolicyApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))
