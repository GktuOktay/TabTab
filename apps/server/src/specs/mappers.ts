import type { Scope } from '../core/scope.js'
import type { WorkRepo } from '../work/repo.js'
import { mapComment } from '../work/mappers.js'
import { loadAgg, type SpecAgg } from './model.js'
import { SEVERITY_FROM_DB, type SignatureRow, type SpecRepo, type SpecRow } from './repo.js'
import { webauthnSignatureValid } from './verify.js'

// Spec yanıtı (§20.9 C-30): domain `Spec` - `links` + `rowVersion`; `version` -> `versionN` + `versionLabel`; imza `version` -> `versionN`
// + `signatureValid` + `credentialRevoked`. EK alanlar (sözleşme şemasını bozmaz): bulguda `versionN`, `decisionId`, `gateIndependence` (KA-35).

export interface SignatureView {
  by: 'ceo'
  at: string
  versionN: number
  method: 'passkey'
  bodyHash: string
  body: string
  signatureValid: boolean
  credentialRevoked: boolean
}

export async function signatureView(repo: SpecRepo, agg: SpecAgg, s: SignatureRow): Promise<SignatureView> {
  const ver = agg.row.current_version === s.version_n ? agg.ver : repo.versionOf(s.spec_id, s.version_n)
  // `signatureValid` = sürüm güncel && özet güncel gövdeyle eşit && WebAuthn kanıtı geçerli (§10.3).
  const fresh = s.revoked_at === null && s.version_n === agg.row.current_version && s.body_hash === agg.ver.body_hash
  return { by: 'ceo', at: s.at, versionN: s.version_n, method: 'passkey', bodyHash: s.body_hash, body: ver?.body ?? '', signatureValid: fresh && (await webauthnSignatureValid(repo, s)), credentialRevoked: s.credential_revoked_at !== null }
}

/** KR-1 uyarısı (B-1): spec sürümünü ve kapı sonucunu farklı token'lar yazdıysa da hepsi aynı ajan OS kullanıcısındadır. */
export function gateIndependence(agg: SpecAgg): 'same_os_user' | null {
  if (!agg.ver.author_token_id) return null
  for (const r of agg.results.values()) if (r.token_id && r.token_id !== agg.ver.author_token_id) return 'same_os_user'
  return null
}

export async function mapSpec(repo: SpecRepo, work: WorkRepo, scope: Scope, row: SpecRow) {
  const agg = loadAgg(repo, row)
  const gateTokens: Record<string, string> = {}
  for (const [g, r] of agg.results) if (r.token_id) gateTokens[g] = r.token_id
  const history = agg.sigs.filter((s) => s.revoked_at !== null)
  return {
    id: row.id,
    key: row.key,
    title: row.title,
    phaseId: row.phase_id,
    projectId: row.project_id,
    visibility: row.visibility,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    rowVersion: row.version,
    status: row.status,
    versionN: row.current_version,
    versionLabel: row.version_label,
    lane: row.lane,
    gates: agg.gates,
    findings: agg.findings.map((f) => ({ id: f.id, gate: f.gate, severity: SEVERITY_FROM_DB[f.severity], text: f.text, open: f.open === 1, versionN: f.version_n })),
    signature: agg.active ? await signatureView(repo, agg, agg.active) : null,
    signatureHistory: await Promise.all(history.map(async (s) => ({ ...(await signatureView(repo, agg, s)), revokedAt: s.revoked_at!, reason: s.revoked_reason ?? '' }))),
    body: agg.ver.body,
    bodyHash: agg.ver.body_hash,
    versions: repo.versionsOf(row.id).map((v) => ({ n: v.n, label: v.label, at: v.created_at, summary: v.summary })),
    comments: work.commentsOf(scope, 'spec', row.id).map(mapComment),
    author: row.author,
    authorTokenId: agg.ver.author_token_id,
    gateTokens,
    decisionId: row.decision_id,
    gateIndependence: gateIndependence(agg),
  }
}

export type SpecView = Awaited<ReturnType<typeof mapSpec>>
