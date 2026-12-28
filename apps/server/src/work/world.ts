import type { Issue, IssueStatus, IssueWorld, Spec } from '@tabtab/domain'
import type { Async } from '../db/async.js'
import type { WorkRepo } from './repo.js'
import type { IssueRow } from './rows.js'

// K-2 dünyası (§20.2 "bağlı spec tanımı, tek kural"): bir işin bağlı spec kümesi = kendi spec_ref'i ∪ implements bağları ∪
// ebeveyn zincirindeki işlerin aynı kümesi (derinlik ≤ 8). Domain kuralları (`canStart`, `planCreateIssue`, `planSetParent`)
// mock dünyasının şekliyle çalışır; burada sunucu satırlarından aynı şekil kurulur. Sunucuda "imzalı" = iptal edilmemiş,
// güncel sürüm ve güncel gövde özeti için imza (`SpecInfo.signed`).

export interface Node {
  id: string
  key: string
  status: IssueStatus
  parentId: string | null
  specRef: string | null
  projectId: string
  blockedBySpecId: string | null
}

export const nodeOf = (r: IssueRow): Node => ({ id: r.id, key: r.key, status: r.status, parentId: r.parent_id, specRef: r.spec_ref, projectId: r.project_id, blockedBySpecId: r.blocked_by_spec_id })

type DomainIssueNode = Node & Pick<Issue, 'refs' | 'links'>
type DomainSpecNode = Pick<Spec, 'id' | 'key' | 'status' | 'links'>

export interface World extends IssueWorld {
  issue: DomainIssueNode
  specs: DomainSpecNode[]
  issues: DomainIssueNode[]
  /** İş başına imzasız bağlı spec anahtarları (K-3 `blockedBy`). */
  unsignedKeys: string[]
}

type WorldOpts = { extraImplementing?: readonly string[]; dropImplementing?: string | null }
type Ancestors = ReturnType<WorkRepo['ancestorsOf']>

/**
 * `first` ve ebeveyn zinciri için dünya. `first` henüz kaydedilmemiş (oluşturma) ya da değişmiş alanlı (yeni specRef/parentId)
 * bir düğüm olabilir; ebeveyn zinciri `first.parentId`'den DB'den okunur.
 */
export function loadWorld(repo: WorkRepo, first: Node, opts: WorldOpts = {}): World {
  const nodes = chainOf(first, repo.ancestorsOf(first.parentId, 8))
  const impl = repo.implementedBy(nodes.map((n) => n.id))
  const specIds = linkedSpecIds(nodes, impl, opts)
  return worldOf(first, nodes, impl, repo.rawSpecs(specIds), opts)
}

export async function loadWorldAsync(repo: Async<WorkRepo>, first: Node, opts: WorldOpts = {}): Promise<World> {
  const nodes = chainOf(first, await repo.ancestorsOf(first.parentId, 8))
  const impl = await repo.implementedBy(nodes.map((n) => n.id))
  const specIds = linkedSpecIds(nodes, impl, opts)
  return worldOf(first, nodes, impl, await repo.rawSpecs(specIds), opts)
}

const chainOf = (first: Node, anc: Ancestors): Node[] => [first, ...anc.map((a) => ({ id: a.id, key: a.key, status: 'backlog' as IssueStatus, parentId: a.parent_id, specRef: a.spec_ref, projectId: a.project_id, blockedBySpecId: null }))]

function linkedSpecIds(nodes: Node[], impl: Map<string, string[]>, opts: WorldOpts): string[] {
  const first = nodes[0]!
  // Spec bağı değişiyorsa eski bağ (spec_ref'ten türeyen `implements` satırı) hesaba girmez.
  if (opts.dropImplementing) impl.set(first.id, (impl.get(first.id) ?? []).filter((x) => x !== opts.dropImplementing))
  const specIds = new Set<string>()
  for (const n of nodes) {
    if (n.specRef) specIds.add(n.specRef)
    for (const s of impl.get(n.id) ?? []) specIds.add(s)
  }
  for (const s of opts.extraImplementing ?? []) specIds.add(s)
  return [...specIds]
}

function worldOf(first: Node, nodes: Node[], impl: Map<string, string[]>, specInfos: ReturnType<WorkRepo['rawSpecs']>, opts: WorldOpts): World {
  const extraImplementing = opts.extraImplementing ?? []
  const issues: DomainIssueNode[] = nodes.map((n) => ({ ...n, refs: [], links: { from: [...new Set([...(impl.get(n.id) ?? []), ...(n.id === first.id ? extraImplementing : [])])], to: [] } }))
  const specs: DomainSpecNode[] = specInfos.map((s) => ({ id: s.id, key: s.key, status: s.signed ? 'signed' : s.status === 'signed' ? 'review' : (s.status as Spec['status']), links: { from: [], to: [] } }))
  const unsigned = specInfos.filter((s) => !s.signed).map((s) => s.key)
  return { issue: issues[0]!, specs, issues, unsignedKeys: unsigned }
}
