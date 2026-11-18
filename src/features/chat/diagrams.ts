/** Mimari ekranının yardımcıları. Diyagram verisi ana store'dadır (`useStore().diagrams`); burada yalnız türetilmiş görünüm vardır. */
import type { DiagramEdge, DiagramNode, DiagramProposal, Diagram } from '../../mocks/types'

export type Mark = 'added' | 'removed' | undefined
export type GNode = DiagramNode & { mark?: Mark }
export type GEdge = DiagramEdge & { mark?: Mark }

/** Bekleyen öneri katman olarak açıksa eklenen/silinen işaretlenir; aksi hâlde graf olduğu gibi (kabul edilen öneri zaten grafa işlenmiştir). */
export function effectiveGraph(d: Diagram, proposal: DiagramProposal | null, showLayer: boolean): { nodes: GNode[]; edges: GEdge[] } {
  if (!proposal || proposal.status !== 'pending' || !showLayer) return { nodes: d.nodes, edges: d.edges }
  const gone = new Set(proposal.removeNodes)
  const goneEdges = new Set(proposal.removeEdges)
  const touches = (e: DiagramEdge) => gone.has(e.source) || gone.has(e.target) || goneEdges.has(e.id)
  return {
    nodes: [...d.nodes.map((n): GNode => (gone.has(n.id) ? { ...n, mark: 'removed' } : n)), ...proposal.addNodes.map((n): GNode => ({ ...n, mark: 'added' }))],
    edges: [...d.edges.map((e): GEdge => (touches(e) ? { ...e, mark: 'removed' } : e)), ...proposal.addEdges.map((e): GEdge => ({ ...e, mark: 'added' }))],
  }
}

/** Diyagramın gösterilecek önerisi: bekleyen varsa o, yoksa en son karara bağlanan. */
export function proposalToShow(list: DiagramProposal[], diagramId: string): DiagramProposal | null {
  const mine = list.filter((p) => p.diagramId === diagramId)
  return mine.find((p) => p.status === 'pending') ?? [...mine].reverse()[0] ?? null
}
