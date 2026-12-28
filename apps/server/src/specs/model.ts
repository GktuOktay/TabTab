import { GATE_NAMES, type Approval, type Issue, type Spec as DSpec, type SpecFinding as DFinding } from '@tabtab/domain'
import type { Async } from '../db/async.js'
import { SEVERITY_FROM_DB, type FindingRow, type GateResultRow, type SignatureRow, type SpecRepo, type SpecRow, type VersionRow } from './repo.js'

// Sunucu satırlarından domain kurallarının beklediği şekil (mock `Spec`). Sürüm metni `String(current_version)`:
// domain'de `expectedVersion` karşılaştırmaları sürüm numarası üzerinden çalışır (§20.9 SP-7).

export interface SpecAgg {
  row: SpecRow
  ver: VersionRow
  results: ReturnType<SpecRepo['latestGateResults']>
  gates: DSpec['gates']
  findings: FindingRow[]
  /** Güncel sürüm bulguları (açık sayımına girer, §20.1). */
  currentFindings: FindingRow[]
  sigs: SignatureRow[]
  active: SignatureRow | null
}

export function loadAgg(repo: SpecRepo, row: SpecRow): SpecAgg {
  const ver = repo.versionOf(row.id, row.current_version)!
  const results = repo.latestGateResults(row.id, row.current_version)
  return aggOf(row, ver, results, repo.gatesOf(row.id), repo.findingsOf(row.id), repo.signaturesOf(row.id))
}

export async function loadAggAsync(repo: Async<SpecRepo>, row: SpecRow): Promise<SpecAgg> {
  const ver = (await repo.versionOf(row.id, row.current_version))!
  const results = await repo.latestGateResults(row.id, row.current_version)
  return aggOf(row, ver, results, await repo.gatesOf(row.id), await repo.findingsOf(row.id), await repo.signaturesOf(row.id))
}

function aggOf(row: SpecRow, ver: VersionRow, results: SpecAgg['results'], gateRows: ReturnType<SpecRepo['gatesOf']>, findings: FindingRow[], sigs: SignatureRow[]): SpecAgg {
  const required = new Set(gateRows.filter((g) => g.required === 1).map((g) => g.gate))
  const gates = GATE_NAMES.map((name) => ({ name, status: !required.has(name) ? ('na' as const) : (results.get(name)?.status ?? ('pending' as const)) }))
  const active = sigs.find((s) => s.revoked_at === null && s.version_n === row.current_version) ?? null
  return { row, ver, results, gates, findings, currentFindings: findings.filter((f) => f.version_n === row.current_version), sigs, active }
}

const domainFinding = (f: FindingRow): DFinding => ({ id: f.id, gate: f.gate, severity: SEVERITY_FROM_DB[f.severity], text: f.text, open: f.open === 1 })

export function toDomain(a: SpecAgg): DSpec {
  const gateTokens: NonNullable<DSpec['gateTokens']> = {}
  for (const [g, r] of a.results) if (r.token_id) gateTokens[g] = r.token_id
  return {
    id: a.row.id,
    key: a.row.key,
    title: a.row.title,
    status: a.row.status,
    phaseId: a.row.phase_id,
    projectId: a.row.project_id,
    visibility: a.row.visibility,
    links: { from: [], to: [] },
    createdAt: a.row.created_at,
    updatedAt: a.row.updated_at,
    version: String(a.row.current_version),
    lane: a.row.lane,
    gates: a.gates,
    findings: a.currentFindings.map(domainFinding),
    signature: a.active ? { by: 'ceo', at: a.active.at, version: String(a.active.version_n), method: 'passkey', bodyHash: a.active.body_hash, body: a.ver.body } : null,
    signatureHistory: [],
    body: a.ver.body,
    versions: [],
    comments: [],
    author: a.row.author,
    authorTokenId: a.ver.author_token_id,
    gateTokens,
  }
}

export type LatestResult = GateResultRow

/** Engel dünyası: spec'in projesindeki işler (+ `implements` ile bağlı olanlar) domain `Issue` biçiminde. */
export async function issueWorld(repo: Async<SpecRepo>, spec: SpecRow): Promise<Issue[]> {
  const nodes = await repo.issueNodes(spec.project_id, spec.id)
  const impl = await repo.implementsMap(nodes.map((n) => n.id))
  return nodes.map(
    (n) =>
      ({
        id: n.id,
        key: n.key,
        status: n.status,
        parentId: n.parent_id,
        specRef: n.spec_ref,
        refs: [],
        links: { from: impl.get(n.id) ?? [], to: [] },
        projectId: n.project_id,
        visibility: n.visibility,
        archived: n.archived_at !== null,
        blockedBySpecId: n.blocked_by_spec_id,
        blockedPrevStatus: n.blocked_prev_status,
      }) as unknown as Issue,
  )
}

export const pendingSignApprovals = async (repo: Async<SpecRepo>, specId: string): Promise<Approval[]> => (await repo.pendingApprovalsOf(specId)).map((a) => ({ id: a.id, specId: a.spec_id, type: 'imza', status: 'pending' }) as unknown as Approval)
