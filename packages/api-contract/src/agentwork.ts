import { z, Ulid, IsoDateTime, Reason } from './common.js'

// Ajan masası ve iş alımı (WP-4; F-64, F-102, F-103). Ajanlar işi MCP (`claim_issue`) ile alır; REST yüzeyi CEO içindir
// (masa görünümü, etkin kilitler, zorla bırakma, ayarlar). Serbest metin (iş/soru başlığı) `untrusted` altında döner.

export const AgentWorkStatus = z.enum(['aktif', 'bekliyor', 'takildi', 'duraklatildi']).openapi('AgentWorkStatus')
export const AgentTokenState = z.enum(['yok', 'gecerli', 'bitiyor', 'duraklatildi', 'iptal', 'suresi-doldu']).openapi('AgentTokenState')
export const ClaimReleaseReason = z.enum(['released', 'expired', 'forced']).openapi('ClaimReleaseReason')

/** Etkin kilit (kira). `untrusted.title` iş başlığıdır. */
export const IssueClaim = z
  .strictObject({
    id: Ulid,
    issueId: Ulid,
    issueKey: z.string(),
    projectId: Ulid,
    agentId: z.string(),
    claimedAt: IsoDateTime,
    heartbeatAt: IsoDateTime,
    expiresAt: IsoDateTime,
    ttlSeconds: z.number().int(),
    untrusted: z.strictObject({ title: z.string() }),
  })
  .openapi('IssueClaim')
export const IssueClaimList = z.array(IssueClaim).openapi('IssueClaimList')

export const WaitingItem = z
  .strictObject({
    kind: z.enum(['question', 'approval', 'signature']),
    id: Ulid,
    key: z.string(),
    projectId: Ulid,
    untrusted: z.strictObject({ title: z.string() }),
  })
  .openapi('WaitingItem')

export const AgentDeskItem = z
  .strictObject({
    agentId: z.string(),
    displayName: z.string(),
    status: AgentWorkStatus,
    pausedAt: IsoDateTime.nullable(),
    claims: z.array(IssueClaim),
    waiting: z.array(WaitingItem),
    lastActivityAt: IsoDateTime.nullable(),
    token: z.strictObject({ state: AgentTokenState, expiresAt: IsoDateTime.nullable(), lastUsedAt: IsoDateTime.nullable() }),
  })
  .openapi('AgentDeskItem')
export const AgentDesk = z.array(AgentDeskItem).openapi('AgentDesk')

export const AgentWorkSettings = z
  .strictObject({
    /** Ajan başına eşzamanlı etkin kilit sayısı (varsayılan 1). */
    maxActiveClaims: z.number().int().min(1).max(10),
    /** Varsayılan kira süresi (sn). */
    defaultTtlSeconds: z.number().int().min(60).max(3600),
  })
  .openapi('AgentWorkSettings')
export const AgentWorkSettingsPatch = AgentWorkSettings.partial().refine((v) => Object.keys(v).length > 0, { message: 'en az bir alan' }).openapi('AgentWorkSettingsPatch')

export const ForceReleaseRequest = z.strictObject({ reason: Reason }).openapi('ForceReleaseRequest')
