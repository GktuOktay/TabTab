import type { ApprovalRow } from '../specs/repo.js'

/** Onay yanıtı: domain `Approval` - `links` + `rowVersion`. `versionN` EK alandır (imza onayı hangi sürüm için). */
export function mapApproval(a: ApprovalRow) {
  let evidence: string[] = []
  try {
    const v: unknown = JSON.parse(a.evidence)
    if (Array.isArray(v)) evidence = v.filter((x): x is string => typeof x === 'string')
  } catch {
    evidence = []
  }
  return {
    id: a.id,
    key: a.key,
    title: a.title,
    phaseId: a.phase_id,
    projectId: a.project_id,
    visibility: a.visibility,
    createdAt: a.created_at,
    updatedAt: a.updated_at,
    rowVersion: a.version,
    status: a.status,
    type: a.type,
    action: a.action,
    impact: a.impact,
    reversible: a.reversible === 1,
    evidence,
    requestedBy: a.requested_by,
    specId: a.spec_id,
    decision: a.decided_at ? { by: a.decided_by === 'policy' ? ('policy' as const) : ('ceo' as const), at: a.decided_at, note: a.decision_note ?? '' } : null,
    versionN: a.version_n,
    authMode: a.auth_mode ?? ('webauthn' as const),
  }
}
