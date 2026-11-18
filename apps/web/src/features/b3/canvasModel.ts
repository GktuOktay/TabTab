import { DiagramBody, diagramOverlay, type DiagramOverlay, type OverlayKind } from '@tabtab/api-contract'
import type { DiagramEdge, DiagramNode } from '@tabtab/domain'
import type { DiagramStepInfo } from '../../repo'

// WP-6 tuval modeli: düzenlenebilir taslak (düğüm/kenar/adım) üzerinde saf işlemler. Kaynak gerçek `DiagramBody`'dir (yapısal JSON);
// piksel/yerleşim tek başına bir şey ifade etmez. Konumlar MUTLAKTIR (ebeveyn grup varsa tuval göreli çizer, burada çevrilir).

export interface Draft {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  steps: DiagramStepInfo[]
}

export const NODE_W = 160
export const NODE_H = 44

let counter = 0
export const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}${(counter++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`

export const sameDraft = (a: Draft, b: Draft): boolean => JSON.stringify(a) === JSON.stringify(b)

export function addNode(d: Draft, shape: 'dugum' | 'not' | 'grup', at: { x: number; y: number }): { draft: Draft; id: string } {
  const id = newId(shape === 'not' ? 'not' : shape === 'grup' ? 'grup' : 'dgm')
  const node: DiagramNode =
    shape === 'not'
      ? { id, label: 'Yeni not', kind: 'süreç', status: null, x: at.x, y: at.y, shape: 'not' }
      : shape === 'grup'
        ? { id, label: 'Yeni grup', kind: 'süreç', status: null, x: at.x, y: at.y, shape: 'grup', w: 320, h: 180 }
        : { id, label: 'Yeni düğüm', kind: 'süreç', status: 'todo', x: at.x, y: at.y }
  return { draft: { ...d, nodes: [...d.nodes, node] }, id }
}

export function patchNode(d: Draft, id: string, patch: Partial<DiagramNode>): Draft {
  return { ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }
}

/** Düğümleri siler: bağlı kenarlar, çocuk bağları ve adımlardaki başvurular da temizlenir (sarkan kenar/başvuru kalmaz). */
export function removeNodes(d: Draft, ids: string[]): Draft {
  const gone = new Set(ids)
  const nodes = d.nodes.filter((n) => !gone.has(n.id)).map((n) => (n.parentId && gone.has(n.parentId) ? stripParent(n) : n))
  const edges = d.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target))
  const eids = new Set(edges.map((e) => e.id))
  const steps = d.steps.map((s) => ({ ...s, nodes: s.nodes.filter((n) => !gone.has(n)), edges: s.edges.filter((e) => eids.has(e)) }))
  return { nodes, edges, steps }
}

function stripParent(n: DiagramNode): DiagramNode {
  const { parentId: _p, ...rest } = n
  void _p
  return rest
}

export function removeEdges(d: Draft, ids: string[]): Draft {
  const gone = new Set(ids)
  return { ...d, edges: d.edges.filter((e) => !gone.has(e.id)), steps: d.steps.map((s) => ({ ...s, edges: s.edges.filter((e) => !gone.has(e)) })) }
}

export function connect(d: Draft, source: string, target: string): Draft {
  if (source === target || d.edges.some((e) => e.source === source && e.target === target)) return d
  return { ...d, edges: [...d.edges, { id: newId('kn'), source, target }] }
}

/** Konum değişimi (mutlak). Grup taşınırsa çocuklar aynı farkla taşınır. */
export function moveNode(d: Draft, id: string, x: number, y: number): Draft {
  const cur = d.nodes.find((n) => n.id === id)
  if (!cur) return d
  const dx = x - cur.x
  const dy = y - cur.y
  if (dx === 0 && dy === 0) return d
  return { ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, x, y } : cur.shape === 'grup' && n.parentId === id ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }
}

/** Seçili (ebeveynsiz, grup olmayan) düğümleri yeni bir grup çerçevesine alır. */
export function groupNodes(d: Draft, ids: string[]): { draft: Draft; id: string } | null {
  const picked = d.nodes.filter((n) => ids.includes(n.id) && n.shape !== 'grup' && !n.parentId)
  if (picked.length < 1) return null
  const pad = 24
  const x0 = Math.min(...picked.map((n) => n.x)) - pad
  const y0 = Math.min(...picked.map((n) => n.y)) - pad - 20
  const x1 = Math.max(...picked.map((n) => n.x + (n.w ?? NODE_W))) + pad
  const y1 = Math.max(...picked.map((n) => n.y + (n.h ?? NODE_H))) + pad
  const id = newId('grup')
  const group: DiagramNode = { id, label: 'Yeni grup', kind: 'süreç', status: null, x: x0, y: y0, shape: 'grup', w: x1 - x0, h: y1 - y0 }
  const set = new Set(picked.map((n) => n.id))
  // Ebeveyn, çocuklardan ÖNCE gelmeli (xyflow): grup listenin başına.
  return { draft: { ...d, nodes: [group, ...d.nodes.map((n) => (set.has(n.id) ? { ...n, parentId: id } : n))] }, id }
}

export function ungroup(d: Draft, groupId: string): Draft {
  return { ...d, nodes: d.nodes.filter((n) => n.id !== groupId).map((n) => (n.parentId === groupId ? stripParent(n) : n)) }
}

/** Seçimden anlatım adımı (düğümler + kenarlar + açıklama). */
export function addStep(d: Draft, nodes: string[], edges: string[], text: string): Draft {
  return { ...d, steps: [...d.steps, { nodes, edges, text }] }
}
export function removeStep(d: Draft, i: number): Draft {
  return { ...d, steps: d.steps.filter((_s, j) => j !== i) }
}
export function moveStep(d: Draft, i: number, by: -1 | 1): Draft {
  const j = i + by
  if (j < 0 || j >= d.steps.length) return d
  const steps = [...d.steps]
  const a = steps[i]!
  steps[i] = steps[j]!
  steps[j] = a
  return { ...d, steps }
}

/* ---------- öneri katmanı ---------- */

export interface OverlayView {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  kinds: DiagramOverlay
}

/** Ajan önerisinin gövdesi (JSON dizesi) doğrulanır; bozuksa null (katman çizilmez). */
export function parseProposal(raw: string): Draft | null {
  try {
    const r = DiagramBody.safeParse(JSON.parse(raw))
    if (!r.success) return null
    const b = r.data
    return { nodes: b.nodes as DiagramNode[], edges: b.edges as DiagramEdge[], steps: b.steps }
  } catch {
    return null
  }
}

/** Güncel + önerilen birleşimi: eklenen ve değişen önerideki haliyle, silinen güncel haliyle çizilir. */
export function overlayView(current: Draft, proposed: Draft): OverlayView {
  const kinds = diagramOverlay(current, proposed)
  const merge = <T extends { id: string }>(cur: T[], prop: T[], k: Record<string, OverlayKind>): T[] => {
    const pm = new Map(prop.map((x) => [x.id, x]))
    const out: T[] = cur.map((x) => (k[x.id] === 'changed' ? pm.get(x.id)! : x))
    for (const p of prop) if (k[p.id] === 'added') out.push(p)
    return out
  }
  const nodes = merge(current.nodes, proposed.nodes, kinds.nodes)
  // Grup ebeveynleri çocuklardan önce
  nodes.sort((a, b) => Number(b.shape === 'grup') - Number(a.shape === 'grup'))
  return { nodes, edges: merge(current.edges, proposed.edges, kinds.edges), kinds }
}
