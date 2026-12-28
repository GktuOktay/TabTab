import type { Scope } from '../core/scope.js'
import type { Async } from '../db/async.js'
import type { WorkRepo } from '../work/repo.js'
import { mapComment } from '../work/mappers.js'
import { gateIndependence } from '@tabtab/domain'
import { loadAggAsync, type SpecAgg } from './model.js'
import { SEVERITY_FROM_DB, type SignatureRow, type SpecRepo, type SpecRow } from './repo.js'
import { sessionSignatureValid } from './session-proof.js'
import { webauthnSignatureValid } from './verify.js'

// Spec yanıtı (§20.9 C-30): domain `Spec` - `links` + `rowVersion`; `version` -> `versionN` + `versionLabel`; imza `version` -> `versionN`
// + `signatureValid` + `credentialRevoked`. Sunucu alanları (`versionN` bulguda, `decisionId`, `gateAgents`, `gateIndependence`, `sharedTokenGates`) sözleşmede isteğe bağlı tanımlıdır (KA-35).

export interface SignatureView {
  by: 'ceo'
  at: string
  versionN: number
  method: 'session' | 'passkey' | 'demo'
  bodyHash: string
  body: string
  signatureValid: boolean
  credentialRevoked: boolean
  /** spec-0008: başka örnekten paketle geldi; özgün imzacı/zaman `importedFrom`'dadır. */
  imported?: boolean
  importedFrom?: { instanceId: string | null; specId: string | null; at: string }
}

/** API yöntemi: oturum imzası `proof_kind`'dan türetilir (korunan tabloda `method` CHECK'i genişletilemez). */
export const signatureMethod = (s: Pick<SignatureRow, 'method' | 'proof_kind'>): 'session' | 'passkey' | 'demo' => (s.proof_kind === 'session' ? 'session' : s.method)

export async function signatureView(repo: Async<SpecRepo>, agg: SpecAgg, s: SignatureRow): Promise<SignatureView> {
  const ver = agg.row.current_version === s.version_n ? agg.ver : await repo.versionOf(s.spec_id, s.version_n)
  // `signatureValid` = sürüm güncel && özet güncel gövdeyle eşit && WebAuthn kanıtı geçerli (§10.3).
  const fresh = s.revoked_at === null && s.version_n === agg.row.current_version && s.body_hash === agg.ver.body_hash
  return { by: 'ceo', at: s.at, versionN: s.version_n, method: signatureMethod(s), bodyHash: s.body_hash, body: ver?.body ?? '', signatureValid: fresh && (s.proof_kind === 'session' ? await sessionSignatureValid(repo, s) : s.method === 'passkey' && (await webauthnSignatureValid(repo, s))), credentialRevoked: s.proof_kind === 'session' ? false : s.credential_revoked_at !== null, ...importedPart(s) }
}

function importedPart(s: SignatureRow): { imported?: true; importedFrom?: { instanceId: string | null; specId: string | null; at: string } } {
  if (s.imported !== 1) return {}
  let from: { instanceId?: string; specId?: string; at?: string } = {}
  try {
    from = JSON.parse(s.imported_from ?? '{}') as typeof from
  } catch {
    /* bozuk: yalnız bayrak */
  }
  return { imported: true, importedFrom: { instanceId: from.instanceId ?? null, specId: from.specId ?? null, at: from.at ?? s.at } }
}

/** KR-1 / KA-35 (B-1): kural domain'de (`gateIndependence`); burada yalnız satırlardan girdi kurulur. */
export function independenceOf(agg: SpecAgg) {
  const gateTokens: Record<string, string> = {}
  const gateAgents: Record<string, string> = {}
  for (const [g, r] of agg.results) {
    if (r.token_id) gateTokens[g] = r.token_id
    if (r.token_id) gateAgents[g] = r.by
  }
  return { gateTokens, gateAgents, ...gateIndependence({ authorTokenId: agg.ver.author_token_id, gateTokens }) }
}

export async function mapSpec(repo: Async<SpecRepo>, work: Async<WorkRepo>, scope: Scope, row: SpecRow) {
  const agg = await loadAggAsync(repo, row)
  const { gateTokens, gateAgents, level, sharedGates } = independenceOf(agg)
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
    // REQ-13: kapı başına rapor özeti (yoksa anahtar yok; arayüz "rapor özeti yok" gösterir).
    gates: agg.gates.map((g) => { const h = agg.results.get(g.name)?.report_sha256; return h ? { ...g, reportSha256: h } : g }),
    findings: agg.findings.map((f) => ({ id: f.id, gate: f.gate, severity: SEVERITY_FROM_DB[f.severity], text: f.text, open: f.open === 1, versionN: f.version_n })),
    signature: agg.active ? await signatureView(repo, agg, agg.active) : null,
    signatureHistory: await Promise.all(history.map(async (s) => ({ ...(await signatureView(repo, agg, s)), revokedAt: s.revoked_at!, reason: s.revoked_reason ?? '' }))),
    body: agg.ver.body,
    bodyHash: agg.ver.body_hash,
    versions: (await repo.versionsOf(row.id)).map((v) => ({ n: v.n, label: v.label, at: v.created_at, summary: v.summary })),
    comments: (await work.commentsOf(scope, 'spec', row.id)).map(mapComment),
    author: row.author,
    authorTokenId: agg.ver.author_token_id,
    gateTokens,
    gateAgents,
    gateIndependence: level,
    sharedTokenGates: sharedGates,
    decisionId: row.decision_id,
    externalSigned: row.external_status ? { status: row.external_status, source: row.external_source ?? 'bookstack', at: row.external_at ?? null } : null,
    movedTo: await repo.movedTo(row.id),
  }
}

export type SpecView = Awaited<ReturnType<typeof mapSpec>>
