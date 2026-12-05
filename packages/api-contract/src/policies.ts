import { z, Ulid, IsoDateTime } from './common.js'
import { Nonce, AssertionResponse } from './system.js'

// Onay politikaları (WP-14, F-111). Türler ve kipler `@tabtab/domain` kural dosyasıyla aynıdır (sunucu testi eşitliği doğrular).
// Politikayı yalnız CEO değiştirir (oturum yeter; ADR-0008); ajan yalnız okur (`GET /approval-policies`, MCP `get_approval_policy`).

export const PolicyKind = z.enum(['git_push', 'git_merge', 'git_tag', 'deploy', 'spec_sign', 'external_message', 'money', 'permanent_delete', 'dependency_add', 'prod_config_change', 'agent_project_create']).openapi('PolicyKind')
/** session = CEO oturum onayı (varsayılan), webauthn = isteğe bağlı ek sıkılık (passkey şart), auto = onay gerekmez. */
export const PolicyMode = z.enum(['webauthn', 'session', 'auto']).openapi('PolicyMode')

export const ApprovalPolicy = z
  .strictObject({
    kind: PolicyKind,
    /** Etkin kip (proje geçersiz kılması > genel > varsayılan). */
    mode: PolicyMode,
    source: z.enum(['default', 'global', 'project']),
    defaultMode: PolicyMode,
    /** En gevşek izin verilen kip. */
    floor: PolicyMode,
    /** Alt sınır en sıkı kip: hiç değiştirilemez (ADR-0008 sonrası hiçbir tür değildir). */
    immutable: z.boolean(),
    /** Genel ayar (proje görünümünde de verilir; yoksa null). */
    globalMode: PolicyMode.nullable(),
    /** Proje geçersiz kılması (proje görünümünde; yoksa null). */
    projectMode: PolicyMode.nullable(),
    updatedAt: IsoDateTime.nullable(),
  })
  .openapi('ApprovalPolicy')

export const ListApprovalPoliciesQuery = z.strictObject({ project: Ulid.optional() }).openapi('ListApprovalPoliciesQuery')
export const ApprovalPolicyList = z.strictObject({ projectId: Ulid.nullable(), items: z.array(ApprovalPolicy) }).openapi('ApprovalPolicyList')

/** `mode: null` yalnız proje geçersiz kılmasını kaldırır (genel ayar kaldırılamaz, yalnız değiştirilir). */
export const SetApprovalPolicyInput = z
  .strictObject({ project: Ulid.optional(), mode: PolicyMode.nullable(), nonce: Nonce.optional(), assertion: AssertionResponse.optional() })
  .refine((v) => v.mode !== null || v.project !== undefined, { message: 'genel ayar kaldırılamaz', path: ['mode'] })
  .openapi('SetApprovalPolicyInput')
